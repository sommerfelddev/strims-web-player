import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createRoot } from "react-dom/client";
import branding from "./branding.json";
import { isInvitationLink, MAX_INVITATION_LENGTH } from "./invitations/format";
import { PlayerControls } from "./PlayerControls";
import "./style.css";
import { DiagnosticsDialog } from "./DiagnosticsDialog";
import type { StatsReader } from "./streaming/engine";

const emptyStatus = "Validating invitation";

function clearInvitationLink() {
  if (!isInvitationLink(location.hash)) return;
  const url = new URL(location.href);
  url.hash = "";
  try {
    history.replaceState(null, "", url);
  } catch {
    location.replace(url.href);
  }
}

function DonationFooter() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState("");

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(branding.moneroAddress);
      setMessage("Address copied.");
    } catch {
      setMessage("Select the address above and copy it manually.");
    }
  }

  return (
    <footer>
      <button
        className="donate"
        aria-haspopup="dialog"
        onClick={() => {
          setMessage("");
          dialog.current.showModal();
        }}
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M3 9h14v6a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM17 10h2a3 3 0 0 1 0 6h-2M6 3v2m4-2v2m4-2v2" />
        </svg>
        Buy me a coffee with Monero
      </button>
      <dialog ref={dialog} aria-labelledby="donation-title">
        <h2 id="donation-title">Support the player</h2>
        <p>Scan with a Monero wallet to make an optional donation.</p>
        <img
          src="./donation.png"
          alt="Monero donation QR code"
          width="196"
          height="196"
          loading="lazy"
        />
        <code>{branding.moneroAddress}</code>
        <div className="dialog-actions">
          <a href={`monero:${branding.moneroAddress}`}>Open wallet</a>
          <button onClick={copyAddress}>Copy address</button>
          <form method="dialog">
            <button>Close</button>
          </form>
        </div>
        <div role="status">{message}</div>
      </dialog>
    </footer>
  );
}

