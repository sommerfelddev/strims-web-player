# Verification report

Tests used Strims revision `8329ad1ba2f40df9e7a5d1b78e4e2a73d4aa3ad9` on x86-64 Linux. The fixtures used temporary network credentials, local TLS and an FFmpeg H.264/AAC test pattern.

| Check | Result |
| --- | --- |
| Original upstream watch page | Firefox 154 passed the full test, including playback and reload. |
| Static page before submission | Chromium 159 passed at both paths. The page requested local assets and opened no workers or peer connections. |
| Installable app | Chromium resolved the manifest, app ID, start URL and icons at both paths. A temporary desktop profile installed the app on loopback. With standalone mode selected, it launched at the clean root with an empty invitation field. Physical device tests are pending. |
| Donation footer | Chromium checked the address, wallet link and clipboard behavior. A QR decoder read the same Monero URI from screenshots in portrait and landscape. Wallet handling and payments were not tested. |
| Malformed invitation | Chromium showed an error and retained no session resources. |
| Two independent Strims networks | The same build played at `/` and `/player/`. Both sessions advanced at least 60 seconds. |
| Player controls | Chromium started with sound when permitted. With user activation required, it started muted and a tap enabled sound. The test checked control positions, pause, resume and the options menu in touch emulation at 320 × 640 and 760 × 360. Desktop checks included volume, mute, fullscreen, return to live and diagnostics. |
| Disconnect and reload | Chromium, Firefox and LibreWolf resumed local playback after refresh with a version 1 link. Disconnect cleared the invitation. Twenty additional Chromium cycles passed checks for workers, peer connections, media buffers and site-managed storage. |
| Offline broadcaster | The viewer showed a waiting state. Cancel returned to a clean invitation screen. |
| Browser data channels | Two Chromium processes exchanged verified video bytes in both directions. The test matched WebRTC fingerprints and reciprocal PPSPP channels for each invitation version. |
| Cloud hosting | The local Pages emulator, Caddy and Nginx served the extracted archive over HTTPS. The checks compared files and tested headers, HTTP 404 responses and browser isolation. Live provider tests are pending. |

## Version 2 transfer checks

`just test-redistribution` runs the production assets against temporary Strims broadcasters. The test checks the exact STUN URL that the app passes to WebRTC, then maps the test hostname and port to a local UDP binding responder. Both browsers gathered server-reflexive candidates. ICE selected a direct UDP host pair. One sample measured 32 chunks sent and received in one direction. The receiver accepted 131,072 new bytes on that channel. Version 1 used no STUN server.

A separate live test used an authorized version 2 invitation and two independent Chromium processes on one computer. Each process reported three WebRTC peers. The automatic check required exactly one peer, so it did not return a pass. Manual comparison found one common connection label and one reciprocal pair of video channels. The sender and receiver counts matched at both sample boundaries.

| Direction | Chunks sent and received | Video bytes sent and received | New verified bytes at receiver |
| --- | ---: | ---: | ---: |
| A to B | 665 | 2,716,619 | 2,286,539 |
| B to A | 853 | 3,486,427 | 3,060,445 |

The live test used the bootstrap host directly. The browsers reported server-reflexive candidates and some ICE 701 errors during gathering. The selected paths used UDP host candidates. These results establish local peer redistribution. The [two-device test](peers.md) is still necessary to verify cross-network connectivity.

## Measurements

These values describe one local build. Compressed sizes use the Node.js gzip and Brotli defaults. Hosts can use different compression settings.

| Asset | Bytes | Gzip bytes | Brotli bytes |
| --- | ---: | ---: | ---: |
| Initial JavaScript | 239,612 | 75,678 | 64,584 |
| Strims node WASM | 6,610,881 | 1,995,476 | 1,427,038 |
| Player WASM | 141,997 | 56,173 | 48,542 |

The two single-viewer sessions reached the first decoded video data in 3.129 s and 3.223 s. Each received about 8.9 MB of PPSPP media during the test. The node reported 39,321,600 bytes of WASM linear memory during each session. The renderer released the node worker at disconnect. These values do not measure total browser memory.

## Pending checks

- Two physical devices on different networks, Safari, iOS, Android and TV need testing.
- Packet-level traffic, long-run memory, CPU, and time to interactive still need measurement.
- Revoked membership, invalid TLS, network changes, backgrounding and worker crash recovery need dedicated tests.
- The provider configurations need HTTPS tests on the actual providers.
