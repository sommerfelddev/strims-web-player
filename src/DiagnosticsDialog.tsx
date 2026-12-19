import { useEffect, useRef, useState } from "react";
import type { PlaybackStats, StatsReader } from "./streaming/engine";
import { noLocalCandidates } from "./streaming/ice";

function Diagnostics({ stats }: { stats: PlaybackStats }) {
  const values = [
    ["STUN server", stats.stun ? "on" : "off"],
    ["Connected WebRTC peers", stats.peers],
    ["Dropped frames", stats.frames],
    ["Received chunks", stats.receivedChunks],
    ["Sent chunks", stats.uploadedChunks],
    ["Received media bytes", stats.receivedBytes],
    ["Sent media bytes", stats.uploadedBytes],
    ["Node WASM memory bytes", stats.wasmBytes],
  ];
  return (
    <output aria-live="off">
      {values.map(
        ([label, value]) =>
          value != null && (
            <span key={String(label)}>
              {label}: <b>{String(value)}</b>
            </span>
          ),
      )}
      {noLocalCandidates(stats.ice ?? []) && (
        <strong>
          The browser found no local ICE candidates. Check your WebRTC policy,
          VPN or proxy settings. Direct peer connections need a local candidate.
        </strong>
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
            WebRTC video · PPSPP {String(peer.channel)} → {String(peer.remote)}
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
    <dialog ref={dialog} onClose={close} aria-labelledby="diagnostics-title">
      <h2 id="diagnostics-title">Diagnostics</h2>
      {metrics ? <Diagnostics stats={metrics} /> : <p>Reading statistics…</p>}
      <form method="dialog">
        <button>Close</button>
      </form>
    </dialog>
  );
}
