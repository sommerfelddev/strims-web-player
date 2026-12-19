import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import {
  chromium,
  type Browser,
  type Dialog,
  type Page,
} from "playwright-core";
import base32Decode from "base32-decode";
import UPNG from "upng-js";
import {
  BinaryBitmap,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} from "@zxing/library";
import { localStun } from "./stun";
import branding from "../src/branding.json";
import * as directory from "../.build/strims/src/apis/strims/network/v1/directory/directory.pb";

async function eventually<T>(
  fn: () => Promise<T | undefined>,
  seconds = 55,
): Promise<T> {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await fn();
    if (value !== undefined) return value;
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error("Timed out waiting for test condition.");
}

async function fixture(address: string) {
  const response = await fetch(`http://${address}/api/v1/directory/events`, {
    signal: AbortSignal.timeout(45000),
  });
  assert(response.ok && response.body);
  const reader = response.body.getReader();
  let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) throw new Error("The fixture ended before it listed a stream.");
      buffer = Buffer.concat([buffer, value]);
      while (buffer.length) {
        let size = 0,
          index = 0;
        while (index < buffer.length && buffer[index] & 128) {
          size += (buffer[index] & 127) * 2 ** (7 * index);
          index++;
          if (index >= 5) throw new Error("Invalid fixture frame.");
        }
        if (index === buffer.length) break;
        size += buffer[index] * 2 ** (7 * index);
        if (buffer.length < index + 1 + size) break;
        const frame = directory.FrontendWatchListingsResponse.decode(
          buffer.subarray(index + 1, index + 1 + size),
        );
        buffer = buffer.subarray(index + 1 + size);
        for (const { event } of frame.events) {
          if (
            event.case !==
            directory.FrontendWatchListingsResponse_Event_EventCase.CHANGE
          )
            continue;
          for (const item of event.change.listings.listings) {
            const content = item.listing.content;
            if (content.case !== directory.Listing_ContentCase.MEDIA) continue;
            const key = Buffer.from(event.change.listings.network.key).toString(
              "base64url",
            );
            const bytes = await fetch(
              `http://${address}/api/v1/invitation/${key}`,
            );
            assert.equal(bytes.status, 200);
            const swarmId = new URL(content.media.swarmUri).searchParams.get(
              "xt",
            );
            assert(swarmId);
            assert.match(swarmId, /^urn:ppspp:[A-Z2-7]{52}$/);
            const swarmKey = base32Decode(
              swarmId.slice("urn:ppspp:".length),
              "RFC4648",
            );
            const invitation = Buffer.concat([
              Buffer.from(swarmKey),
              Buffer.from(await bytes.arrayBuffer()),
            ]);
            return "strims1." + invitation.toString("base64url");
          }
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

const launch = (allowAutoplay = true, extraArgs: string[] = []) =>
  chromium.launch({
    executablePath:
      process.env.CHROMIUM ||
      execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
    args: [
      ...extraArgs,
      "--host-resolver-rules=MAP source.example.com 127.0.0.1",
      allowAutoplay
        ? "--autoplay-policy=no-user-gesture-required"
        : "--autoplay-policy=document-user-activation-required",
    ],
  });

async function instrument(browser: Browser) {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    serviceWorkers: "block",
  });
  await context.addInitScript(() => {
    Object.assign(window, {
      rtc: [] as RTCPeerConnection[],
      workers: new Set<Worker>(),
    });
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        const port = (window as any).stunPort;
        if (config?.iceServers?.length || port) {
          if (
            !port ||
            config?.iceServers?.length !== 1 ||
            config.iceServers[0].urls !== "stun:source.example.com:3478"
          )
            throw new Error("Unexpected ICE server");
          // Chromium's WebRTC resolver bypasses --host-resolver-rules.
          // Map only the approved test name to the local UDP fixture.
          config = {
            ...config,
            iceServers: [{ urls: "stun:127.0.0.1:" + port }],
          };
        }
        super(config);
        (window as any).rtc.push(this);
      }
    };
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        (window as any).workers.add(this);
      }
      terminate() {
        (window as any).workers.delete(this);
        super.terminate();
      }
    };
  });
  return context;
}

function traffic(page: Page) {
  return page.evaluate(async () => {
    const connections: RTCPeerConnection[] = (window as any).rtc;
    const samples = [];
    for (const pc of connections) {
      if (pc.connectionState !== "connected") continue;
      for (const report of (await pc.getStats()).values()) {
        if (report.type !== "data-channel" || report.label !== "data") continue;
        samples.push({
          local: pc.localDescription?.sdp.match(/a=fingerprint:[^\r\n]+/)?.[0],
          remote: pc.remoteDescription?.sdp.match(
            /a=fingerprint:[^\r\n]+/,
          )?.[0],
          sent: report.bytesSent as number,
          received: report.bytesReceived as number,
        });
      }
    }
    return samples;
  });
}

