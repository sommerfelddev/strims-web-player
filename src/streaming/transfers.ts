import {
  LinkKind,
  type NodeMetrics,
} from "../../.build/strims/src/apis/strims/metrics/v1/metrics.pb";

// The WebRTC transport also carries control messages. Only PPSPP DATA
// counters for this swarm measure video exchanged with the linked peer.
export function mediaTransfers(node: NodeMetrics, swarm: bigint) {
  const links = node.links.filter((link) => link.hostId.length);
  return node.runner.peers.flatMap((peer) => {
    const channel = peer.channels.find((c) => c.swarm === swarm);
    if (!channel?.stats) return [];
    const matches = links.filter(
      (link) =>
        link.hostId.length === peer.hostId.length &&
        link.hostId.every((byte, i) => byte === peer.hostId[i]),
    );
    if (
      !matches.length ||
      !matches.every((link) => link.kind === LinkKind.LINK_KIND_WEBRTC)
    )
      return [];
    const { inbound, outbound } = channel.stats;
    return [
      {
        channel: channel.channel,
        remote: channel.peerChannel,
        received: inbound?.chunk,
        sent: outbound?.chunk,
        receivedBytes: inbound?.dataBytes,
        sentBytes: outbound?.dataBytes,
        newBytes: inbound?.newBytes,
      },
    ];
  });
}
