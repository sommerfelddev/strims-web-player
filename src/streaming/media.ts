import type { PlayerStats } from "../../.build/strims/src/lib/media/units";

function codecName(codec?: string | null) {
  if (!codec) return;
  if (/^avc[13]\./i.test(codec)) return "H.264";
  if (/^(hvc1|hev1)\./i.test(codec)) return "H.265";
  if (/^av01\./i.test(codec)) return "AV1";
  if (/^vp09\./i.test(codec)) return "VP9";
  if (/^mp4a\.40\.(2|5|29)$/i.test(codec)) return "AAC";
  return codec;
}

export class MediaDiagnostics {
  private previous?: {
    at: number;
    bytes: number;
    frames?: number;
    restarts: number;
  };

  read(stats: PlayerStats, at: number) {
    const { bytes, totalFrames, droppedFrames, restarts, currentTime } = stats;
    const frames =
      totalFrames != null && droppedFrames != null
        ? totalFrames - droppedFrames
        : undefined;
    const previous = this.previous;
    this.previous = { at, bytes, frames, restarts };
    let bitrate: number | undefined;
    let fps: number | undefined;
    if (previous && previous.restarts === restarts) {
      // Sample only while diagnostics is open. Ignore stale samples after
      // backgrounding and counters that reset with the media source.
      const seconds = (at - previous.at) / 1000;
      if (seconds > 0 && seconds <= 10) {
        if (bytes >= previous.bytes)
          bitrate = (8 * (bytes - previous.bytes)) / seconds;
        if (
          frames != null &&
          previous.frames != null &&
          frames >= previous.frames
        )
          fps = (frames - previous.frames) / seconds;
      }
    }
    const range = stats.buffered.find(
      ([start, end]) => start <= currentTime && currentTime < end,
    );
    return {
      width: stats.width,
      height: stats.height,
      videoCodec: codecName(stats.codecs.video),
      audioCodec: codecName(stats.codecs.audio),
      bitrate,
      fps,
      buffered: range ? range[1] - currentTime : 0,
      dropped: droppedFrames,
    };
  }
}