async function openDiagnostics(page: Page) {
  await page.locator(".surface").hover();
  await page.getByRole("button", { name: "More options" }).click();
  await page.getByRole("button", { name: "Diagnostics" }).click();
  const panel = page.locator("output");
  await panel.waitFor({ timeout: 15000 });
  assert.doesNotMatch(
    await panel.innerText(),
    /ICE state|STUN server|PPSPP|Received chunks/,
  );
  await panel.locator("summary").click();
}

async function readCounters(page: Page) {
  await openDiagnostics(page);
  const panel = page.locator("output");
  await panel
    .getByText(/Stream bitrate\s*[\d.]+ (kbps|Mbps)/)
    .waitFor({ timeout: 12000 });
  await panel.getByText(/Frame rate\s*[\d.]+ fps/).waitFor({ timeout: 12000 });
  const text = await panel.innerText();
  assert.match(text, /Resolution\s*640 × 360/);
  assert.match(text, /Video codec\s*H\.264/);
  assert.match(text, /Audio codec\s*AAC/);
  assert.match(text, /Buffered ahead\s*[\d.]+ s/);
  assert.match(text, /Dropped frames\s*\d+/);
  const counters = (await page.locator("output span").allTextContents()).join(
    " · ",
  );
  // The dialog can outlast the playback controls' idle timeout.
  await page.locator(".overlay.idle").waitFor({ state: "attached" });
  await page.getByRole("button", { name: "Close" }).click();
  await page.locator(".overlay:not(.idle)").waitFor({ state: "attached" });
  return counters;
}

async function checkControls(page: Page) {
  await page.locator(".toolbar").waitFor();
  const withinPicture = await page.evaluate(() => {
    const video = document.querySelector("video")!;
    const picture = video.getBoundingClientRect();
    const buttons = Array.from(document.querySelectorAll(".controls button"));
    return (
      Math.abs(
        picture.width / picture.height - video.videoWidth / video.videoHeight,
      ) < 0.01 &&
      buttons.length >= 5 &&
      buttons.every((button) => {
        const rect = button.getBoundingClientRect();
        return (
          rect.left >= picture.left &&
          rect.right <= picture.right &&
          rect.top >= picture.top &&
          rect.bottom <= picture.bottom &&
          rect.width >= 44 &&
          rect.height >= 44
        );
      })
    );
  });
  assert(withinPicture, "All controls must fit inside the video.");
  const donate = page.locator(".stage .donate");
  if (!branding.moneroAddress) {
    assert.equal(await donate.count(), 0);
    return;
  }
  assert(
    await donate.evaluate((button) => {
      const rect = button.getBoundingClientRect();
      const picture = document.querySelector("video")!.getBoundingClientRect();
      return (
        rect.top >= picture.bottom - 1 &&
        rect.bottom <= innerHeight + 1 &&
        rect.left >= 0 &&
        rect.right <= innerWidth &&
        rect.height >= 44
      );
    }),
    "The donation button must fit below the video.",
  );
}

async function checkStallRecovery(page: Page) {
  const result = await page.evaluate(async () => {
    const video = document.querySelector("video")!;
    const deadline = AbortSignal.timeout(18000);
    const seeked = new Promise<void>((resolve, reject) => {
      deadline.addEventListener(
        "abort",
        () => reject(new Error("Seek timed out")),
        { once: true },
      );
      video.addEventListener("seeked", () => resolve(), {
        once: true,
        signal: deadline,
      });
    });
    video.currentTime = video.buffered.end(video.buffered.length - 1) - 0.1;
    await seeked;
    const stalledAt = video.currentTime;
    const resumed = new Promise<{ position: number; ahead: number }>(
      (resolve, reject) => {
        deadline.addEventListener(
          "abort",
          () => reject(new Error("Stall recovery timed out")),
          { once: true },
        );
        video.addEventListener(
          "play",
          () => {
            const position = video.currentTime;
            let ahead = 0;
            for (let i = 0; i < video.buffered.length; i++) {
              if (
                video.buffered.start(i) <= position &&
                position <= video.buffered.end(i)
              ) {
                ahead = video.buffered.end(i) - position;
                break;
              }
            }
            resolve({ position, ahead });
          },
          { once: true, signal: deadline },
        );
      },
    );
    video.dispatchEvent(new Event("waiting"));
    return {
      stalledAt,
      held: video.paused,
      resumed: await resumed,
    };
  });
  assert(result.held, "A waiting video must pause while rebuilding its buffer");
  assert(
    result.resumed.position >= result.stalledAt - 0.002,
    "Recovery must not replay old media",
  );
  assert(
    result.resumed.ahead >= 5.998,
    "Recovery requires six contiguous seconds",
  );
}

