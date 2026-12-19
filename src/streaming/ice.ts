export function candidateTypes(sdp = "") {
  const types = new Set<string>();
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith("a=candidate:")) continue;
    const fields = line.split(/\s+/);
    const type = fields[7];
    if (fields[6] !== "typ" || !/^(host|srflx|prflx|relay)$/.test(type))
      continue;
    types.add(
      type === "host" && /\.local\.?$/i.test(fields[4]) ? "host (mDNS)" : type,
    );
  }
  return [...types].join(", ") || "none";
}

export function selectedPair(report: RTCStatsReport) {
  for (const entry of report.values()) {
    const pair =
      entry.type === "transport"
        ? report.get(entry.selectedCandidatePairId)
        : entry.type === "candidate-pair" && entry.selected
          ? entry
          : undefined;
    if (!pair) continue;
    const local = report.get(pair.localCandidateId);
    const remote = report.get(pair.remoteCandidateId);
    if (local?.candidateType && remote?.candidateType)
      return `${local.candidateType} → ${remote.candidateType}${local.protocol ? " (" + local.protocol.toUpperCase() + ")" : ""}`;
  }
}

// Both endpoints see the same DTLS certificates. Show only a short label
// for comparing live connections. Never expose the SDP or certificate IDs.
async function connectionLabel(pc: RTCPeerConnection) {
  const ids = [pc.localDescription, pc.remoteDescription].map((d) =>
    d?.sdp
      .match(/^a=fingerprint:sha-256 ([0-9a-f:]+)\r?$/im)?.[1]
      ?.toUpperCase(),
  );
  if (!ids.every(Boolean)) return;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ids.sort().join("|")),
  );
  return Array.from(new Uint8Array(digest, 0, 5), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

interface Gathering {
  errors: Set<number>;
  candidateEvents: number;
}

function summary(
  pc: RTCPeerConnection,
  { errors, candidateEvents }: Gathering,
) {
  const { localDescription, remoteDescription } = pc;
  return {
    errors: [...errors],
    candidateEvents,
    gathering: pc.iceGatheringState,
    ice: pc.iceConnectionState,
    state: pc.connectionState,
    local: localDescription
      ? candidateTypes(localDescription.sdp)
      : "no description",
    remote: remoteDescription
      ? candidateTypes(remoteDescription.sdp)
      : "no description",
  };
}

export interface IceSnapshot extends ReturnType<typeof summary> {
  label?: string;
  selected?: string;
  sent?: number;
  received?: number;
  ended?: boolean;
}

export function noLocalCandidates(attempts: IceSnapshot[]) {
  // Closed attempts are newest first. A new attempt supersedes old failures.
  const live = attempts.filter((pc) => !pc.ended);
  const recent = live.length ? live : attempts.slice(0, 1);
  return (
    recent.length > 0 &&
    recent.every(
      (pc) =>
        pc.gathering === "complete" &&
        // Firefox can enter checking or failed with no local candidates.
        (pc.ice === "new" || pc.ice === "checking" || pc.ice === "failed") &&
        pc.local === "none" &&
        pc.candidateEvents === 0,
    )
  );
}

async function snapshot(pc: RTCPeerConnection, gathering: Gathering) {
  const result: IceSnapshot = summary(pc, gathering);
  try {
    const report = await pc.getStats();
    result.selected = selectedPair(report);
    for (const entry of report.values()) {
      if (entry.type !== "data-channel" || entry.label !== "data") continue;
      result.sent = entry.bytesSent;
      result.received = entry.bytesReceived;
    }
    result.label = await connectionLabel(pc);
  } catch {
    // The peer can close during sampling. The last ICE state is still useful.
  }
  return result;
}

export class IceDiagnostics {
  private live = new Map<RTCPeerConnection, Gathering>();
  private ended: IceSnapshot[] = [];

  track = (pc: RTCPeerConnection, active: boolean) => {
    if (active) {
      const errors = new Set<number>();
      const gathering = { errors, candidateEvents: 0 };
      this.live.set(pc, gathering);
      // Check the browser events independently of the session description.
      pc.onicecandidate = ({ candidate }) => {
        if (candidate?.candidate) gathering.candidateEvents++;
      };
      // The URL and the browser's error text can contain addresses.
      pc.onicecandidateerror = (event) => {
        if (event.errorCode && errors.size < 4) errors.add(event.errorCode);
      };
      return;
    }
    const gathering = this.live.get(pc);
    if (gathering) {
      pc.onicecandidate = null;
      pc.onicecandidateerror = null;
      this.live.delete(pc);
      this.ended.unshift({ ...summary(pc, gathering), ended: true });
      this.ended.length = Math.min(this.ended.length, 4);
    }
  };

  get connected() {
    return [...this.live.keys()].filter(
      (pc) => pc.connectionState === "connected",
    ).length;
  }

  get missingCandidates() {
    // Reuse the same check without requesting detailed RTC stats.
    if (!this.live.size) return noLocalCandidates(this.ended);
    if (this.connected) return false;
    return noLocalCandidates(
      [...this.live].map(([pc, gathering]) => summary(pc, gathering)),
    );
  }

  async read() {
    const live = await Promise.all(
      [...this.live].map(([pc, gathering]) => snapshot(pc, gathering)),
    );
    return live.concat(this.ended);
  }
}
