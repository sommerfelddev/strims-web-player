import { test } from "node:test";
import assert from "node:assert/strict";
import {
  Invitation,
  InvitationV0,
} from "../.build/strims/src/apis/strims/network/v1/network.pb";
import { CertificateBody } from "../.build/strims/src/apis/strims/type/certificate.pb";
import { adapter, endpoint } from "../src/invitations/adapter";

test("reject malformed and oversized invitations", () => {
  for (const value of [
    "",
    "strims2.test",
    "strims-test1.x",
    "strims1.",
    "strims1." + Buffer.alloc(32).toString("base64url"),
    "strims1." +
      Buffer.concat([Buffer.alloc(32), Buffer.from([18, 8, 10])]).toString(
        "base64url",
      ),
    "strims1.QUJD.extra",
    "x".repeat(100001),
  ])
    assert.throws(() => adapter.parse(value), /invalid|unsupported|too large/);
});

test("only accept canonical secure bootstrap URLs on public DNS names", () => {
  for (const value of [
    "ws://example.org/",
    "wss://127.0.0.1/",
    "wss://[::1]/",
    "wss://0x7f000001/",
    "wss://router.local/",
    "wss://a.internal/",
    "wss://user@example.org/",
    "wss://example.org/?token=a",
    "wss://example.org/#path",
    "wss://Example.org/",
  ])
    assert.throws(() => endpoint(value));
  assert.equal(
    endpoint("wss://node.example.org:8443/path"),
    "wss://node.example.org:8443/path",
  );
});

test("parse a binary invitation and use the earliest certificate expiry", async () => {
  const networkKey = new Uint8Array(32).fill(2);
  const bytes = Invitation.encode(
    new Invitation({
      data: InvitationV0.encode(
        new InvitationV0({
          key: { private: new Uint8Array(64) },
          certificate: {
            body: CertificateBody.encode(
              new CertificateBody({
                key: new Uint8Array(32).fill(3),
                notAfter: 2n,
              }),
            ).finish(),
            parent: {
              body: CertificateBody.encode(
                new CertificateBody({ key: networkKey, notAfter: 1n }),
              ).finish(),
            },
          },
          bootstrapClients: [
            {
              clientOptions: {
                websocketOptions: { url: "wss://node.example.org/" },
              },
            },
          ],
        }),
      ).finish(),
    }),
  ).finish();
  const encoded = Buffer.concat([Buffer.alloc(32, 255), bytes]).toString(
    "base64url",
  );
  const invitation = adapter.parse(" strims1." + encoded + "\n");
  assert.deepEqual(invitation.bytes, bytes);
  assert.deepEqual(invitation.networkKey, networkKey);
  assert.equal(invitation.swarmId, "urn:ppspp:" + "7".repeat(51) + "Q");
  assert.deepEqual(invitation.endpoints, ["wss://node.example.org/"]);
  assert.equal(invitation.expires, 1n);
  await assert.rejects(adapter.validate(invitation), /expired/);
});

test("reject an unsupported protobuf version in a binary invitation", () => {
  const bytes = Buffer.concat([Buffer.alloc(32, 1), Buffer.from([8, 1])]);
  assert.throws(
    () => adapter.parse("strims1." + bytes.toString("base64url")),
    /Strims version is unsupported/,
  );
});
