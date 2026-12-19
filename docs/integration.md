# Invitation and browser integration

The viewer accepts `strims1.` and `strims2.` followed by the same unpadded base64url payload. Version 1 uses no STUN server. Version 2 requires exactly one WSS bootstrap endpoint. The adapter derives `stun:<hostname>:3478` from its DNS name. It discards the WSS port and path for STUN. The prefix has no signature. Changing it does not rotate or revoke the credentials.

For version 2 the browser shows the derived address and asks for confirmation after local validation. The server and peers can see the public IP address. Cancelling removes the fragment and starts no workers or connections. Reload asks again. Automatic retries use the original decision within that session.

The decoded payload starts with the 32-byte PPSPP swarm key. A complete Strims `Invitation` protobuf follows the key. Its supported version is 0. The viewer encodes the swarm key as an unpadded base32 identifier and matches it against the directory of the joined network.

The binary envelope has no separate signature field. The viewer checks certificate expiry locally. The Rust admission RPC verifies the embedded Strims certificate chain and invitation key before it stores bootstrap clients. The temporary broadcaster test creates the binary envelope from its published swarm key and native invitation.

The viewer limits input size, bootstrap count and peer count. It requires WSS and DNS names and rejects credentials, queries, fragments and common local names. The dedicated worker checks the exact endpoint at each WebSocket dial. The viewer disables the generic HTTP fetch path for the node. The worker receives an empty ICE server list for both versions. The window rejects worker requests that specify ICE servers. It checks the derived STUN address against the single WSS host before it creates the peer connection. No other STUN or TURN servers are configured. A domain can resolve to a private IP address. Browser code cannot enforce a DNS address policy for a generic static build. Managed deployments can require an endpoint allowlist or use browser and network controls.

The session profile and invitation stay in browser memory. The app uses no account recovery, browser database, service worker, analytics or remote assets. The browser can retain information through its own logs, extensions, clipboard, or crash handling. The browser and network operator can see connection addresses. Peers can see the viewer’s public IP address.

An invitation link uses a URL fragment such as `https://player.example.com/player/#strims1.<invitation>`. The browser sends the page request without the fragment. Pasting a code does not change the URL. After submission, local validation and any required confirmation, the viewer replaces the current history entry with the private link. It keeps the site path and query. The history state contains only a marker for navigation.

Opening a link or refreshing the page starts a fresh session with the invitation in the fragment. Back and Forward navigation clear a restored invitation. Cancel, disconnect and fatal errors remove the fragment from the current entry. The browser may keep other copies in history, synced tabs or bookmarks. Anyone with the link can use the invitation until it expires or the broadcaster denies access.

The viewer requests playback with sound. If the browser denies that request, the viewer tries muted playback and shows **Enable sound**. If both attempts fail, the viewer shows **Play**.

The session shuts down its peers, workers, feed and media source on disconnect. The UI also clears on page departure. During development, check storage and worker counts with the browser test. The browser test checks browser-visible requests and peer creation. It does not record packets. Both versions disable the upstream default STUN service. WebRTC still uses ICE connectivity checks between endpoints. See [direct video transfer](peers.md) for optional STUN, local diagnostics and the two-device test.

## Compatibility

The player requires a secure context, WASM SIMD, dedicated workers, transferable WebRTC data channels and MediaSource or ManagedMediaSource. The publisher and browser must share a supported codec. The upstream player has a window MediaSource path when the worker path is unavailable. The application uses no SharedArrayBuffer directly. Check the browser tests before adding cross-origin isolation headers to a deployment.

| Platform | Verification |
| --- | --- |
| Chromium on Linux | Production browser test and temporary Strims integration |
| Firefox and LibreWolf on Linux | Local preview with temporary Strims streams and reloads |
| Safari, iOS, Android and TV | Device tests pending |

See the [verification report](verification.md) for measured results and pending checks.
