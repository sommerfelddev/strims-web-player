import base32Encode from "base32-encode";
import type { ParsedInvitation } from "../invitations/adapter";
import { FrontendClient } from "../../.build/strims/src/apis/client";
import {
  Listing_ContentCase,
  ListingContentType,
} from "../../.build/strims/src/apis/strims/network/v1/directory/directory.pb";
import {
  chooseSinkMode,
  UnitsPlayer,
} from "../../.build/strims/src/lib/media/units";
import { startWasmNode } from "../../.build/strims/src/web/wasm";
import { IceDiagnostics, type IceSnapshot } from "./ice";
import { MediaDiagnostics } from "./media";
import { mediaTransfers } from "./transfers";
import { standing, aliasFor } from "../../.build/strims/src/watch/membership";
import {
  streamFormat,
  StreamFormat,
} from "../../.build/strims/src/lib/media/mime";

export { IceDiagnostics };
export class AccessError extends Error {}

export type StatsReader = (details?: boolean) => Promise<PlaybackStats>;
export interface PlaybackStats {
  ice?: IceSnapshot[];
  stun: boolean;
  transfers?: ReturnType<typeof mediaTransfers>;
  peers: number;
  missingCandidates: boolean;
  directSwarmPeers?: bigint;
  media?: ReturnType<MediaDiagnostics["read"]>;
  playbackError?: boolean;
  receivedChunks?: bigint;
  uploadedBytes?: bigint;
}

export function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, ms);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

