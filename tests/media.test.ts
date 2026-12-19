import assert from "node:assert/strict";
import { test } from "node:test";
import type { PlayerStats } from "../.build/strims/src/lib/media/units";
import { MediaDiagnostics } from "../src/streaming/media";

const stats = {
  bytes: 1000,
  width: 640,
  height: 360,
  codecs: { video: "avc1.640028", audio: "mp4a.40.2" },
  currentTime: 2.5,
  buffered: [
    [1, 4],
    [6, 8],
  ],
  totalFrames: 100,
  droppedFrames: 5,
  restarts: 0,
} as PlayerStats;

test("show codecs and only the playable buffer before a gap", () => {
  const media = new MediaDiagnostics();
  const first = media.read(stats, 0);
  assert.equal(first.buffered, 1.5);
  assert.equal(first.videoCodec, "H.264");
  assert.equal(first.audioCodec, "AAC");
  assert.equal(first.bitrate, undefined);
  assert.equal(first.fps, undefined);
  assert.equal(media.read({ ...stats, currentTime: 5 }, 2000).buffered, 0);
});

test("measure combined media input and displayed frames over actual elapsed time", () => {
  const media = new MediaDiagnostics();
  media.read(stats, 0);
  const next = media.read(
    {
      ...stats,
      bytes: 501000,
      totalFrames: 177,
      droppedFrames: 7,
    },
    2500,
  );
  assert.equal(next.bitrate, 1600000);
  assert.equal(next.fps, 30);
});

test("omit rates after resets, long gaps and unsupported frame counters", () => {
  const media = new MediaDiagnostics();
  media.read(stats, 0);
  assert.equal(media.read({ ...stats, bytes: 5 }, 2000).bitrate, undefined);
  assert.equal(media.read({ ...stats, restarts: 1 }, 4000).fps, undefined);
  assert.equal(media.read(stats, 6000).bitrate, undefined);
  assert.equal(media.read(stats, 24000).bitrate, undefined);
  assert.equal(
    media.read({ ...stats, totalFrames: null }, 26000).fps,
    undefined,
  );
});
