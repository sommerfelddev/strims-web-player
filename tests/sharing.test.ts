import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SharingAdvice } from "../src/SharingAdvice";

function guide(userAgent: string) {
  const html = renderToStaticMarkup(
    createElement(SharingAdvice, { userAgent }),
  );
  assert(!html.includes(userAgent));
  return html;
}

test("Firefox and LibreWolf show Firefox ICE preferences", () => {
  for (const agent of [
    "Mozilla/5.0 Gecko/20100101 Firefox/154.0",
    "LibreWolf/162.0",
  ]) {
    const advice = guide(agent);
    assert.match(advice, /about:config/);
    assert.match(advice, /media.peerconnection.ice.relay_only/);
    assert.doesNotMatch(advice, /chrome:\/\/flags/);
  }
});

test("show the Chromium flag only as an option and include Vanadium on Android", () => {
  assert.match(guide("HeadlessChrome/159.0.0.0"), /chrome:\/\/flags/);
  const desktop = guide("Mozilla/5.0 Chrome/154.0.0.0 Safari/537.36 Edg/154");
  assert.match(desktop, /chrome:\/\/flags\/#webrtc-ip-handling-policy/);
  assert.doesNotMatch(desktop, /Vanadium|about:config/);
  const android = guide(
    "Mozilla/5.0 (Linux; Android 10; K) Chrome/154.0.0.0 Mobile Safari/537.36",
  );
  assert.match(android, /Vanadium/);
  assert.match(android, /chrome:\/\/flags/);
  const vanadium = guide("Vanadium/160.0 Chrome/160.0");
  assert.match(vanadium, /Privacy and security/);
  assert.doesNotMatch(vanadium, /chrome:\/\/flags/);
});

test("other browsers and iOS wrappers get generic advice", () => {
  for (const agent of [
    "Unknown/123",
    "iPhone CriOS/154.0",
    "iPad FxiOS/154.0",
    "Macintosh Safari/605.1.15",
  ]) {
    const advice = guide(agent);
    assert.match(advice, /WebRTC/);
    assert.doesNotMatch(advice, /chrome:\/\/flags|about:config|Vanadium/);
  }
});
