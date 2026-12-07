import { secureHeaders } from "hono/secure-headers";

/**
 * Security headers on every API response. The API serves JSON, a few
 * redirects and the OAuth consent pages, never content meant to be framed or
 * sniffed. Cross-origin resource policy is left off: the web app and the
 * native clients load artifacts and avatars from the API's origin.
 */
export function apiSecurityHeaders() {
  return secureHeaders({
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: "same-origin",
    xFrameOptions: "DENY",
    referrerPolicy: "strict-origin-when-cross-origin",
    strictTransportSecurity: "max-age=31536000; includeSubDomains",
    xContentTypeOptions: "nosniff",
    permissionsPolicy: {
      camera: [],
      microphone: [],
      geolocation: [],
    },
  });
}
