import assert from "node:assert/strict";
import { test } from "node:test";
import {
  IceDiagnostics,
  candidateTypes,
  noLocalCandidates,
  selectedPair,
} from "../src/streaming/ice";

import {
  NodeMetrics,
  LinkKind,
} from "../.build/strims/src/apis/strims/metrics/v1/metrics.pb";
import { mediaTransfers } from "../src/streaming/transfers";

const sdp = [
  "a=candidate:1 1 udp 100 opaque.local 3333 typ host",
  "a=candidate:2 1 udp 100 203.0.113.1 3333 typ srflx raddr 10.1.1.1 rport 1234",
  "a=candidate:3 1 udp 100 secret 3333 typ malicious",
].join("\r\n");

test("diagnostics show candidate types without addresses or unknown tokens", () => {
  assert.equal(candidateTypes(sdp), "host (mDNS), srflx");
  assert.equal(candidateTypes(""), "none");
});

test("warn only after empty local gathering and clear the warning on recovery", () => {
  const ice = new IceDiagnostics();
  assert.equal(ice.missingCandidates, false);
  const pc = {
    iceGatheringState: "gathering",
    iceConnectionState: "new",
    connectionState: "new",
    localDescription: { sdp: "v=0" },
  };
  ice.track(pc as RTCPeerConnection, true);
  assert.equal(ice.missingCandidates, false);
  pc.iceGatheringState = "complete";
  assert.equal(ice.missingCandidates, true);
  ice.track(pc as RTCPeerConnection, false);
  assert.equal(ice.missingCandidates, true);
  const healthy = { ...pc, localDescription: { sdp } } as RTCPeerConnection;
  ice.track(healthy, true);
  assert.equal(ice.missingCandidates, false);
  ice.track(healthy, false);
  assert.equal(ice.missingCandidates, false);
});

test("recognize empty gathering in Firefox before and after the connection fails", () => {
  for (const state of ["checking", "failed"]) {
    const ice = new IceDiagnostics();
    const pc = {
      iceGatheringState: "complete",
      iceConnectionState: state,
      connectionState: state === "checking" ? "connecting" : "failed",
      localDescription: { sdp: "v=0" },
      remoteDescription: { sdp },
    } as RTCPeerConnection;
    ice.track(pc, true);
    assert.equal(ice.missingCandidates, true);
    ice.track(pc, false);
    assert.equal(ice.missingCandidates, true);
  }
});

test("identify empty gathering separately from missing descriptions and early close", async () => {
  const ice = new IceDiagnostics();
  const pc = {
    iceGatheringState: "complete",
    iceConnectionState: "new",
    connectionState: "new",
    localDescription: { sdp: "v=0" },
    remoteDescription: { sdp },
  } as RTCPeerConnection;
  assert.equal(noLocalCandidates([]), false);
  ice.track(pc, true);
  pc.onicecandidate.call(pc, { candidate: null } as RTCPeerConnectionIceEvent);
  ice.track(pc, false);
  const [ended] = await ice.read();
  assert.equal(pc.onicecandidate, null);
  assert.equal(ended.remote, "host (mDNS), srflx");
  assert.equal(noLocalCandidates([ended]), true);
  assert.equal(
    noLocalCandidates([{ ...ended, gathering: "gathering" }]),
    false,
  );
  assert.equal(noLocalCandidates([{ ...ended, local: "host" }, ended]), false);

  const pending = { ...pc, localDescription: null, remoteDescription: null };
  ice.track(pending as RTCPeerConnection, true);
  const attempts = await ice.read();
  assert.equal(attempts[0].remote, "no description");
  assert.equal(noLocalCandidates(attempts), false);
});

test("do not diagnose empty gathering if a browser reported a candidate outside SDP", async () => {
  const ice = new IceDiagnostics();
  const pc = {
    iceGatheringState: "complete",
    iceConnectionState: "new",
    connectionState: "new",
    localDescription: { sdp: "v=0" },
  } as RTCPeerConnection;
  ice.track(pc, true);
  pc.onicecandidate.call(pc, {
    candidate: { candidate: "candidate:1 1 udp 100 secret.local 123 typ host" },
  } as RTCPeerConnectionIceEvent);
  ice.track(pc, false);
  const snapshots = await ice.read();
  assert.equal(snapshots[0].candidateEvents, 1);
  assert.equal(noLocalCandidates(snapshots), false);
  assert.doesNotMatch(JSON.stringify(snapshots), /secret/);
});

test("only report a selected pair and never infer it from traffic", () => {
  const report = new Map([
    [
      "p",
      {
        type: "candidate-pair",
        state: "succeeded",
        localCandidateId: "l",
        remoteCandidateId: "r",
        nominated: true,
      },
    ],
    ["l", { type: "local-candidate", candidateType: "srflx", protocol: "udp" }],
    ["r", { type: "remote-candidate", candidateType: "host", protocol: "udp" }],
  ] as [string, any][]) as RTCStatsReport;
  assert.equal(selectedPair(report), undefined);
  (report as Map<string, any>).set("transport", {
    type: "transport",
    selectedCandidatePairId: "p",
  });
  assert.equal(selectedPair(report), "srflx → host (UDP)");
});

test("retain a bounded local summary when a failed ICE connection disappears", async () => {
  const ice = new IceDiagnostics();
  for (let n = 0; n < 8; n++) {
    const pc = {
      iceGatheringState: "complete",
      iceConnectionState: "failed",
      connectionState: "failed",
      localDescription: { sdp },
      remoteDescription: { sdp },
    } as RTCPeerConnection;
    ice.track(pc, true);
    pc.onicecandidateerror.call(pc, {
      errorCode: 701,
      errorText: "secret",
    } as RTCPeerConnectionIceErrorEvent);
    ice.track(pc, false);
  }
  const snapshots = await ice.read();
  assert.equal(snapshots.length, 4);
  assert.equal(ice.missingCandidates, false);
  assert.equal(snapshots[0].ice, "failed");
  assert.deepEqual(snapshots[0].errors, [701]);
  assert.doesNotMatch(
    JSON.stringify(snapshots),
    /opaque|203\.0|secret|malicious/,
  );
});

test("exclude the broadcaster, unrelated swarms and peers with ambiguous transports", () => {
  const id = (n: number) => new Uint8Array([n]);
  const rtc = LinkKind.LINK_KIND_WEBRTC;
  const ws = LinkKind.LINK_KIND_WS;
  const node = new NodeMetrics({
    links: [
      { hostId: id(1), kind: ws },
      { hostId: id(2), kind: rtc },
      { hostId: id(3), kind: rtc },
      { hostId: id(3), kind: ws },
    ],
    runner: {
      peers: [1, 2, 3, 4].map((n) => ({
        hostId: id(n),
        channels: [7n, 8n].map((swarm) => ({
          swarm,
          channel: BigInt(n),
          peerChannel: 3n,
          stats: {
            inbound: { chunk: swarm, dataBytes: 700n, newBytes: 530n },
            outbound: { chunk: 1n, dataBytes: 100n },
          },
        })),
      })),
    },
  });
  assert.deepEqual(mediaTransfers(node, 7n), [
    {
      channel: 2n,
      remote: 3n,
      received: 7n,
      sent: 1n,
      receivedBytes: 700n,
      sentBytes: 100n,
      newBytes: 530n,
    },
  ]);
});
