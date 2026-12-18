# Deploy P2P Livestream Web Player

The site serves static files. The browser connects to the private network directly. Do not put an invitation, stream address or deployment token in the release. Use the [sommerfelddev/strims-web-player repository](https://github.com/sommerfelddev/strims-web-player) and the production URL `https://p2p.sommerfeld.dev/`.

## Before public release

- Enable [private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately) and check the reporting link in SECURITY.md.
- Check the donation address against the receiving wallet. Test **Copy address** and **Open wallet** without sending a payment.
- Install from the clean HTTPS preview on desktop and mobile. Close the app and open it again. Check that the invitation field is empty.
- Test playback and reconnection on separate networks with temporary invitations. Test screen locking, network changes and disconnect. Review the [remaining checks](verification.md) before announcing platform support.

## Connect Cloudflare Pages to GitHub

Use a [Git-connected Pages project](https://developers.cloudflare.com/pages/get-started/git-integration/) with automatic Pages builds disabled. GitHub Actions builds and tests the release. Wrangler uploads the same files to preview and production. Keep `DEPLOY_ENABLED` unset during setup. This variable controls only GitHub Actions.

1. Make sure `main` exists on GitHub. With owner authorization, open **Workers & Pages → Create application → Continue to Pages → Import an existing Git repository**. Select GitHub and grant the Cloudflare app access to `sommerfelddev/strims-web-player` only. Select the repository and **Begin setup**.
2. Set the project name to `strims-player` or another available name. Select `main` as the production branch, no framework preset, the repository root and `dist` as the output directory. Set the Pages build command to `exit 1`. Leave the custom domain disconnected.
3. Save the project. If setup starts a native build, expect it to fail. The [nonzero exit code](https://developers.cloudflare.com/pages/configuration/build-configuration/) prevents Pages from publishing unverified files during setup. Keep the command in place as a precaution. Wrangler uploads bypass the native build command.
4. Open **Settings → Build → Branch control**. Clear **Enable automatic production branch deployments**. Set **Preview branch** to **None**. Save [both branch settings](https://developers.cloudflare.com/pages/configuration/branch-build-controls/). Use the Actions verification job for required checks on GitHub. Cloudflare skips its Git checks when builds are disabled.
5. Disable Web Analytics, automatic script injection, Rocket Loader and any HTML rewriting for this site. Remove cache overrides that conflict with the site's headers. The verification job checks the bytes users receive.

Before each upload, the script reads the [Pages project settings](https://developers.cloudflare.com/api/pages/methods/get/). It checks the production branch, GitHub owner, repository name and repository ID when supplied. It requires either the global switch for automatic deployments to be off or both branch settings to be off. A failed check stops the Wrangler upload. It cannot stop a separate native build already triggered by a push.

Existing [Direct Upload projects](https://developers.cloudflare.com/pages/get-started/direct-upload/) with production branch `main` still work. To add a Git connection to one, create a separate Git-connected project and verify it before moving any domain.

## Set up GitHub Actions

1. Enable Actions on `sommerfelddev/strims-web-player`. Protect `main`, version tags and workflow changes. Create the [GitHub environment](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments) `cloudflare-pages` and restrict it to the branch `main`. Use a repository plan that supports environment secrets and branch restrictions. Leave required reviewers off for automatic deployments after activation.
2. Set the following values in **Settings → Secrets and variables → Actions** and **Settings → Environments → cloudflare-pages**. Use an account-scoped [Pages Edit token](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) with no DNS or zone permissions. Keep it out of repository files, local builds and test logs.

| Name | Location | Value |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Environment secret | Account ID from Cloudflare |
| `CLOUDFLARE_API_TOKEN` | Environment secret | Restricted Pages token |
| `CLOUDFLARE_PROJECT_NAME` | Repository variable | Exact Pages project name |
| `PLAYER_PUBLIC_URL` | Repository variable | `https://p2p.sommerfeld.dev/` after the subdomain is active |
| `DEPLOY_ENABLED` | Repository variable | Unset or `false` disables uploads. `preview` uploads previews only. `true` enables production. |

## Verify and activate

- After authorization for a public preview, set `DEPLOY_ENABLED=preview`. Run **Build, verify and deploy** from `main` with an empty release tag. The same workflow runs after a push. Pull requests and other branches run checks without Pages credentials.
- The build runs the pinned Nix tools, tests real Strims playback and peer redistribution, and checks three local HTTPS hosts. It uploads the site archive and SHA-256 checksum. The Pages job verifies and extracts this artifact once. It uploads only static files. It checks the unique preview URL from Wrangler before it can upload to production. [Preview URLs are public by default](https://developers.cloudflare.com/pages/configuration/preview-deployments/). The automated checks need unauthenticated access.
- Inspect the preview URL in the job summary. Use a temporary invitation for any manual playback check. Never include a real invitation in CI, issue reports or the verification URL.
- After production authorization, set `PLAYER_PUBLIC_URL` to the project's assigned `https://<project>.pages.dev/` URL. Set `DEPLOY_ENABLED=true` and run the workflow on `main` to verify the first production upload before any DNS change.

## Connect the player subdomain

Keep the registration at Namecheap and keep the existing nameservers. Check which provider operates those nameservers. Record any DNS records or redirects for the subdomain. Leave the root domain, `www` and mail records unchanged.

1. Set `DEPLOY_ENABLED=preview` during the DNS change. Wait for any active production upload to finish. Obtain owner approval for the specific subdomain and any conflicting records.
2. First open **Workers & Pages → project → Custom domains** in Cloudflare. Add the full hostname `p2p.sommerfeld.dev`. [Cloudflare requires this association](https://developers.cloudflare.com/pages/configuration/custom-domains/) before DNS can route traffic to the project. Copy the assigned production hostname, such as `strims-player.pages.dev`. Do not use a preview address.
3. Create the CNAME at the provider that hosts DNS. Choose the applicable method below. Keep the existing nameservers and leave all unrelated records intact.
4. Wait for Cloudflare to report the domain as active and issue its HTTPS certificate. If issuance fails, check conflicting records and CAA restrictions. Verify `https://p2p.sommerfeld.dev/` against the deployed archive.
5. Set `PLAYER_PUBLIC_URL=https://p2p.sommerfeld.dev/` and restore `DEPLOY_ENABLED=true`. Each subsequent verified push to `main` deploys automatically. GitHub serializes Pages jobs. The workflow skips production if `main` advanced during verification. A failed production check reports an error after the upload and requires investigation or rollback.

### Namecheap hosts DNS

For [Namecheap BasicDNS, PremiumDNS or FreeDNS](https://www.namecheap.com/support/knowledgebase/article.aspx/9776/2237/how-to-create-a-subdomain-for-my-domain/), open **Domain List → Manage → Advanced DNS → Host Records → Add New Record**. Select `sommerfeld.dev` and add this record.

| Type | Host | Value | TTL |
| --- | --- | --- | --- |
| CNAME Record | `p2p` | Assigned production hostname, for example `strims-player.pages.dev` | Automatic |

Use only the subdomain label for **Host**. Replace the example **Value** with the assigned production hostname. Omit the scheme, path and invitation. A URL redirect will change the viewer address. Use a CNAME to keep the custom address.

### Another provider hosts DNS

If the nameservers belong to Cloudflare and the zone is in the Pages account, confirm the record that Pages offers to create. For Namecheap Web Hosting DNS, manage the CNAME in cPanel. For other nameservers, add the same CNAME in the authoritative provider's DNS panel. Only one provider needs the record.

## Verify a release

Use the project Nix shell with the locked test dependencies. `just setup` installs them. When only checking an archive, `nix develop .#deploy` and `(cd tests && corepack pnpm install --frozen-lockfile)` are sufficient.

Place the trusted files `strims-player.tar.gz` and `SHA256SUMS` in `release/`. The destination of the extraction command must be new.

```sh
python3 scripts/unpack.py release .build/site-v1.2.3
PLAYER_DIST="$PWD/.build/site-v1.2.3" just verify-deployment https://p2p.sommerfeld.dev/
```

With a matching local build, omit `PLAYER_DIST` to use `dist/`. Use the final HTTPS URL, including the trailing slash. The command checks certificates, exact application and source files, content types, cache and security headers, missing files, the initial browser session and a synthetic invalid invitation. It never submits a valid invitation. To check a new build locally, run `just release` and `just test-hosting`.

Keep the source archive and license available on the site. The [Pages file limit](https://developers.cloudflare.com/pages/platform/limits/) is 25 MiB per file. Upload the extracted files. The outer release archive can exceed that limit.

## Publish and roll back

A push of a tag in the form `v1.2.3` publishes a GitHub Release with the tested archive and checksum. A tag does not change the live site. Keep trusted release copies outside the build cache. Checksums detect damaged files. They do not authenticate the publisher.

1. For a live incident, set `DEPLOY_ENABLED=false`. Stop pending deployments and check the status of any upload in progress.
2. Use [Pages rollback](https://developers.cloudflare.com/pages/configuration/rollbacks/) to select an available previous production deployment. Check the player URL against the matching archive.
3. If that deployment is unavailable, choose **Run workflow** from `main` with the published release tag. Use `preview` first. After approval, set `true` and repeat with the same tag. Keep pushes to `main` paused during recovery. The job downloads the release and verifies its checksum and static contents. It does not rebuild the tag. Use releases from this workflow with the current static file layout.
4. Correct the problem on `main` before resuming automatic deployment. If the original DNS cutover must be reversed, obtain approval to detach the custom domain and restore the previous subdomain records or remove the new CNAME if the hostname was unused. A Pages version rollback does not change DNS.

## Caddy and Nginx fallback

Use either server on a separate HTTPS host. Keep release directories on one filesystem. Give the web server read access and keep the deployment account separate. For a host with GNU coreutils, extract a trusted archive and switch the symlink atomically.

```sh
python3 scripts/unpack.py release /srv/player/releases/v1.2.3
ln -s /srv/player/releases/v1.2.3 /srv/player/next
mv -Tf /srv/player/next /srv/player/current
```

- **Caddy** — Use `deploy/Caddyfile`. Set `PLAYER_DOMAIN=player.example.com` and `PLAYER_ROOT=/srv/player/current` in the service environment. Validate with `caddy validate --config deploy/Caddyfile`. Allow HTTPS certificate issuance and renewal. The production template uses automatic HTTPS.
- **Nginx** — Include `deploy/nginx.conf` in the HTTP block. Set the hostname, certificate and key paths. Use your installation's `mime.types` file. Configure certificate renewal and redirect HTTP to HTTPS on the host. Run `nginx -t` before reloading.

Verify the HTTPS URL against the same archive. To roll back, repeat the symlink switch with the previous release directory. Keep old releases until all checks pass. Switching the public domain to a fallback host requires separate DNS authorization.