export async function playStream(
  invitation: ParsedInvitation,
  video: HTMLVideoElement,
  signal: AbortSignal,
  status: (text: string) => void,
  ice: IceDiagnostics,
  stats: (read: StatsReader) => void,
  ready: () => void,
) {
  if (chooseSinkMode() === null)
    throw new AccessError("This browser cannot play this stream format.");
  const node = startWasmNode(
    {
      iceServers: [],
      stun: invitation.stun,
      endpoints: invitation.endpoints,
      allowInsecureWs: false,
      logLevel: 2,
    },
    { onPeer: ice.track },
  );
  const client = new FrontendClient(node.bus as never, node.bus as never);
  const options = { timeout: 10000 };
  let player: UnitsPlayer | undefined;
  const mediaStats = new MediaDiagnostics();
  let disposePlayback = () => {};
  const cleanup = () => {
    disposePlayback();
    player?.destroy();
    node.close();
  };
  signal.addEventListener("abort", cleanup, { once: true });
  const disconnected = new Promise<never>((_, reject) => {
    node.bus.once("close", () => reject(new Error("Connection closed.")));
  });
  stats(async (details = false) => {
    const fields = ["node.runner.swarms.id", "node.runner.swarms.channels"];
    if (details)
      fields.push(
        "node.runner.totals",
        "node.runner.swarms.swarm",
        "node.links.host_id",
        "node.links.kind",
        "node.runner.peers.host_id",
        "node.runner.peers.channels.swarm",
        "node.runner.peers.channels.channel",
        "node.runner.peers.channels.peer_channel",
        "node.runner.peers.channels.stats.inbound",
        "node.runner.peers.channels.stats.outbound",
      );
    const metrics = signal.aborted
      ? undefined
      : await client.metrics
          .readMetrics({ fields }, options)
          .then(({ metrics }) => metrics)
          .catch(() => undefined);
    const runner = metrics?.node?.runner;
    const swarm = runner?.swarms.find(
      ({ id }) =>
        `urn:ppspp:${base32Encode(id, "RFC4648", { padding: false })}` ===
        invitation.swarmId,
    );
    return {
      peers: ice.connected,
      missingCandidates: ice.missingCandidates,
      stun: !!invitation.stun,
      ice: details ? await ice.read() : undefined,
      transfers:
        details && swarm
          ? mediaTransfers(metrics.node, swarm.swarm)
          : undefined,
      directSwarmPeers: swarm?.channels,
      media:
        details && player
          ? mediaStats.read(player.stats(), performance.now())
          : undefined,
      playbackError: !!video.error,
      receivedChunks: runner?.totals?.inbound?.chunk,
      uploadedBytes: runner?.totals?.outbound?.dataBytes,
    };
  });
  const run = async () => {
    status("Connecting to network");
    const name = aliasFor("viewer");
    await client.auth.signUp(
      { name, password: crypto.randomUUID(), persistLogin: false },
      options,
    );
    signal.throwIfAborted();
    try {
      await client.network.createNetworkFromInvitation(
        {
          alias: name,
          invitation: { invitationBytes: invitation.bytes.slice() },
        },
        options,
      );
    } catch {
      if (!signal.aborted)
        throw new AccessError("Strims could not accept this invitation.");
    }
    signal.throwIfAborted();
    status("Finding peers");
    let ticks = 0;
    for (; ticks < 20; ticks++) {
      const member = standing(
        (await client.network.list({}, options)).networks,
        invitation.networkKey,
      );
      if (member.state === "refused")
        throw new AccessError("The network refused access.");
      if (member.state === "certified") break;
      if (ticks === 4) status("Waiting for broadcaster");
      await delay(1000, signal);
    }
    if (ticks === 20) throw new Error("Membership timed out.");
    status("Waiting for broadcaster");
    const deadline = Date.now() + 20000;
    let media: { swarmUri: string; mimeType: string } | undefined;
    while (!media && Date.now() < deadline) {
      const response = await client.directory
        .getListings(
          {
            networkKeys: [invitation.networkKey],
            contentTypes: [ListingContentType.LISTING_CONTENT_TYPE_MEDIA],
          },
          options,
        )
        .catch(() => undefined);
      for (const network of response?.listings ?? []) {
        for (const item of network.listings) {
          const content = item.listing?.content;
          if (content?.case !== Listing_ContentCase.MEDIA) continue;
          const uri = content.media.swarmUri;
          if (!uri.startsWith("magnet:?") || uri.length > 1024) continue;
          const params = new URLSearchParams(uri.slice(8));
          if (
            params.getAll("xt").length !== 1 ||
            params.get("xt") !== invitation.swarmId
          )
            continue;
          const method = params.get("x.im");
          if (
            params.getAll("x.im").length > 1 ||
            (method !== null && !["0", "2", "3"].includes(method))
          )
            throw new AccessError(
              "This stream does not use a supported integrity check.",
            );
          media = content.media;
          break;
        }
      }
      if (!media) await delay(1000, signal);
    }
    if (!media) throw new Error("Stream unavailable.");
    if (streamFormat(media.mimeType) !== StreamFormat.Units)
      throw new AccessError("This stream format is unsupported.");
    signal.throwIfAborted();
    status("Buffering");
    await new Promise<never>((_, reject) => {
      let started = false;
      const start = () => {
        if (started) return;
        started = true;
        ready();
      };
      let timer: ReturnType<typeof setTimeout>;
      const check = () => {
        if (video.readyState >= 2 && video.videoWidth) start();
        if (started && Date.now() > lastFrame + 20000 && !video.paused)
          reject(new Error("Playback stalled."));
      };
      let lastFrame = Date.now();
      let position = -1;
      const monitor = setInterval(() => {
        if (position !== video.currentTime) {
          position = video.currentTime;
          lastFrame = Date.now();
        }
        check();
      }, 1000);
      const dispose = () => {
        clearInterval(monitor);
        clearTimeout(timer);
        video.removeEventListener("loadeddata", loaded);
      };
      disposePlayback = dispose;
      signal.addEventListener(
        "abort",
        () => {
          dispose();
          reject(signal.reason);
        },
        { once: true },
      );
      const loaded = () => {
        clearTimeout(timer);
        start();
      };
      video.addEventListener("loadeddata", loaded, { once: true, signal });
      timer = setTimeout(() => {
        dispose();
        reject(new Error("No video received."));
      }, 20000);
      player = new UnitsPlayer(video, {
        feed: (port, replaces) =>
          node.feeds.open(
            {
              ...media,
              networkKeys: [invitation.networkKey],
            },
            port,
            {
              replaces,
              closed: () => {
                dispose();
                reject(new Error("The stream ended."));
              },
            },
          ),
        play: async () => {
          try {
            await video.play();
          } catch (error) {
            if (
              signal.aborted ||
              error.name !== "NotAllowedError" ||
              video.muted
            )
              return;
            // Some browsers allow only muted playback before the first gesture.
            video.muted = true;
            try {
              await video.play();
            } catch {
              // The viewer can still start playback with sound using Play.
              if (!signal.aborted) video.muted = false;
            }
          }
        },
        error: () => {
          dispose();
          reject(new Error("Playback failed."));
        },
      });
    });
  };
  try {
    await Promise.race([run(), disconnected]);
  } finally {
    cleanup();
  }
}
