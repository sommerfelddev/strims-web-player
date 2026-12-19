# Check direct video transfer

Open **Diagnostics** while connecting, or select **More options → Diagnostics** during playback. The panel updates every two seconds. A dash means a measurement is unavailable or needs another sample.

**Stream bitrate** measures the combined audio and video data entering the player, including the Strims record headers. It can fluctuate as data arrives in bursts. **Frame rate** measures displayed frames per second, excluding dropped frames. **Buffered ahead** stops at the first gap. **Media uploaded** counts outgoing media for this node, including any sent over the broadcaster connection.

Expand **Connection details** for ICE states and per-peer video counters. The panel keeps the last four closed connections for this viewing session. Disconnect clears the data.

If the browser finishes gathering with no local ICE candidates, the player opens **Help share the stream** once per viewing session. Playback continues. After you close the dialog, select the amber warning beside the peer count to reopen it. Automatic retries do not reset the warning. The player uses existing connection attempts for this check. It cannot identify a specific browser setting, VPN or proxy. A viewer with no other peers will not see a warning from the peer count alone.

The player uses the browser's user-agent string locally to select instructions. Firefox and LibreWolf can report ICE failure immediately after empty gathering. The warning also covers this case. Vanadium can identify itself as Chrome on Android, so Android Chromium users see both sets of instructions. Browser settings can affect all sites. Keep any proxy or privacy controls you need.

## Test with two physical devices

Use an authorized live stream. For a conclusive test, use a network with one WebSocket broadcaster and only two viewers. Check that the invitation permits both viewers to join at the same time.

1. Run `just release` once. Use the same extracted site on both devices. For two computers, you can serve a copy on each computer with `python3 -m http.server 8080 --bind 127.0.0.1 --directory dist`. Open `http://127.0.0.1:8080/` on each computer. For phones, use a trusted HTTPS host. A LAN address over HTTP does not give a secure context.
2. Connect both devices to the same LAN. Paste the same `strims2.` invitation into each player. Select **Start watching**. Open **Diagnostics → Connection details** on both devices.
3. Check for one active WebRTC connection on each device. Match the ten-character **Connection** labels. Check for a connected or completed ICE state and a selected candidate pair. Ignore ended connections. The label comes from both temporary DTLS fingerprints. It identifies a connection for this test and does not authenticate a viewer.
4. Find **WebRTC video** on both devices. The PPSPP channel numbers must reverse between the two panels. For example, `9 → 6` on A corresponds to `6 → 9` on B. The numbers are local to the session. They can repeat across different peers.
5. Record the counters below twice, 30 seconds apart. Keep both players in the foreground. Repeat for the reverse direction. Discard a sample if the connection or channel changes.
6. Disconnect both devices. Repeat on separate networks. For a comparison without STUN, repeat with an authorized version 1 invitation for the same stream. Record which pair ICE selects.

| Counter | Start | End |
| --- | --- | --- |
| A · Chunks sent | | |
| A · Video bytes sent | | |
| B · Chunks received | | |
| B · Video bytes received | | |
| B · New video bytes accepted | | |

**Pass for A to B** requires all five counters to increase for the matched channel. The last counter counts only verified payload that B did not already have. The samples can differ slightly because the panels update independently. A one-way transfer proves redistribution in that direction. Peer scheduling can change the direction or leave a channel idle.

The top totals include the broadcaster. Data channel bytes include signaling and control traffic. Neither counter alone proves video exchange. The player matches Strims links to PPSPP peers in memory by host ID and filters channels by the selected swarm. It omits peers with mixed link types. Browser ICE records and Strims channels have separate identifiers. If several WebRTC peers are active, repeat the controlled test before assigning a transfer to a specific pair.

Share only the browser versions, network arrangement, STUN on or off, candidate types, ICE states, numeric errors and counter changes. Omit invitations, URLs, IP addresses, SDP and screenshots of the address bar.

## Diagnose an ICE failure

| Observation | Interpretation and check |
| --- | --- |
| No connection entry | Check membership and peer discovery first. |
| Gathering complete, ICE new, local candidates none, zero local candidate events | The browser reported no local candidate. Check the browser's WebRTC policy, extensions, VPN and proxy settings. A remote candidate alone cannot form a pair. |
| Remote candidates show `no description` | The browser has not applied a remote offer or answer. `none` means it applied a description with no recognized candidates. |
| Only `host (mDNS)` at both ends | The browsers advertised local names. Check that both devices share a local link, multicast works and the access point permits direct client traffic. Guest Wi-Fi, separate VLANs and some VPNs can prevent this. |
| ICE stays at checking, then fails | No working pair was established. The browser does not report whether each mDNS name resolved. Check UDP reachability and compare the STUN run. |
| ICE error 701 | A gathering attempt could not reach the server. Check whether other attempts produced a usable candidate and whether ICE selected a pair. See [ICE candidate errors](https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/icecandidateerror_event). |
| STUN on, no `srflx` | Check the server name, port, firewall and any ICE error codes. Browser privacy settings or a mapping identical to a host candidate can also affect the list. |
| Selected pair, no new video bytes | ICE established a path. Check for a PPSPP channel, an active publisher and a longer sample. A peer can receive all needed data elsewhere. |

The browser handles mDNS resolution. The app does not fetch local names, disable address masking or request camera or microphone access. See [Multicast DNS](https://www.rfc-editor.org/rfc/rfc6762.html) and the [IETF WebRTC mDNS draft](https://datatracker.ietf.org/doc/html/draft-ietf-mmusic-mdns-ice-candidates).

**STUN on** means the player configured the server. It cannot confirm that the browser sent a request. In the local `just test-redistribution` test, Chromium with [`disable_non_proxied_udp`](https://developer.chrome.com/docs/extensions/reference/api/privacy#type-IPHandlingPolicy) sends no requests to the test STUN server. Video can still arrive through the broadcaster connection.

If your privacy requirements permit direct connections, compare the affected browser with a fresh standard browser profile on the same device and network. Keep the second viewer online. Check the local candidates first, then the selected pair and verified video counters. Direct connections can expose your public IP address to peers.

## Version 2 STUN

Version 2 uses only the WSS bootstrap hostname on UDP port 3478. For example, `wss://node.example.org:8443/path` gives `stun:node.example.org:3478`. Check with the broadcaster that a STUN service listens on this port. WSS connectivity alone does not establish that UDP works.

The browser sends binding requests during ICE gathering. The STUN service sees the source IP and port. STUN requests contain no invitation or video. A DNS name can resolve to a private address. Strims waits up to five seconds to gather candidates for each local description. The browser can select a host pair even with STUN on.

A server-reflexive candidate (`srflx`) describes an address observed by a server. A peer-reflexive candidate (`prflx`) can appear during connectivity checks. A restrictive NAT or firewall can still block direct UDP traffic. The player has no TURN relay, embedded credentials or automatic fallback. See [ICE, RFC 8445](https://www.rfc-editor.org/rfc/rfc8445.html) and [WebRTC statistics](https://www.w3.org/TR/webrtc-stats/).
