/**
 * Where installed builds look for updates. Releases are served from Cadre's own download host
 * (an R2 bucket behind a Cadre domain), not from GitHub, so updates keep working whatever the
 * source repository's visibility is. GitHub is deliberately not a fallback: a private repository's
 * releases need a token, and no token ships inside the app.
 *
 * electron-builder bakes the release feed into `app-update.yml` at package time (CI passes the
 * real base URL; see `.github/workflows/release-desktop.yml`). `CADRE_UPDATE_BASE_URL` points one
 * install at a mirror of the same layout. Code-signature checks still apply to whatever it serves.
 */

/** The stable channel: electron-updater reads `latest.yml`, `latest-mac.yml`, `latest-linux.yml`. */
export const DESKTOP_UPDATE_CHANNEL = "latest";
/** Desktop releases live under this path of the download host. */
export const DESKTOP_FEED_PATH = "desktop";
export const UPDATE_BASE_URL_ENV = "CADRE_UPDATE_BASE_URL";

export interface GenericUpdateFeed {
  provider: "generic";
  url: string;
  channel: string;
}

/**
 * The download host's base URL, or null when it is not a plain https origin and path. Credentials,
 * a query, or a fragment would either leak or change which file is fetched, so they are refused.
 */
export function normalizeDownloadBase(input: string | null | undefined): string | null {
  const trimmed = input?.trim() ?? "";
  if (trimmed === "") return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname === "") return null;
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    return null;
  }
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.origin}${path}`;
}

/** `https://downloads.example/desktop` for a base of `https://downloads.example/`. */
export function desktopFeedUrl(base: string | null | undefined): string | null {
  const normalized = normalizeDownloadBase(base);
  return normalized === null ? null : `${normalized}/${DESKTOP_FEED_PATH}`;
}

/**
 * The feed to set at runtime, or null to keep the one baked into `app-update.yml`. An override that
 * is not a usable https base falls back to the baked feed rather than disabling updates.
 */
export function resolveUpdateFeed(env: NodeJS.ProcessEnv): GenericUpdateFeed | null {
  const url = desktopFeedUrl(env[UPDATE_BASE_URL_ENV]);
  if (url === null) return null;
  return { provider: "generic", url, channel: DESKTOP_UPDATE_CHANNEL };
}
