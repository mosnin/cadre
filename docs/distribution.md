# Distribution

Cadre ships to people who cannot read the source repository. Nothing users download comes from
`github.com/mosnin/cadre` or `raw.githubusercontent.com`, so the repository can be private.

| What | Served from | Published by |
| --- | --- | --- |
| Desktop installers and update feeds (`latest.yml`, `latest-mac.yml`, `latest-linux.yml`) | `<download host>/desktop/` | `release-desktop.yml` on `v*` tags |
| Installer script and its `SHA256SUMS` | `<download host>/install/` | `publish-server-image.yml` on `main` |
| Compose files the installer fetches, with `SHA256SUMS` | `<download host>/install/<commit>/` | `publish-server-image.yml` on `main` |
| Release list the server updater reads | `<download host>/server/releases.txt` | `publish-server-image.yml` on `v*` tags |
| Server images `app`, `computer`, `updater` | `ghcr.io/mosnin/cadre/*` | `publish-server-image.yml` |

The download host is a Cloudflare R2 bucket behind a Cadre domain. This repository only ever names
the placeholder `https://downloads.cadre.example`; the real host and bucket live in CI secrets.

Installed desktop apps check the feed baked in at package time. Code signing is unchanged: macOS
only installs an update signed by the same Developer ID, and Windows checks the Authenticode
publisher (`verifyUpdateCodeSignature`). There is no GitHub fallback, because a private
repository's releases need a token and no token ships in the app. `CADRE_UPDATE_BASE_URL` points
one install at an HTTPS mirror of the same layout.

The server updater reads `server/releases.txt` when the updater image carries
`CADRE_DOWNLOADS_URL` (CI bakes it in), and otherwise falls back to `git ls-remote` on the source
repository, which keeps forks working.

## Owner checklist

Do these before making the repository private. Values are yours; none belong in the repository.

1. **Create the bucket.** In Cloudflare R2, create a bucket (for example `cadre-downloads`).
2. **Add the domain.** Connect a custom domain to the bucket (for example
   `downloads.<your domain>`) so it is served over HTTPS. Leave the `r2.dev` URL off.
3. **Create an R2 API token** with Object Read & Write on that bucket only.
4. **Add repository secrets** (Settings, Secrets and variables, Actions):
   - `CADRE_DOWNLOADS_URL`: `https://downloads.<your domain>`, no trailing slash
   - `R2_ACCOUNT_ID`: the Cloudflare account ID
   - `R2_BUCKET`: the bucket name
   - `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`: the token's S3 credentials
5. **Keep the images public.** A container package's visibility is set on the package, not
   inherited from the repository. For each of `cadre/app`, `cadre/computer` and `cadre/updater`:
   Your profile, Packages, the package, Package settings, Danger Zone, Change visibility, Public.
   They are public today; check they still are after the flip by pulling one signed out
   (`docker logout ghcr.io && docker pull ghcr.io/mosnin/cadre/app:edge`).
6. **Publish once.** Push to `main` (installer), then tag a release `vX.Y.Z` (desktop feed,
   release list, and an updater image that reads it). Check that
   `<download host>/install/install-images.sh`, `<download host>/desktop/latest-mac.yml` and
   `<download host>/server/releases.txt` load in a browser.
7. **Update running servers' updater** once: `docker compose pull updater && docker compose up -d
   updater`. The update never recreates the updater itself, and an older updater reads releases
   from the repository.
8. **Replace the placeholder host** in `README.md`, `SETUP_PROMPT.md` and `docs/self-host.md`
   with the real one.
9. **Then make the repository private**, and after the flip confirm that CI still starts its
   `ubuntu-24.04-arm` and macOS jobs, and that Actions minutes cover a private repository.
   Build provenance attestations need GitHub Enterprise Cloud for a private repository; without
   it those steps fail without blocking the release.
