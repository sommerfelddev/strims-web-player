import { type RefObject, useEffect, useRef, useState } from "react";
import { SharingAdvice } from "./SharingAdvice";
import type { StatsReader } from "./streaming/engine";
import { livePosition } from "./streaming/timing";
import { timeRanges } from "../.build/strims/src/lib/media/ranges";

const icons = {
  Play: "M6 4v16l14-8z",
  Pause: "M7 5v14h2V5zM15 5v14h2V5z",
  Mute: "M3 9h4l5-4v14l-5-4H3z M16 9a5 5 0 0 1 0 6 M19 6a9 9 0 0 1 0 12",
  Unmute: "M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5",
  Fullscreen: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5",
  "Exit fullscreen": "M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5",
  "More options": "M5 12h.1m6.9 0h.1m6.9 0h.1",
  "Peer sharing unavailable":
    "M10.3 4a2 2 0 0 1 3.4 0l8 14a2 2 0 0 1-1.7 3H4a2 2 0 0 1-1.7-3z M12 9v4m0 4h.01",
  Disconnect: "M6 6l12 12M6 18 18 6",
};

function IconButton({
  label,
  onClick,
  className,
  expanded,
}: {
  label: keyof typeof icons;
  onClick: () => void;
  className?: string;
  expanded?: boolean;
}) {
  return (
    <button
      className={className}
      aria-label={label}
      title={label}
      aria-expanded={expanded}
      onClick={onClick}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill={label === "Play" || label === "Pause" ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth={label === "More options" ? 3.5 : 2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={icons[label]} />
      </svg>
    </button>
  );
}

interface Props {
  video: HTMLVideoElement;
  stage: HTMLDivElement;
  getStats: StatsReader;
  sharingHelpShown: RefObject<boolean>;
  diagnostics: () => void;
  disconnect: () => void;
  about: () => void;
}

export function PlayerControls({
  video,
  stage,
  getStats,
  sharingHelpShown,
  diagnostics,
  disconnect,
  about,
}: Props) {
  const [playing, setPlaying] = useState(!video.paused);
  const [muted, setMuted] = useState(video.muted);
  const [volume, setVolume] = useState(video.volume);
  const [changedSound, setChangedSound] = useState(false);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const [idle, setIdle] = useState(false);
  const [options, setOptions] = useState(false);
  const [directPeers, setDirectPeers] = useState<bigint>();
  const [sharingUnavailable, setSharingUnavailable] = useState(false);
  const sharingHelp = useRef<HTMLDialogElement>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  function showSharingHelp() {
    sharingHelp.current.showModal();
    sharingHelpShown.current = true;
    setOptions(false);
  }

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const stats = await getStats().catch(() => undefined);
      if (!active) return;
      setDirectPeers(stats?.directSwarmPeers);
      setSharingUnavailable(!!stats?.missingCandidates);
      if (
        stats?.missingCandidates &&
        !sharingHelpShown.current &&
        !document.hidden &&
        !document.querySelector("dialog[open]")
      )
        showSharingHelp();
      timer = setTimeout(refresh, 3000);
    }
    void refresh();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [getStats, sharingHelpShown]);

  function wake() {
    clearTimeout(hideTimer.current);
    setIdle(false);
    hideTimer.current = setTimeout(() => setIdle(true), 2800);
  }

  function togglePlayback() {
    if (video.paused) void video.play().catch(() => undefined);
    else video.pause();
  }

  function toggleSound() {
    setChangedSound(true);
    if (!video.volume) {
      video.volume = 1;
      video.muted = false;
    } else video.muted = !video.muted;
  }

  function live() {
    const position = livePosition(timeRanges(video.buffered));
    if (position === undefined) return;
    video.currentTime = position;
    void video.play().catch(() => undefined);
  }

  useEffect(() => {
    const events = new AbortController();
    const opts = { signal: events.signal };
    const updatePlayback = () => {
      setPlaying(!video.paused);
      wake();
    };
    const updateSound = () => {
      setMuted(video.muted);
      setVolume(video.volume);
    };
    video.addEventListener("playing", updatePlayback, opts);
    video.addEventListener("pause", updatePlayback, opts);
    video.addEventListener("volumechange", updateSound, opts);
    // Native dialog close events do not bubble. Restore the controls even
    // when the viewer spent longer than the idle timeout in the dialog.
    document.addEventListener("close", wake, { ...opts, capture: true });
    document.addEventListener(
      "fullscreenchange",
      () => {
        setFullscreen(!!document.fullscreenElement);
        wake();
      },
      opts,
    );
    document.addEventListener(
      "keydown",
      (event) => {
        if (
          document.querySelector("dialog[open]") ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        wake();
        if (event.key === "Escape") setOptions(false);
        if (event.repeat || event.target instanceof HTMLInputElement) return;
        if (event.key === " " && !(event.target instanceof HTMLButtonElement)) {
          event.preventDefault();
          togglePlayback();
        }
        if (event.key.toLowerCase() === "m") toggleSound();
      },
      opts,
    );
    updatePlayback();
    updateSound();
    return () => {
      events.abort();
      clearTimeout(hideTimer.current);
    };
  }, [video]);

  const hidden = idle && playing && !options;
  return (
    <div
      className={hidden ? "overlay idle" : "overlay"}
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") wake();
      }}
      onFocus={wake}
    >
      <div
        className="surface"
        onPointerUp={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          if (options) setOptions(false);
          else if (event.pointerType === "touch") {
            if (!hidden && playing) setIdle(true);
            else wake();
            return;
          } else togglePlayback();
          wake();
        }}
      />
      <div className="controls" onClick={wake}>
        <div className="peer-status">
          {sharingUnavailable && (
            <IconButton
              label="Peer sharing unavailable"
              className="peer-warning"
              onClick={showSharingHelp}
            />
          )}
          {directPeers !== undefined && (
            <span className="peer-count">
              {directPeers.toLocaleString()} direct{" "}
              {directPeers === 1n ? "peer" : "peers"}
            </span>
          )}
        </div>
        {muted && !changedSound && !options && (
          <button className="sound" onClick={toggleSound}>
            Enable sound
          </button>
        )}
        <IconButton
          label="Disconnect"
          className="disconnect"
          onClick={disconnect}
        />
        {!playing && (
          <IconButton
            label="Play"
            className="center"
            onClick={togglePlayback}
          />
        )}
        <div className="toolbar" role="group" aria-label="Playback controls">
          <IconButton
            label={playing ? "Pause" : "Play"}
            onClick={togglePlayback}
          />
          <IconButton
            label={muted || !volume ? "Unmute" : "Mute"}
            onClick={toggleSound}
          />
          <input
            type="range"
            min="0"
            max="1"
            value={muted ? 0 : volume}
            step=".05"
            aria-label="Volume"
            onChange={(event) => {
              setChangedSound(true);
              video.volume = Number(event.target.value);
              video.muted = false;
              setMuted(false);
              setVolume(video.volume);
            }}
          />
          <button
            className="live"
            title="Return to live"
            aria-label="Return to live"
            onClick={live}
          >
            Live
          </button>
          <IconButton
            label="More options"
            expanded={options}
            onClick={() => setOptions(!options)}
          />
          {document.fullscreenEnabled && (
            <IconButton
              label={fullscreen ? "Exit fullscreen" : "Fullscreen"}
              onClick={() => {
                const action = document.fullscreenElement
                  ? document.exitFullscreen()
                  : stage.requestFullscreen();
                void action.catch(() => undefined);
              }}
            />
          )}
        </div>
        {options && (
          <div className="options" onClick={() => setOptions(false)}>
            {document.pictureInPictureEnabled && (
              <button
                onClick={() => {
                  const action = document.pictureInPictureElement
                    ? document.exitPictureInPicture()
                    : video.requestPictureInPicture();
                  void action.catch(() => undefined);
                }}
              >
                Picture-in-picture
              </button>
            )}
            <button onClick={diagnostics}>Diagnostics</button>
            <button onClick={about}>About this player</button>
          </div>
        )}
      </div>
      <dialog ref={sharingHelp} aria-labelledby="sharing-title">
        <h2 id="sharing-title">Help share the stream</h2>
        <p>
          You can keep watching. Your browser found no address for direct
          connections to other viewers.
        </p>
        <p>
          Please help other viewers if you can. The player shares video
          automatically when needed. This uses upload bandwidth and lets peers
          see your public IP address.
        </p>
        <h3>How to enable sharing</h3>
        <SharingAdvice userAgent={navigator.userAgent} />
        <p>
          These changes can affect other sites. Restart the browser after a
          change and reopen the stream.
        </p>
        <form method="dialog">
          <button>Close</button>
        </form>
      </dialog>
    </div>
  );
}
