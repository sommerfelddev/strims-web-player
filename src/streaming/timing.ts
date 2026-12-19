import type { Range } from "../../.build/strims/src/lib/media/ranges";

export const LIVE_DELAY = 6;

export function livePosition(ranges: Range[]) {
  const latest = ranges.at(-1);
  if (!latest || latest[1] - latest[0] < LIVE_DELAY) return;
  return latest[1] - LIVE_DELAY;
}
