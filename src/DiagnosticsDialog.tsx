import { useEffect, useRef, useState } from "react";
import type { PlaybackStats, StatsReader } from "./streaming/engine";
import { noLocalCandidates } from "./streaming/ice";

function bitrate(bits?: number) {
  if (bits == null) return "—";
  return bits >= 1e6
    ? `${(bits / 1e6).toFixed(2)} Mbps`
    : `${Math.round(bits / 1000)} kbps`;
}

function Diagnostics({ stats }: { stats: PlaybackStats }) {
  const media = stats.media;
  const uploaded = stats.uploadedBytes;
  return (
    <output aria-live="off">
      {stats.playbackError ? (
        <strong className="issue">The browser could not play the video.</strong>
      ) : (
        noLocalCandidates(stats.ice ?? []) && (
          <strong className="issue">
            Direct connections unavailable. Check your browser’s WebRTC, VPN or
            proxy settings.
          </strong>
        )
      )}
      {media ? (
        <>
          <section>
            <h3>Media</h3>
            <span>
              Resolution{" "}
              <b>
                {media.width && media.height
                  ? `${media.width} × ${media.height}`
                  : "—"}
              </b>
            </span>
            <span>
              Stream bitrate <b>{bitrate(media.bitrate)}</b>
            </span>
            <span>
              Frame rate{" "}
              <b>{media.fps == null ? "—" : `${media.fps.toFixed(1)} fps`}</b>
            </span>
            <span>
              Video codec <b>{media.videoCodec ?? "—"}</b>
            </span>
            <span>
              Audio codec <b>{media.audioCodec ?? "—"}</b>
            </span>
          </section>
          <section>
            <h3>Playback</h3>
            <span>
              Buffered ahead <b>{media.buffered.toFixed(1)} s</b>
            </span>
            <span>
              Dropped frames <b>{media.dropped ?? "—"}</b>
            </span>
          </section>
        </>
      ) : (
        <span>Waiting for media…</span>
      )}
      <section>
        <h3>Peers</h3>
        <span>
          WebRTC connections <b>{stats.peers}</b>
        </span>
        {uploaded != null && (
          <span>
            Media uploaded{" "}
            <b>
              {uploaded < 1000000n
                ? `${uploaded / 1000n} kB`
                : `${(Number(uploaded) / 1e6).toFixed(1)} MB`}
            </b>
          </span>
        )}
      </section>
      <details>
        <summary>Connection details</summary>
        <span>
          STUN server: <b>{stats.stun ? "on" : "off"}</b>
        </span>
        {stats.receivedChunks != null && (
          <span>
            Received chunks: <b>{String(stats.receivedChunks)}</b>
          </span>
        )}
        {stats.ice?.map((pc, index) => (
          <section key={index}>
            <strong>
              {pc.ended ? "Ended connection" : "Connection"}{" "}
              {pc.label ?? index + 1}
            </strong>
            <span>
              Peer state: <b>{pc.state}</b>
            </span>
            <span>
              ICE gathering: <b>{pc.gathering}</b>
            </span>
            <span>
              ICE state: <b>{pc.ice}</b>
            </span>
            {pc.errors.length > 0 && (
              <span>
                ICE error codes: <b>{pc.errors.join(", ")}</b>
              </span>
            )}
            <span>
              Local candidates: <b>{pc.local}</b>
            </span>
            {pc.local === "none" && (
              <span>
                Local candidate events: <b>{pc.candidateEvents}</b>
              </span>
            )}
            <span>
              Remote candidates: <b>{pc.remote}</b>
            </span>
            <span>
              Selected pair: <b>{pc.selected ?? "unavailable"}</b>
            </span>
            {pc.sent != null && (
              <span>
                Channel bytes sent: <b>{pc.sent}</b>
              </span>
            )}
            {pc.received != null && (
              <span>
                Channel bytes received: <b>{pc.received}</b>
              </span>
            )}
          </section>
        ))}
        {stats.transfers?.map((peer) => (
          <section key={String(peer.channel)} className="media-transfer">
            <strong>
              WebRTC video · PPSPP {String(peer.channel)} →{" "}
              {String(peer.remote)}
            </strong>
            <span>
              Chunks sent: <b>{String(peer.sent ?? "—")}</b>
            </span>
            <span>
              Chunks received: <b>{String(peer.received ?? "—")}</b>
            </span>
            <span>
              Video bytes sent: <b>{String(peer.sentBytes ?? "—")}</b>
            </span>
            <span>
              Video bytes received: <b>{String(peer.receivedBytes ?? "—")}</b>
            </span>
            <span>
              New video bytes accepted: <b>{String(peer.newBytes ?? "—")}</b>
            </span>
          </section>
        ))}
        {stats.transfers?.length === 0 && (
          <span>No active WebRTC video channel</span>
        )}
      </details>
    </output>
  );
}

export function DiagnosticsDialog({
  getStats,
  close,
}: {
  getStats: StatsReader;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [metrics, setMetrics] = useState<PlaybackStats>(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);
  useEffect(() => {
    let active = true;
    setMetrics(null);
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const stats = await getStats(true).catch(() => undefined);
      if (!active) return;
      setMetrics(stats);
      timer = setTimeout(refresh, 2000);
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [getStats]);

  return (
    <dialog
      className="diagnostics"
      ref={dialog}
      onClose={close}
      aria-labelledby="diagnostics-title"
    >
      <header>
        <h2 id="diagnostics-title">Diagnostics</h2>
        <form method="dialog">
          <button aria-label="Close">×</button>
        </form>
      </header>
      {metrics ? (
        <Diagnostics stats={metrics} />
      ) : (
        <p>
          {metrics === null
            ? "Reading statistics…"
            : "Statistics unavailable. Retrying…"}
        </p>
      )}
    </dialog>
  );
}