async function checkInstallation(page: Page, base: string) {
  const cdp = await page.context().newCDPSession(page);
  const { manifest, errors, url } = await cdp.send("Page.getAppManifest");
  assert.deepEqual(errors, []);
  assert.equal(url, base + "manifest.webmanifest");
  assert.equal(manifest.id, base);
  assert.equal(manifest.startUrl, base);
  assert.equal(manifest.scope, base);
  assert.equal(manifest.name, branding.name);
  assert.equal(manifest.display, "kStandalone");
  const { installabilityErrors } = await cdp.send(
    "Page.getInstallabilityErrors",
  );
  // Playwright uses private windows for isolation. Chromium blocks installation in them.
  assert.deepEqual(
    installabilityErrors.filter((e) => e.errorId !== "in-incognito"),
    [],
  );
  await cdp.detach();
  const icons = await page.evaluate(
    async (urls) => {
      for (const rel of ["icon", "apple-touch-icon"]) {
        urls.push(
          document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`).href,
        );
      }
      return Promise.all(
        urls.map(async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          return [img.src, img.naturalWidth, img.naturalHeight];
        }),
      );
    },
    manifest.icons.map((icon) => icon.url),
  );
  for (const [file, size] of [
    ["favicon.svg", 64],
    ["icon-180.png", 180],
    ["icon-192.png", 192],
    ["icon-512.png", 512],
  ] as const) {
    assert(
      icons.some(
        ([url, w, h]) => url === base + file && w === size && h === size,
      ),
    );
  }
}

async function checkDonationQR(page: Page) {
  const image = page.getByRole("img", { name: "Monero donation QR code" });
  await image.waitFor({ timeout: 5000 });
  await image.evaluate((img: HTMLImageElement) => img.decode());
  assert(
    await image.evaluate((img) => {
      const rect = img.getBoundingClientRect();
      const dialog = img.closest("dialog").getBoundingClientRect();
      return rect.top >= dialog.top && rect.bottom <= dialog.bottom;
    }),
    "The QR code must be visible without scrolling.",
  );
  const png = UPNG.decode(Uint8Array.from(await image.screenshot()).buffer);
  const source = new RGBLuminanceSource(
    new Int32Array(UPNG.toRGBA8(png)[0]),
    png.width,
    png.height,
  );
  const code = new QRCodeReader().decode(
    new BinaryBitmap(new HybridBinarizer(source)),
  );
  assert.equal(code.getText(), "monero:" + branding.moneroAddress);
}

async function checkDonations(page: Page, allowCopy: boolean) {
  if (!branding.moneroAddress) {
    assert.equal(await page.locator("footer").count(), 0);
    return;
  }
  await page.setViewportSize({ width: 320, height: 640 });
  await page
    .getByRole("button", { name: "Buy me a coffee with Monero" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Support the player" });
  await checkDonationQR(page);
  assert.equal(
    await dialog.locator("code").textContent(),
    branding.moneroAddress,
  );
  assert.equal(
    await dialog.getByRole("link").getAttribute("href"),
    "monero:" + branding.moneroAddress,
  );
  assert(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  await page.setViewportSize({ width: 568, height: 320 });
  await checkDonationQR(page);
  await page.evaluate((allowed) => {
    navigator.clipboard.writeText = async (value) => {
      if (!allowed) throw new DOMException("Denied", "NotAllowedError");
      (window as any).copied = value;
    };
  }, allowCopy);
  await dialog.getByRole("button", { name: "Copy address" }).click();
  await dialog
    .getByText(allowCopy ? "Address copied." : /copy it manually/)
    .waitFor();
  assert.equal(
    await page.evaluate(() => (window as any).copied),
    allowCopy ? branding.moneroAddress : undefined,
  );
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
}

async function verifyMobile(url: string) {
  const browser = await launch(false);
  try {
    const page = await browser.newPage({
      ignoreHTTPSErrors: true,
      isMobile: true,
      hasTouch: true,
      viewport: { width: 320, height: 640 },
    });
    page.setDefaultTimeout(5000);
    // Evaluating page scripts can grant user activation in Chromium.
    // Wait for the browser to start playback before the first interaction.
    await page.addInitScript(() => {
      document.addEventListener(
        "playing",
        () => console.info("media-started"),
        { capture: true, once: true },
      );
    });
    await Promise.all([
      page.waitForEvent("console", {
        predicate: (message) => message.text() === "media-started",
        timeout: 60000,
      }),
      page.goto(url),
    ]);
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await checkControls(page);
    assert(await page.evaluate(() => document.querySelector("video")!.muted));
    await button("Enable sound").tap();
    await button("More options").tap();
    await button("Diagnostics").tap();
    const diagnostics = page.getByRole("dialog", { name: "Diagnostics" });
    await diagnostics.getByText("Resolution").waitFor();
    assert(
      await diagnostics.evaluate((el) => el.scrollWidth <= el.clientWidth),
    );
    assert.equal(
      await diagnostics.locator("details").getAttribute("open"),
      null,
    );
    await diagnostics.getByRole("button", { name: "Close" }).tap();
    assert(await page.evaluate(() => !document.querySelector("video")!.muted));
    if (branding.moneroAddress) {
      await button("Buy me a coffee with Monero").tap();
      const dialog = page.getByRole("dialog", { name: "Support the player" });
      await checkDonationQR(page);
      assert.equal(
        await dialog.locator("code").textContent(),
        branding.moneroAddress,
      );
      await dialog.getByRole("button", { name: "Close" }).tap();
      assert(
        await page.evaluate(() => !document.querySelector("video")!.paused),
      );
    }
    await page.locator(".idle").waitFor();
    await page.locator(".surface").tap();
    await button("Pause").tap();
    await page.locator(".center").waitFor();
    assert(await page.evaluate(() => document.querySelector("video")!.paused));
    await page.locator(".center").tap();
    await button("Pause").waitFor();
    await page.setViewportSize({ width: 760, height: 360 });
    await checkControls(page);
    await button("More options").tap();
    await button("About this player").tap();
    await page.getByRole("dialog").waitFor();
    await button("Close").tap();
    await button("Disconnect").tap();
    await page.getByLabel("Invitation code").waitFor();
    console.log("Touch controls and muted autoplay fallback passed.");
  } finally {
    await browser.close();
  }
}

async function joinWithStun(
  page: Page,
  invitation: string,
  port: number,
  link: boolean,
) {
  const code = invitation.replace(/^strims1\./, "strims2.");
  const viewer = page.url();
  const configure = (port: number) => {
    (window as any).stunPort = port;
  };
  await page.evaluate(configure, port);
  const input = page.getByLabel("Invitation code");
  let prompted = false;
  const onDialog = async (dialog: Dialog) => {
    prompted = true;
    await dialog.accept();
  };
  page.on("dialog", onDialog);
  if (link) await page.goto(viewer + "#" + code);
  else {
    await input.fill(code);
    await input.press("Enter");
  }
  await page.locator(".stage").waitFor({ state: "visible", timeout: 90000 });
  if (!link) {
    await page.addInitScript((port) => {
      if (location.hash.startsWith("#strims2."))
        (window as any).stunPort = port;
    }, port);
    await page.reload();
    await page.locator(".stage").waitFor({ state: "visible", timeout: 90000 });
  }
  page.off("dialog", onDialog);
  assert.equal(prompted, false, "Version 2 must start without a prompt");
  assert(
    page.url() === viewer + "#" + code,
    "Version 2 must retain its prefix on reload",
  );
}

async function readVideoLink(page: Page) {
  const panel = page.locator("output");
  const text = await panel.innerText();
  assert.doesNotMatch(
    text,
    /strims[12]\.|\.local\b|a=candidate:|a=fingerprint:|\b(?:\d{1,3}\.){3}\d{1,3}\b/,
  );
  const label = text.match(/Connection ([0-9a-f]{10})\b/)?.[1];
  const channels = panel.locator(".media-transfer");
  if (!label || (await channels.count()) !== 1) return;
  const ids = (await channels.locator("strong").innerText()).match(
    /(\d+) → (\d+)/,
  );
  if (!ids) return;
  const [sent, received, sentBytes, receivedBytes, newBytes] = (
    await channels.locator("b").allTextContents()
  ).map(Number);
  return {
    label,
    local: ids[1],
    remote: ids[2],
    sent,
    received,
    sentBytes,
    receivedBytes,
    newBytes,
  };
}

async function verifyRestrictedIce(origin: string, invitation: string) {
  const browser = await launch(true, [
    "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  ]);
  const stun = await localStun();
  try {
    const page = await (await instrument(browser)).newPage();
    await page.goto(origin);
    await joinWithStun(page, invitation, stun.port, true);
    await page.waitForFunction(
      () => document.querySelector("video")!.videoWidth > 0,
    );
    await page.setViewportSize({ width: 320, height: 640 });
    const help = page.getByRole("dialog", { name: "Help share the stream" });
    await help.waitFor({ timeout: 45000 });
    const advice = await help.innerText();
    assert.match(advice, /Default public interface only/);
    assert.match(advice, /chrome:\/\/flags\/#webrtc-ip-handling-policy/);
    assert.doesNotMatch(advice, /Vanadium|about:config/);
    assert.match(advice, /public IP address/);
    assert.doesNotMatch(advice, /strims[12]\.|https?:|wss:|a=candidate:/);
    assert(await help.evaluate((el) => el.scrollWidth <= el.clientWidth));
    await help.getByRole("button", { name: "Close" }).click();
    await help.waitFor({ state: "hidden" });
    // Let another peer poll run while the policy is still in effect.
    await page.waitForTimeout(3500);
    assert.equal(await help.isVisible(), false);
    await page.locator(".surface").hover();
    await checkControls(page);
    await page
      .getByRole("button", { name: "Peer sharing unavailable" })
      .click();
    await help.waitFor();
    await page.keyboard.press("Escape");
    await help.waitFor({ state: "hidden" });
    assert(await page.evaluate(() => !document.querySelector("video")!.paused));
    await page.setViewportSize({ width: 1280, height: 720 });
    await openDiagnostics(page);
    const output = page.locator("output");
    await output.getByText(/Direct connections unavailable/).waitFor({
      timeout: 45000,
    });
    const panel = await output.innerText();
    assert.match(panel, /STUN server:\s*on/);
    assert.match(panel, /WebRTC connections\s*0/);
    assert.match(panel, /Local candidate events:\s*0/);
    assert.equal(stun.requests(), 0);
    console.log(
      "Restricted Chromium played video with no local ICE candidates or STUN requests.",
    );
  } finally {
    stun.close();
    await browser.close();
  }
}

async function verifyRedistribution(
  sender: Page,
  origin: string,
  invitation: string,
  withStun: boolean,
) {
  const other = await launch();
  const stun = await localStun();
  try {
    const context = await instrument(other);
    const receiver = await context.newPage();
    await receiver.goto(origin);
    if (withStun) {
      await sender.locator(".surface").hover();
      await sender.getByRole("button", { name: "Disconnect" }).click();
      await joinWithStun(sender, invitation, stun.port, false);
      await joinWithStun(receiver, invitation, stun.port, true);
    } else {
      const input = receiver.getByLabel("Invitation code");
      await input.fill(invitation);
      await input.press("Enter");
    }
    await receiver.waitForFunction(
      () => document.querySelector("video")!.videoWidth > 0,
      undefined,
      { timeout: 100000 },
    );
    const result = await eventually(async () => {
      const [left, right] = await Promise.all([
        traffic(sender),
        traffic(receiver),
      ]);
      for (const a of left) {
        const b = right.find(
          (p) =>
            a.local && a.remote && p.local === a.remote && p.remote === a.local,
        );
        if (
          b &&
          Math.max(Math.min(a.sent, b.received), Math.min(b.sent, a.received)) >
            262144
        )
          return [a.sent, a.received, b.sent, b.received];
      }
    }, 45);
    console.log(
      "Matched viewer data channel bytes, sent and received per browser",
      result,
    );
    for (const page of [sender, receiver]) {
      await page.locator(".surface").hover();
      await page
        .locator(".peer-count")
        .filter({ hasText: /^[1-9]\d* direct peers?$/ })
        .waitFor();
    }
    await Promise.all([openDiagnostics(sender), openDiagnostics(receiver)]);
    for (const page of [sender, receiver]) {
      const panel = await page.locator("output").innerText();
      console.log(
        "Local diagnostics",
        panel
          .replace(/Connection [a-f0-9]{10}/g, "Connection")
          .replaceAll("\n", " "),
      );
      assert.match(panel, /ICE state:\s*(connected|completed)/);
      assert.equal(await page.locator(".peer-warning").count(), 0);
      assert.doesNotMatch(panel, /Direct connections unavailable/);
      assert.match(
        panel,
        /Selected pair:\s*(host|srflx|prflx) → (host|srflx|prflx)/,
      );
      assert.match(
        panel,
        withStun ? /STUN server:\s*on/ : /STUN server:\s*off/,
      );
      if (withStun) assert.match(panel, /Local candidates:\s*.*srflx/);
    }
    assert(withStun ? stun.requests() >= 2 : stun.requests() === 0);
    const sample = async () => {
      const [a, b] = await Promise.all([
        readVideoLink(sender),
        readVideoLink(receiver),
      ]);
      if (
        a &&
        b &&
        a.label === b.label &&
        a.local === b.remote &&
        b.local === a.remote
      )
        return [a, b];
    };
    const [first, second] = await eventually(sample, 10);
    const delta = await eventually(async () => {
      const pair = await sample();
      if (!pair || pair[0].label !== first.label) return;
      const [a, b] = pair;
      const ab = [
        a.sent - first.sent,
        b.received - second.received,
        a.sentBytes - first.sentBytes,
        b.receivedBytes - second.receivedBytes,
        b.newBytes - second.newBytes,
      ];
      const ba = [
        b.sent - second.sent,
        a.received - first.received,
        b.sentBytes - second.sentBytes,
        a.receivedBytes - first.receivedBytes,
        a.newBytes - first.newBytes,
      ];
      if ([ab, ba].some((direction) => direction.every((value) => value > 0)))
        return { ab, ba };
    }, 40);
    console.log(
      "Matched PPSPP increases [sent chunks, received chunks, sent bytes, received bytes, new bytes accepted]",
      delta,
    );
    for (const page of [sender, receiver])
      await page.getByRole("button", { name: "Close" }).click();
    if (withStun) {
      await context.close();
      await verifyRestrictedIce(origin, invitation);
    }
  } finally {
    stun.close();
    await other.close();
  }
}

async function main() {
  const files = new Set(readdirSync("dist"));
  const temp = mkdtempSync(join(tmpdir(), "strims-browser-"));
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-days",
      "1",
      "-keyout",
      join(temp, "key"),
      "-out",
      join(temp, "cert"),
    ],
    { stdio: "ignore" },
  );
  let receivedInvitation = false;
  const disallowed: string[] = [];
  const mime = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css",
    ".wasm": "application/wasm",
    ".webmanifest": "application/manifest+json",
    ".png": "image/png",
    ".svg": "image/svg+xml",
  };
  const server = createServer(
    {
      cert: readFileSync(join(temp, "cert")),
      key: readFileSync(join(temp, "key")),
    },
    (req, res) => {
      if (/strims[12]\./.test(req.url)) receivedInvitation = true;
      const path = new URL(req.url, "https://localhost").pathname;
      const asset = path.replace(/^\/(?:player\/)?/, "") || "index.html";
      if (!files.has(asset)) {
        if (asset !== "favicon.ico") disallowed.push(path);
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, {
        "content-type": mime[extname(asset)] ?? "application/octet-stream",
      });
      res.end(readFileSync(join("dist", asset)));
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const browser = await launch().catch((error) => {
    server.close();
    rmSync(temp, { recursive: true });
    throw error;
  });
  try {
    const context = await instrument(browser);
    const page = await context.newPage();
    const outgoing: string[] = [];
    context.on("request", (request) => {
      if (new URL(request.url()).origin !== origin)
        outgoing.push(new URL(request.url()).origin);
    });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const input = page.getByLabel("Invitation code");
    const noState = () =>
      page.evaluate(async () => [
        localStorage.length,
        sessionStorage.length,
        (await indexedDB.databases()).length,
        (window as any).workers.size,
        (window as any).rtc.filter((p) => p.connectionState !== "closed")
          .length,
      ]);
    for (const path of ["/", "/player/"]) {
      await page.goto(origin + path);
      await input.waitFor();
      assert.equal(await page.title(), branding.name);
      await page
        .getByRole("heading", {
          name: branding.name,
          exact: true,
        })
        .waitFor();
      await page
        .getByText(/This site does not host or list streams\./)
        .waitFor();
      assert.equal(await input.inputValue(), "");
      await page.waitForTimeout(500);
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
      assert.deepEqual(outgoing, []);
      await page
        .getByText(/see your public IP address/)
        .first()
        .waitFor();
      await checkDonations(page, path === "/");
      await page.getByRole("button", { name: "Learn more" }).click();
      const about = page.getByRole("dialog");
      await about
        .getByRole("heading", { name: `About ${branding.name}` })
        .waitFor();
      assert.match(await about.innerText(), /free software/);
      assert.match(await about.innerText(), /do not host or monitor streams/);
      assert.equal(
        await about
          .getByRole("link", { name: "Source code" })
          .getAttribute("href"),
        "./source.tar.gz",
      );
      assert.equal(
        await about.getByText("License").getAttribute("href"),
        "./LICENSE",
      );
      await about.getByRole("button", { name: "Close" }).click();
      const linked = origin + path + "?preview=1";
      const error = page
        .getByRole("alert")
        .getByText("This invitation is invalid.");
      await page.goto(linked + "#strims1.invalid");
      await error.waitFor({ timeout: 5000 });
      assert.equal(page.url(), linked);
      await checkInstallation(page, origin + path);
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
      assert.deepEqual(outgoing, []);
      assert.equal(receivedInvitation, false);
      await page.reload();
      assert.equal(await input.inputValue(), "");
      assert.equal(await error.isVisible(), false);

      // Opening another invitation on this page is also a fragment navigation.
      await page.evaluate(() => {
        location.hash = "strims2.invalid";
      });
      await error.waitFor({ timeout: 5000 });
      assert.equal(page.url(), linked);
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
    }
    if (process.env.INTEGRATION) {
      const binaries = readdirSync(".build/target/debug/deps").filter((f) =>
        /^viewer_fixture-[0-9a-f]+$/.test(f),
      );
      assert.equal(
        binaries.length,
        1,
        "Build one fixture binary before the integration test.",
      );
      const invitations: string[] = [];
      const hash = () =>
        createHash("sha256")
          .update(readFileSync("dist/index.html"))
          .digest("hex");
      const original = hash();
      const holdSeconds = Number(process.env.PLAYBACK_SECONDS ?? "60");
      assert(
        Number.isInteger(holdSeconds) && holdSeconds > 0 && holdSeconds <= 120,
      );
      for (let round = 0; round < 2; round++) {
        const stop = join(temp, `stop-${round}`);
        const service = spawn(
          resolve(".build/target/debug/deps", binaries[0]),
          ["--ignored", "--nocapture"],
          {
            env: { ...process.env, STOP_FILE: stop },
            stdio: ["ignore", "pipe", "inherit"],
          },
        );
        let lines = "";
        service.stdout.on("data", (data) => {
          lines += data;
        });
        try {
          const address = await eventually(async () => {
            if (service.exitCode !== null)
              throw new Error("The fixture exited.");
            return /READY (127\.0\.0\.1:\d+)/.exec(lines)?.[1];
          });
          const invitation = await fixture(address);
          assert(!invitations.includes(invitation));
          invitations.push(invitation);
          const viewer = origin + (round ? "/player/?preview=1" : "/");
          const permalink = viewer + "#" + invitation;
          if (round === 1) {
            await page.goto(viewer);
            await input.waitFor();
            await input.fill(" " + invitation + " ");
            assert(page.url() === viewer, "Typing must not change the URL");
            assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
          }
          const started = Date.now();
          await page.addInitScript(() => {
            document.addEventListener(
              "play",
              (event) => {
                const video = event.target as HTMLVideoElement;
                for (let i = 0; i < video.buffered.length; i++)
                  if (
                    video.buffered.start(i) <= video.currentTime &&
                    video.currentTime < video.buffered.end(i)
                  ) {
                    Object.assign(window, {
                      firstBuffer: video.buffered.end(i) - video.currentTime,
                    });
                    break;
                  }
              },
              { capture: true, once: true },
            );
          });
          if (round === 0) await page.goto(permalink);
          else await input.press("Enter");
          const waitForPlayback = () =>
            page.waitForFunction(
              () => {
                const video = document.querySelector("video")!;
                return (
                  video.readyState >= 2 && video.videoWidth > 0 && !video.paused
                );
              },
              undefined,
              { timeout: 100000 },
            );
          await waitForPlayback();
          assert(
            page.url() === permalink,
            "Active playback needs a private link",
          );
          assert.equal(await input.isVisible(), false);
          assert.equal(
            await page
              .locator("video")
              .evaluate((v) => (v as HTMLVideoElement).muted),
            false,
          );
          assert.equal(receivedInvitation, false);
          console.log(
            `Run ${round + 1} automatic playback in ${Date.now() - started} ms`,
          );
          await page.reload();
          await waitForPlayback();
          const firstBuffer = await page.evaluate(
            () => (window as any).firstBuffer,
          );
          assert(
            firstBuffer >= 5.998,
            "First play requires six contiguous seconds",
          );
          assert(page.url() === permalink, "Reload must keep the private link");
          // A history notification alone does not mean the fragment changed.
          await page.evaluate(() => {
            window.dispatchEvent(
              new PopStateEvent("popstate", { state: history.state }),
            );
          });
          assert(page.url() === permalink, "Same entry must keep playing");
          await page.locator(".stage").waitFor({ state: "visible" });
          assert.equal(receivedInvitation, false);
          console.log("Playback resumed after reload.");
          if (round === 0) await verifyMobile(viewer + "#" + invitation);
          await page.locator(".surface").hover();
          await checkControls(page);
          await page.getByRole("button", { name: "Mute", exact: true }).click();
          assert(
            await page.evaluate(() => document.querySelector("video")!.muted),
          );
          await page.getByRole("button", { name: "Unmute" }).click();
          await page
            .getByRole("button", { name: "Mute", exact: true })
            .waitFor();
          await page.getByRole("slider", { name: "Volume" }).press("ArrowLeft");
          await page.waitForFunction(
            () => document.querySelector("video")!.volume < 1,
            undefined,
            { timeout: 3000 },
          );
          await page
            .getByRole("button", { name: "Fullscreen", exact: true })
            .click();
          const exit = page.getByRole("button", { name: "Exit fullscreen" });
          await exit.waitFor();
          assert.equal(await page.locator(".stage footer").isVisible(), false);
          await exit.click();
          if (branding.moneroAddress)
            await page.locator(".stage footer").waitFor();
          await page.getByRole("button", { name: "Pause" }).click();
          await page.locator(".center").waitFor();
          await page.getByRole("button", { name: "Return to live" }).click();
          await page.getByRole("button", { name: "Pause" }).waitFor();
          if (round === 0) await checkStallRecovery(page);
          if (process.env.REDISTRIBUTION)
            await verifyRedistribution(page, origin, invitation, round === 1);
          const sample = () =>
            page
              .locator("video")
              .evaluate((video) => (video as HTMLVideoElement).currentTime);
          const initial = await sample();
          await eventually(
            async () =>
              (await sample()) >= initial + holdSeconds ? true : undefined,
            holdSeconds + 30,
          );
          const counters = await readCounters(page);
          console.log(counters);
          assert.match(counters, /Received chunks: [1-9]\d*/);
          assert.deepEqual(outgoing, []);
          await page
            .getByRole("button", { name: "Disconnect", exact: true })
            .click();
          await input.waitFor();
          assert(
            page.url() === viewer,
            "Disconnect must remove the invitation",
          );
          assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
          assert.equal(
            await page
              .locator("video")
              .evaluate((video) => (video as HTMLVideoElement).buffered.length),
            0,
          );
          assert.equal(await input.inputValue(), "");

          await page.reload();
          assert.equal(await input.inputValue(), "");
          assert.equal(hash(), original);
          if (round === 1 && process.env.STRESS) {
            for (let cycle = 0; cycle < 20; cycle++) {
              await input.fill(invitation);
              await input.press("Enter");
              await page
                .locator(".stage")
                .waitFor({ state: "visible", timeout: 60000 });
              await page.locator(".surface").hover();
              await page
                .getByRole("button", { name: "Disconnect", exact: true })
                .click();
              await input.waitFor();
              assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
              assert.equal(await input.inputValue(), "");
              assert.equal(
                await page
                  .locator("video")
                  .evaluate((v) => (v as HTMLVideoElement).buffered.length),
                0,
              );
            }
            console.log(
              "Twenty additional connect and disconnect cycles passed.",
            );
          }
        } finally {
          writeFileSync(stop, "");
          await eventually(async () => service.exitCode ?? undefined, 5).catch(
            () => service.kill(),
          );
        }
      }
      await input.fill(invitations.at(-1)!);
      await input.press("Enter");
      await page
        .getByRole("status")
        .getByText("Waiting for broadcaster")
        .waitFor({ timeout: 20000 });
      await page.getByRole("button", { name: "Diagnostics" }).click();
      await page.locator("output").getByText("Waiting for media…").waitFor();
      await page.locator("output summary").click();
      await page.locator("output").getByText("STUN server: off").waitFor();
      await page.getByRole("button", { name: "Close" }).click();
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
      await input.waitFor();
      assert(!new URL(page.url()).hash, "Cancel must remove the invitation");
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);

      const clean = page.url();
      const privateLink = clean + "#" + invitations.at(-1);
      await page.goto(privateLink);
      await page.waitForFunction(() => history.state?.playerLink === true);
      await page.goBack();
      await input.waitFor();
      await page.goForward();
      await page.waitForTimeout(500);
      assert(page.url() === clean, "Forward must not reopen an old session");
      assert.equal(await input.inputValue(), "");
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);

      await page.goto(privateLink);
      await page.waitForFunction(() => history.state?.playerLink === true);
      await page.goto(origin + "/");
      await page.goBack();
      await input.waitFor({ timeout: 5000 });
      assert(page.url() === clean, "Back must not reopen an old session");
      assert.deepEqual(await noState(), [0, 0, 0, 0, 0]);
    }
    assert.equal(receivedInvitation, false);
    assert.deepEqual(disallowed, []);
    assert.deepEqual(errors, []);
    console.log("Browser checks passed.");
  } finally {
    await browser.close();
    server.close();
    rmSync(temp, { recursive: true });
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
