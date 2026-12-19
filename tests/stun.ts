import { createSocket } from "node:dgram";
import { once } from "node:events";

// A loopback-only STUN binding responder. Return the observed UDP address.
// It exercises real browser gathering without a public server or a relay.
export async function localStun() {
  const socket = createSocket("udp4");
  let requests = 0;
  socket.on("message", (packet, peer) => {
    if (
      packet.length < 20 ||
      packet.readUInt16BE() !== 1 ||
      packet.readUInt32BE(4) !== 0x2112a442
    )
      return;
    requests++;
    const response = Buffer.alloc(32);
    response.writeUInt16BE(0x0101);
    response.writeUInt16BE(12, 2);
    packet.copy(response, 4, 4, 20);
    // XOR-MAPPED-ADDRESS for IPv4.
    response.writeUInt16BE(0x0020, 20);
    response.writeUInt16BE(8, 22);
    response.writeUInt16BE(1, 24);
    response.writeUInt16BE(peer.port ^ 0x2112, 26);
    peer.address.split(".").forEach((value, i) => {
      response[28 + i] = Number(value) ^ packet[4 + i];
    });
    socket.send(response, peer.port, peer.address);
  });
  socket.bind(0, "127.0.0.1");
  await once(socket, "listening");
  return {
    port: socket.address().port,
    requests: () => requests,
    close: () => socket.close(),
  };
}