function App() {
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState("");
  const [status, setStatus] = useState("");
  const [getStats, setGetStats] = useState<StatsReader>(null);
  const [ready, setReady] = useState(false);
  const [diagnostics, setDiagnostics] = useState(false);
  const [aspect, setAspect] = useState(16 / 9);
  const [canRetry, setCanRetry] = useState(false);
  const control = useRef<AbortController>(null);
  const wakeRetry = useRef<() => void>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const about = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);

  function stopSession() {
    control.current?.abort();
    control.current = null;
    wakeRetry.current = null;
    setGetStats(null);
    setReady(false);
    setDiagnostics(false);
    about.current.close();
    if (document.fullscreenElement === stage.current)
      void document.exitFullscreen().catch(() => undefined);
    const media = video.current;
    media.pause();
    media.muted = false;
    media.volume = 1;
    media.srcObject = null;
    media.removeAttribute("src");
    media.load();
    setCode("");
    setNotice("");
    setStatus("");
    setCanRetry(false);
    document.title = branding.name;
    requestAnimationFrame(() => input.current?.focus());
  }

  function disconnect() {
    stopSession();
    clearInvitationLink();
  }

  useEffect(() => {
    document.title = branding.name;
    const readInvitationLink = () => {
      const fragment = window.location.hash;
      if (!isInvitationLink(fragment)) return;
      if (fragment.length > MAX_INVITATION_LENGTH + 1) {
        disconnect();
        setNotice("This invitation is too large.");
        return;
      }
      void startWatching(fragment.slice(1));
    };
    // Reload opens a fresh session. Back and Forward must not resume an old one.
    const navigation = performance.getEntriesByType(
      "navigation",
    )[0] as PerformanceNavigationTiming;
    if (navigation?.type === "back_forward") clearInvitationLink();
    else readInvitationLink();
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) disconnect();
    };
    // A popstate notification can refer to the current entry. Only a
    // changed fragment can switch streams within the same document.
    const changeLink = () => {
      stopSession();
      if (history.state?.playerLink) clearInvitationLink();
      else readInvitationLink();
    };
    window.addEventListener("hashchange", changeLink);
    window.addEventListener("pagehide", stopSession);
    window.addEventListener("pageshow", restore);
    return () => {
      window.removeEventListener("hashchange", changeLink);
      window.removeEventListener("pagehide", stopSession);
      window.removeEventListener("pageshow", restore);
      control.current?.abort();
    };
  }, []);

  function submit(event: FormEvent) {
    event.preventDefault();
    void startWatching(code);
  }

  async function startWatching(invitationCode: string) {
    if (control.current) return;
    const session = new AbortController();
    control.current = session;
    const current = () =>
      control.current === session && !session.signal.aborted;
    setNotice("");
    about.current.close();
    setStatus(emptyStatus);
    try {
      if (
        !window.isSecureContext ||
        !window.WebAssembly ||
        !window.Worker ||
        !window.RTCPeerConnection
      )
        throw new Error(
          "Open this page over HTTPS in a browser with WebAssembly, workers and WebRTC.",
        );
      const { adapter } = await import("./invitations/adapter");
      const invitation = adapter.parse(invitationCode);
      await adapter.validate(invitation);
      if (!current()) return;
      if (
        invitation.stun &&
        !window.confirm(
          `Use ${invitation.stun}? This server and other peers can see your public IP address.`,
        )
      )
        throw new Error("Connection cancelled.");
      try {
        history.replaceState(
          { playerLink: true },
          "",
          "#" + invitationCode.trim(),
        );
      } catch {
        throw new Error(
          "The browser could not set the private link. Reload and try again.",
        );
      }
      setCode("");
      const { playStream, AccessError, delay, IceDiagnostics } =
        await import("./streaming/engine");
      const ice = new IceDiagnostics();
      for (let attempt = 0; current(); attempt++) {
        const run = new AbortController();
        const abort = () => run.abort();
        session.signal.addEventListener("abort", abort, { once: true });
        try {
          await adapter.validate(invitation);
          await playStream(
            invitation,
            video.current,
            run.signal,
            setStatus,
            ice,
            (read) => {
              if (current()) setGetStats(() => read);
            },
            () => {
              if (current()) setReady(true);
            },
          );
        } catch (error) {
          if (!current()) return;
          if (
            error instanceof AccessError ||
            (error instanceof Error &&
              error.message === "This invitation expired.")
          )
            throw error;
          setReady(false);
          setStatus("Waiting for broadcaster");
          setCanRetry(true);
        } finally {
          run.abort();
          session.signal.removeEventListener("abort", abort);
        }
        const retry = new AbortController();
        const cancel = () => retry.abort();
        wakeRetry.current = cancel;
        session.signal.addEventListener("abort", cancel, { once: true });
        if (attempt < 7) {
          const ms =
            Math.min(30000, 1000 * 2 ** attempt) * (0.8 + Math.random() * 0.2);
          await delay(ms, retry.signal).catch(() => {
            if (!session.signal.aborted) attempt = -1;
          });
        } else {
          await new Promise<void>((resolve) =>
            retry.signal.addEventListener("abort", () => resolve(), {
              once: true,
            }),
          );
          attempt = -1;
        }
        session.signal.removeEventListener("abort", cancel);
        wakeRetry.current = null;
        if (current()) setCanRetry(false);
      }
    } catch (error) {
      if (!current()) return;
      const message =
        error instanceof Error ? error.message : "The stream could not start.";
      disconnect();
      setNotice(
        message.startsWith("Failed to fetch") || message.startsWith("Loading")
          ? "The player could not load. Reload this page and try again."
          : message,
      );
    }
  }

  return (
    <>
      {!status && (
        <main className="invitation">
          <img src="./favicon.svg" width="48" height="48" alt="" />
          <h1>{branding.name}</h1>
          <p>
            Use an invitation to watch a private Strims livestream in your
            browser. This free, open-source player receives video through a
            peer-to-peer network. This site does not host or list streams.
          </p>
          <form onSubmit={submit} autoComplete="off">
            <label htmlFor="code">Invitation code</label>
            <div className="field">
              <input
                ref={input}
                id="code"
                type="password"
                value={code}
                placeholder="Paste invitation code"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                autoComplete="off"
                maxLength={MAX_INVITATION_LENGTH}
                onChange={(event) => setCode(event.target.value)}
              />
              {code && (
                <button
                  type="button"
                  onClick={() => {
                    setCode("");
                    input.current.focus();
                  }}
                >
                  Clear
                </button>
              )}
              {!code && navigator.clipboard?.readText && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const paste = await navigator.clipboard.readText();
                      if (control.current || !input.current) return;
                      setCode(paste.slice(0, MAX_INVITATION_LENGTH + 1));
                      input.current.focus();
                    } catch {
                      setNotice("Use your browser’s paste command.");
                    }
                  }}
                >
                  Paste
                </button>
              )}
            </div>
            {notice && (
              <p className="error" role="alert">
                {notice}
              </p>
            )}
            <button className="primary" disabled={!code.trim()}>
              Start watching
            </button>
          </form>
          <aside>
            Peers can receive video from you and see your public IP address.{" "}
            <button className="link" onClick={() => about.current.showModal()}>
              Learn more
            </button>
          </aside>
          {branding.moneroAddress && <DonationFooter />}
        </main>
      )}
      {status && !ready && (
        <main className="connecting">
          <h1 role="status">{status}</h1>
          <button onClick={disconnect}>Cancel</button>
          {getStats && (
            <button onClick={() => setDiagnostics(true)}>Diagnostics</button>
          )}
          {canRetry && (
            <button onClick={() => wakeRetry.current?.()}>Retry</button>
          )}
        </main>
      )}
      <div className="stage" ref={stage} hidden={!ready}>
        <div
          className="picture"
          style={{ width: `min(100%, calc(var(--video-height) * ${aspect}))` }}
        >
          <video
            ref={video}
            playsInline
            disableRemotePlayback
            aria-label="Live stream"
            onResize={({ currentTarget: media }) => {
              if (media.videoHeight)
                setAspect(media.videoWidth / media.videoHeight);
            }}
          />
          {ready && (
            <PlayerControls
              video={video.current}
              stage={stage.current}
              getStats={getStats}
              diagnostics={() => setDiagnostics(true)}
              disconnect={disconnect}
              about={() => about.current.showModal()}
            />
          )}
        </div>
        {ready && branding.moneroAddress && <DonationFooter />}
        {ready && diagnostics && (
          <DiagnosticsDialog
            getStats={getStats}
            close={() => setDiagnostics(false)}
          />
        )}
      </div>
      {!ready && diagnostics && (
        <DiagnosticsDialog
          getStats={getStats}
          close={() => setDiagnostics(false)}
        />
      )}
      <dialog ref={about} aria-labelledby="about-title">
        <h2 id="about-title">About {branding.name}</h2>
        <p>
          {branding.name} is free software under the GNU AGPL version 3. We do
          not host or monitor streams. The player does not tell us what you
          watch.
        </p>
        <p>
          Your browser shares video with peers. They and the network operator
          can see your public IP address.
        </p>
        <p>
          Anyone with the link can use your invitation. Refresh to reconnect.
          Disconnect to remove the invitation from the address bar. Your browser
          may keep a copy in its history.
        </p>
        <p>
          You are responsible for how you use the player. To the extent the law
          permits, we accept no liability for its use.
        </p>
        <div className="dialog-actions">
          <a href="./source.tar.gz">Source code</a>
          <a href="./LICENSE">License</a>
          <form method="dialog">
            <button>Close</button>
          </form>
        </div>
      </dialog>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
