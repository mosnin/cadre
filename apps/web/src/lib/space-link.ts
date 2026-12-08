/**
 * A link into the app may name the space its record lives in (`?space=<id>`),
 * as the Admetos record links do. The app reads one space at a time, so a link
 * into another space selects it and reloads there; either way the parameter is
 * dropped from the address.
 */
export function spaceLink(
  location: { pathname: string; search: string; hash: string },
  currentSpaceId: string | null,
): { spaceId: string; path: string; switches: boolean } | null {
  const params = new URLSearchParams(location.search);
  const spaceId = params.get("space");
  if (!spaceId) return null;
  params.delete("space");
  const rest = params.toString();
  return {
    spaceId,
    path: `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`,
    switches: spaceId !== currentSpaceId,
  };
}
