import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const types = {
  js: ["application/javascript", "text/javascript"],
  wasm: ["application/wasm"],
  css: ["text/css"],
  html: ["text/html"],
  webmanifest: ["application/manifest+json"],
  svg: ["image/svg+xml"],
  png: ["image/png"],
};

async function verify() {
  const url = new URL(process.argv[2]);
  assert(
    url.protocol === "https:" &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      url.pathname.endsWith("/"),
    "Use a clean HTTPS URL with a trailing slash.",
  );
  const root = process.env.PLAYER_DIST || "dist";
  const files = readdirSync(root).filter(
    (name) =>
      /\.(js|css|wasm|webmanifest|svg|png)$/.test(name) ||
      ["index.html", "LICENSE", "source.tar.gz"].includes(name),
  );
  assert(
    files.includes("index.html") &&
      files.includes("source.tar.gz") &&
      files.includes("LICENSE") &&
      files.some((name) => name.endsWith(".wasm")),
    "The expected release is incomplete.",
  );

  for (const name of files) {
    const path = name === "index.html" ? "" : name;
    const response = await fetch(new URL(path, url), {
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    assert.equal(response.status, 200, name);
    const type = types[name.split(".").at(-1)];
    if (type)
      assert(
        type.includes(response.headers.get("content-type")?.split(";")[0]),
        "Unexpected MIME type for " + name,
      );
    const cache = response.headers.get("cache-control") || "";
    if (/\.[a-f0-9]{12}\.(js|css|wasm)$/.test(name)) {
      assert(
        /\bimmutable\b/.test(cache) &&
          /\bmax-age=31536000\b/.test(cache) &&
          !/no-cache|no-store/.test(cache),
        "Incorrect asset caching for " + name,
      );
    } else {
      assert(
        /no-cache|max-age=0\b/.test(cache) && !cache.includes("immutable"),
        "Expected revalidation for " + name,
      );
    }
    if (!path) {
      for (const [key, value] of Object.entries({
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "cross-origin-resource-policy": "same-origin",
      }))
        assert.equal(response.headers.get(key), value, key);
      const policy = response.headers.get("permissions-policy") || "";
      for (const feature of ["camera", "microphone", "geolocation"])
        assert(
          policy.includes(feature + "=()"),
          "Missing restriction for " + feature,
        );
    }
    assert(
      readFileSync(join(root, name)).equals(
        Buffer.from(await response.arrayBuffer()),
      ),
      "Deployment differs from the release for " + name,
    );
  }
  const missing = await fetch(new URL("missing-player-asset.js", url), {
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
  assert.equal(missing.status, 404, "Missing files must return HTTP 404");

  if (process.argv[3] === "--http-only") {
    console.log("Verified static files, HTTPS and headers at", url.href);
    return;
  }

  const { chromium } = await import("playwright-core");
  const args: string[] = [];
  if (url.hostname === "127.0.0.1" && process.env.LOCAL_TLS_TEST === "1") {
    // Trust only the temporary test server key in Chromium.
    const cert = new X509Certificate(
      readFileSync(process.env.NODE_EXTRA_CA_CERTS),
    );
    const key = cert.publicKey.export({ format: "der", type: "spki" });
    args.push(
      "--ignore-certificate-errors-spki-list=" +
        createHash("sha256").update(key).digest("base64"),
    );
  }
  const browser = await chromium.launch({
    args,
    executablePath:
      process.env.CHROMIUM ||
      execFileSync("which", ["chromium"], { encoding: "utf8" }).trim(),
  });
  try {
    const page = await browser.newPage({
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(10000);
    let unexpected = false;
    await page.route("**/*", (route) => {
      const request = route.request();
      const target = new URL(request.url());
      if (
        target.origin !== url.origin ||
        target.search ||
        /strims[12]\./.test(target.pathname) ||
        request.method() !== "GET" ||
        request.resourceType() === "media"
      ) {
        unexpected = true;
        return route.abort();
      }
      return route.continue();
    });
    page.on("pageerror", () => {
      unexpected = true;
    });
    await page.routeWebSocket("**", (ws) => {
      unexpected = true;
      void ws.close();
    });
    await page.addInitScript(() => {
      for (const name of ["Worker", "RTCPeerConnection"]) {
        window[name] = class {
          constructor() {
            document.documentElement.dataset.connection = "attempted";
            throw new Error("Unexpected connection");
          }
        };
      }
    });
    await page.goto(url.href);
    const input = page.getByLabel("Invitation code");
    assert.equal(await input.inputValue(), "");
    await page.waitForTimeout(500);
    await page.evaluate(() => {
      location.hash = "strims2.invalid";
    });
    await page
      .getByRole("alert")
      .getByText("This invitation is invalid.")
      .waitFor();
    assert.equal(page.url(), url.href);
    assert.equal(await input.inputValue(), "");
    assert.equal(
      await page.evaluate(
        async () =>
          !!document.documentElement.dataset.connection ||
          !!localStorage.length ||
          !!sessionStorage.length ||
          !!(await indexedDB.databases()).length,
      ),
      false,
    );
    assert(!unexpected, "Unexpected connection, request or browser error");
    console.log(
      "Verified static files, HTTPS, headers, isolation and invitation handling at",
      url.href,
    );
  } finally {
    await browser.close();
  }
}

verify().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
