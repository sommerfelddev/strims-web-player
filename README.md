# P2P Livestream Web Player

P2P Livestream Web Player is a static website for viewing private Strims livestreams. The browser runs a Strims node and receives video through PPSPP. The site host serves application files.

Paste a `strims1.` or `strims2.` invitation from a compatible broadcaster to start watching. See the [integration notes](docs/integration.md) for the binary format and the checks the viewer applies.

After you submit a valid code, the address bar shows a private link such as `https://player.example.com/#strims1.<invitation>`. Copy the address to share it privately. Opening the link or refreshing the page starts a fresh session.

**Anyone with the link can use the invitation.** The browser can retain it in history. Select **Disconnect** or **Cancel** to remove the invitation from the current URL. Refresh then opens the empty invitation screen.

The player tries to start with sound. If the browser allows only muted playback, select **Enable sound**. If it blocks all autoplay, select **Play**.

Tap the video to show or hide controls. On a desktop, move the pointer to show controls and click the video to pause or resume. The **direct peers** count shows how many peers have a channel to your browser for the current stream. Select **Live** to return to the live stream. Open **More options** for diagnostics, picture-in-picture on supported browsers, and software information. Select **×** to disconnect.

The player targets a six-second delay behind the live edge. It waits for six continuous seconds of playable media before starting or resuming after a stall. It keeps a 12-second back buffer when browser storage permits.

Version 1 uses no STUN server. Version 2 uses the bootstrap host for STUN on UDP port 3478. That server and peers can see your public IP address. Open invitations only from trusted sources. See [Check direct video transfer](docs/peers.md) for a two-device test and help with ICE failures.

## Install the player

Open the HTTPS site without an invitation. Use the install option in the browser menu if available. On iPhone, use Safari and select **Share → Add to Home Screen → Open as Web App**. See the [Apple instructions](https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iph42ab2f3a7/ios).

The app starts at the site root or its installation subdirectory. A fresh launch opens an empty invitation field. The player needs a network connection. It uses no service worker or offline cache.

## Support and feedback

Select **Buy me a coffee with Monero** on the invitation screen or below the video. Scan the QR code, copy the address or open a compatible wallet. The footer is hidden in fullscreen. Donations are optional. The site does not process payments.

Self-hosters can change the name, short name and public donation address in [src/branding.json](src/branding.json) before building. The build generates the QR code locally from this address. Set `moneroAddress` to an empty string to remove the donation button and QR code.

Keep invitations and private links out of public issues. Follow [SECURITY.md](SECURITY.md) for private reports.

## Build and test

Use the pinned Nix shell on x86-64 Linux. In aibox, approve the project `.envrc` to activate it. You can also use `nix develop`.

```sh
nix develop
just setup
just check
just test
just release
```

GitHub Actions runs these steps in the smaller CI shell with `nix develop .#ci --command just setup check test release`. It also checks the release archive and checksum. Browser and live playback tests run locally. Use the default development shell for these checks.

```sh
just test-browser
just test-hosting
just test-integration
```

`just preview` serves the build on development loopback. `just test-upstream` runs the original Strims watch-page test. Read its output to check for a skip. The standalone integration test starts temporary native nodes and FFmpeg. It uses a separate HTTPS origin for the website.
Use `just test-redistribution` to check two independent viewers. Use `just measure` to record asset sizes.

## Deploy

Extract `release/strims-player.tar.gz` into an HTTPS document root or a subdirectory such as `/player/`. Keep the trailing slash on the page URL. Serve WASM as `application/wasm`, the manifest as `application/manifest+json` and JavaScript as `application/javascript` or `text/javascript`. The app uses relative paths. It needs no server routes.

| Host | Configuration |
| --- | --- |
| Cloudflare Pages | Connect the GitHub repository and disable automatic Pages builds for production and previews. GitHub Actions uploads the tested files with Wrangler. |
| Cloudflare Workers Static Assets | Use `deploy/wrangler.jsonc` with Wrangler. |
| GitHub Pages | Upload `dist/` as a Pages artifact. The HTML has a CSP and referrer policy. The host controls HTTP response headers. |
| Vercel | Deploy the static `dist/` directory with its included `vercel.json`. |
| Self-hosted HTTPS | See `deploy/Caddyfile` and `deploy/nginx.conf`. |

Use HTTPS for the page and WSS for bootstrap. Keep the HTML cache short. Cache files with hashed names for up to one year. To roll back, restore a previous complete archive. Keep the source archive with the site. Cloudflare allows up to 25 MiB per asset. [Pages limits](https://developers.cloudflare.com/pages/platform/limits/) and [Workers limits](https://developers.cloudflare.com/workers/platform/limits/).

Uploads from GitHub Actions are off by default. After activation, a successful push to `main` deploys the same archive to preview and production. Actions checks the files and HTTPS headers at both URLs. Version tags such as `v1.2.3` publish the archive and checksum as a GitHub Release.

Run `just test-hosting` after `just release` to check the archive on three local HTTPS servers. Use `just verify-deployment https://player.example.com/` to compare a live host with the release in `dist/`. Use the site URL without an invitation.

## Update Strims

Run `just update-upstream REV`. Check the patches, Rust and bindgen versions, and the locked package versions. Re-run the complete checks. Stage the new submodule pointer after the checks pass.

This project uses the AGPL-3.0-only license. See [LICENSE](LICENSE). Each static artifact includes the corresponding source, upstream revision and upstream license notices.
