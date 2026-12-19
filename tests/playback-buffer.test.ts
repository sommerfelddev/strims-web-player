import assert from "node:assert/strict";
import { test } from "node:test";
import {
  LiveEdge,
  type PlaybackState,
} from "../.build/strims/src/lib/media/live";
import { BACK_BUFFER } from "../.build/strims/src/lib/media/sink";
import { LIVE_DELAY, livePosition } from "../src/streaming/timing";

const state = (overrides: Partial<PlaybackState> = {}): PlaybackState => ({
  now: 0,
  currentTime: 0,
  paused: true,
  seeking: false,
  waiting: false,
  ranges: [],
  ...overrides,
});

test("join at six seconds behind live only when the latest range is continuous", () => {
  const live = new LiveEdge(LIVE_DELAY);
  live.arrive(0, 15);
  assert.deepEqual(
    live.tick(
      state({
        ranges: [
          [0, 5],
          [10, 15],
        ],
      }),
    ),
    {},
  );
  assert.deepEqual(live.tick(state({ now: 3, ranges: [[10, 15.99]] })), {});
  assert.deepEqual(live.tick(state({ now: 4, ranges: [[10, 16]] })), {
    seek: 10,
    play: true,
  });
  assert.equal(live.stats().target, 6);
  assert.equal(BACK_BUFFER, 12);
});

test("pause on underflow and wait for six continuous seconds before recovery", () => {
  const live = new LiveEdge(LIVE_DELAY);
  live.arrive(0, 20);
  assert.deepEqual(live.tick(state({ ranges: [[0, 20]] })), {
    seek: 14,
    play: true,
  });
  assert.deepEqual(
    live.tick(
      state({
        now: 8,
        currentTime: 20,
        paused: false,
        waiting: true,
        ranges: [[8, 20]],
      }),
    ),
    { pause: true },
  );
  assert.equal(live.buffering, true);
  assert.deepEqual(
    live.tick(
      state({
        now: 8.5,
        currentTime: 20,
        ranges: [[8, 21]],
      }),
    ),
    {},
  );
  assert.deepEqual(
    live.tick(
      state({
        now: 9,
        currentTime: 20,
        paused: true,
        ranges: [
          [8, 22],
          [23, 28],
        ],
      }),
    ),
    {},
  );
  assert.equal(live.stats().target, 6);
  assert.deepEqual(
    live.tick(
      state({
        now: 12,
        currentTime: 20,
        paused: true,
        ranges: [
          [8, 22],
          [23, 29],
        ],
      }),
    ),
    { seek: 23, play: true },
  );
  assert.equal(live.buffering, false);
  assert.equal(live.stats().target, 6);
  assert.equal(live.stats().stalls, 1);
});

test("return to live leaves six seconds in the same range", () => {
  assert.equal(
    livePosition([
      [0, 20],
      [21, 26],
    ]),
    undefined,
  );
  assert.equal(
    livePosition([
      [0, 20],
      [21, 28],
    ]),
    22,
  );
});
