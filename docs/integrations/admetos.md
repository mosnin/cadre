# Sign in with Admetos

Optional hosted sign-in. Local email and password stay the default; nothing here is required to run Cadre.

Admetos is a standard OpenID Connect issuer. Cadre reads endpoints from the issuer's discovery document, signs in with the authorization code flow and PKCE, and takes identity from the issuer's userinfo endpoint. Accounts are keyed by a hash of issuer and subject, never by email, and only verified emails register. Pointing `ADMETOS_ISSUER` at another OIDC issuer keeps working.

## Enable

1. Register Cadre from its manifest at `https://<cadre-origin>/.well-known/admetos-app.json` (served only on HTTPS installs), or by hand as a confidential client with the exact redirect `https://<cadre-api-origin>/api/auth/oauth2/callback/admetos`, `client_secret_post`, and the scopes `openid profile email org:read offline_access`.
2. Set on the API:
   - `AUTH_PROVIDER=admetos`
   - `ADMETOS_CLIENT_ID` and `ADMETOS_CLIENT_SECRET`
   - `ADMETOS_ISSUER` (optional; defaults to `https://accounts.admetos.com`, must be an HTTPS origin)
3. Restart the API. The login page shows Continue with Admetos; password sign-up, reset and change are disabled. Native mobile sends people to the web app to sign in.

`AUTH_PROVIDER=admetos` and `AUTH_PROVIDER=convex-company-os` are exclusive. Company OS workspace connections are independent of either and keep working.

## Sign-out

Signing out of Cadre continues to the issuer's `end_session_endpoint`, when discovery has one, and returns to `/login`. Admetos ends Cadre sessions through back-channel logout at `https://<cadre-api-origin>/api/auth/admetos/backchannel-logout`: the sessions its `sid` opened, or every session of the user when it names only a subject. Both are declared in the manifest; apply migration `20261207120000_admetos_backchannel_logout` before the API.
