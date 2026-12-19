import base32Encode from "base32-encode";
import {
  Invitation,
  InvitationV0,
} from "../../.build/strims/src/apis/strims/network/v1/network.pb";
import { BootstrapClient_ClientOptionsCase } from "../../.build/strims/src/apis/strims/network/v1/bootstrap/bootstrap.pb";
import { certificateChain } from "../../.build/strims/src/lib/certificate";
import {
  INVITATION_PREFIX,
  STUN_PREFIX,
  MAX_INVITATION_LENGTH,
} from "./format";

export interface ParsedInvitation {
  bytes: Uint8Array;
  networkKey: Uint8Array;
  swarmId: string;
  endpoints: string[];
  stun?: string;
  expires: bigint;
}

export interface InvitationAdapter {
  parse(input: string): ParsedInvitation;
  validate(invitation: ParsedInvitation): Promise<void>;
}

const invalid = () => new Error("This invitation is invalid.");
const decode = (value: string): Uint8Array<ArrayBuffer> => {
  if (!/^[\w-]+$/.test(value)) throw invalid();
  return Uint8Array.from(
    atob(value.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
};

export function endpoint(value: string) {
  const url = new URL(value);
  const host = url.hostname.replace(/\.$/, "");
  // Require a public DNS name. Test DNS maps a reserved name to the local fixture.
  if (
    value.length > 512 ||
    url.protocol !== "wss:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.origin === globalThis.location?.origin?.replace(/^https:/, "wss:") ||
    host.length > 253 ||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ||
    /\.(?:localhost|local|internal|lan|home|invalid|test|onion|arpa)$/.test(
      host,
    )
  )
    throw invalid();
  if (url.href !== value) throw invalid();
  return url.href;
}

const swarmKeyBytes = 32;

export const adapter: InvitationAdapter = {
  parse(input) {
    if (input.length > MAX_INVITATION_LENGTH)
      throw new Error("This invitation is too large.");
    const code = input.trim();
    const useStun = code.startsWith(STUN_PREFIX);
    if (!useStun && !code.startsWith(INVITATION_PREFIX))
      throw new Error("This invitation format is unsupported.");
    try {
      const decoded = decode(
        code.slice((useStun ? STUN_PREFIX : INVITATION_PREFIX).length),
      );
      if (
        decoded.length <= swarmKeyBytes ||
        decoded.length > swarmKeyBytes + 65536
      )
        throw invalid();
      const swarmKey = decoded.subarray(0, swarmKeyBytes);
      const bytes = decoded.subarray(swarmKeyBytes);
      const wrapper = Invitation.decode(bytes);
      if (wrapper.version !== 0) throw new Error("version");
      const payload = InvitationV0.decode(wrapper.data);
      if (
        !payload.certificate ||
        payload.key?.private.length !== 64 ||
        !payload.bootstrapClients.length ||
        payload.bootstrapClients.length > 4
      )
        throw invalid();
      const chain = certificateChain(payload.certificate);
      if (
        chain.length < 2 ||
        chain.length > 4 ||
        chain.some((c) => c.key.length !== 32)
      )
        throw invalid();
      const endpoints = payload.bootstrapClients.map(
        ({ clientOptions: options }) => {
          if (
            options.case !==
              BootstrapClient_ClientOptionsCase.WEBSOCKET_OPTIONS ||
            options.websocketOptions.insecureSkipVerifyTls
          )
            throw invalid();
          return endpoint(options.websocketOptions.url);
        },
      );
      if (useStun && endpoints.length !== 1) throw invalid();
      return {
        bytes,
        swarmId: `urn:ppspp:${base32Encode(swarmKey, "RFC4648", { padding: false })}`,
        expires: chain.reduce(
          (earliest, cert) =>
            cert.notAfter < earliest ? cert.notAfter : earliest,
          chain[0].notAfter,
        ),
        networkKey: chain[0].key,
        endpoints,
        stun: useStun
          ? `stun:${new URL(endpoints[0]).hostname}:3478`
          : undefined,
      };
    } catch (error) {
      if (error instanceof Error && error.message === "version")
        throw new Error("This Strims version is unsupported.");
      throw invalid();
    }
  },
  async validate(invitation) {
    if (invitation.expires <= BigInt(Math.floor(Date.now() / 1000)))
      throw new Error("This invitation expired.");
    // The Rust admission RPC verifies the certificate chain and key before dialing.
  },
};
