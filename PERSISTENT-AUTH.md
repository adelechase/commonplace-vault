# Commonplace: persistent sign-in deployment

This branch is an isolated deployment candidate. It uses the existing Google Drive vault and never migrates or duplicates notes. The existing GitHub Pages main branch is a separate, working fallback.

## Deployment

1. Use a Cloudflare account on Workers Free. In Workers & Pages, create a Worker from the GitHub repository and choose the **persistent-auth** branch. Set the Worker name to **commonplace** (matching wrangler.jsonc), root directory to repository root, build command to `npm run build`, deploy command to `npx wrangler deploy`. Disable preview builds. Wrangler 4.45+ can provision the D1 database binding automatically; if not, manually create `commonplace-sessions` and configure the DB binding. The Worker does not require a paid Workers plan for this personal deployment; stay within provider quotas.
2. Note the canonical HTTPS Workers URL, with no trailing slash. Use this exact URL for APP_ORIGIN below and for the redirect URL.
3. In Google Cloud, configure an OAuth 2.0 **Web application** client. Use an existing appropriate project in production for personal use, or a separate Personal mode project (only its creator can authorize). Enable Google Drive API. A new OAuth client is recommended so the legacy Pages version remains independent. Add **<Worker origin>/auth/callback** to authorized redirect URIs. Only the vault owner's account should be authorized; this application never requests more users. Google testing-mode refresh tokens normally expire in seven days, so complete an appropriate production or Personal mode setup. Existing files need the Drive scope; also request openid and email to authenticate the one allowed Google account.
4. In the Worker's **Settings → Variables and Secrets**, set these as runtime secrets or variables. Do not commit them, put them in build logs, or send client secrets by chat:
   - APP_ORIGIN: exact HTTPS Workers origin, no trailing slash
   - GOOGLE_CLIENT_ID: OAuth web client ID (can be a plain variable)
   - GOOGLE_CLIENT_SECRET: secret copied directly from Google Cloud
   - OWNER_EMAIL: Google account allowed to use Commonplace
   - VAULT_ID: ID of the existing private Drive vault
   - SESSION_KEY: 64 hexadecimal characters from 32 cryptographically random bytes (e.g. run `openssl rand -hex 32` privately and paste into the secret field). Keep the key securely backed up; changing it invalidates sessions.
5. Deploy with the configured secrets and confirm that the URL loads. Sign in, grant Drive access, test both devices, reload, close/reopen, and create/edit a disposable test note. Confirm the existing vault and folder order. Do not remove the old deployment until this is verified. A successful sign-in on the new URL is needed once per device.

## Security and behavior

- OAuth authorization-code exchange uses state, PKCE, an encrypted short-lived flow cookie, exact origin and HTTPS redirect URI. The server checks Google's verified email against OWNER_EMAIL.
- A random session cookie is HttpOnly, Secure, SameSite=Lax, scoped to the exact host; only its SHA-256 hash is stored in D1. Google access and refresh tokens are encrypted with AES-256-GCM, with a server-held key. Notes are fetched directly from Drive by the backend; neither notes nor tokens are stored in the browser's permanent app cache. The D1 database stores authentication sessions only.
- Requests renew the short-lived Google access token as necessary. Sessions roll for up to 400 days of inactivity (browser cookie maximums and clearing data may vary), and are not silently revived after sign-out. Google can still revoke authorization, expire refresh tokens, or require reauthentication. A network failure is not an intentional sign-out.
- All Drive operations are limited to the configured vault, with server-side parent verification, Markdown validation, existing optimistic save conflict handling, and no general-purpose proxy. Do not add a generic Drive API proxy.
- Sign-out deletes the current session; it does not revoke Google consent on other devices. For all-device revocation, remove the Google Account's third-party app access and delete all rows from D1 (or rotate SESSION_KEY).
- Configure runtime secrets through the dashboard, not GitHub. Disable preview URLs and logs; never log cookies, code, tokens, vault content or personal data.
- This is personal-use software, not an independently audited security product. Test the live OAuth flow with the owner before relying on it for private notes.

## Verification

`npm test` runs an integration-style test with simulated Google API and SQLite/D1 behavior. It checks OAuth state, PKCE flow, secure cookies, encrypted credential storage, token renewal, vault-only reads, optimistic save, per-device logout, cross-site rejection and revocation handling. `npm run build` prepares only public static assets. Tests are not live Google or Cloudflare tests.
