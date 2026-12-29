# Commonplace MEGA storage

Commonplace uses Google identity for its existing persistent device sessions. The optional MEGA storage provider reads and writes the same live vault used by Obsidian through an authenticated rclone WebDAV gateway. The site browser never receives gateway credentials.

## Enable the provider

- Run rclone WebDAV on an always-available host with its remote restricted to `mega:Obsidian Vault`. Use a dedicated gateway identity, an HTTPS endpoint, a private rclone configuration, and an ephemeral disk cache. Keep the rclone account credential and gateway password out of the repo, build logs and browser. The underlying rclone credential controls access to the MEGA account, even though the exposed gateway is limited to the selected vault.
- Set the Worker secrets `MEGA_DAV_URL` to the gateway's vault URL with a trailing slash and `MEGA_DAV_AUTHORIZATION` to the full Basic authorization header. Configure `STORAGE_PROVIDER=mega` only after the gateway works. Retain the existing Google identity configuration and the same session key and D1 database.
- Verify an existing device session, note creation and editing, an attachment upload and range read, and a note edit from Obsidian. Confirm a stale Commonplace draft is rejected. Version checking uses the gateway ETag. Avoid simultaneous edits of the same note across apps because a gateway may not guarantee atomic conditional overwrite.
- If the gateway fails before cutover, leave the Google storage provider active. To roll back the code after cutover, keep the MEGA vault and reconcile any MEGA changes before directing users back to the old Google Drive folder. Sessions newly created with MEGA storage need to reauthorize Google Drive if the storage provider rolls back.

The repository does not deploy or expose a gateway automatically. Do not use the Mac's Finder mount as the hosted endpoint.

## Direct MEGA staging (free plan)

The direct provider uses a dedicated staging Worker and database, a pinned disposable folder handle, and existing Google identity with first-party device sessions. The MEGA account credential itself is broader than the selected folder. Do not put credentials in code or logs.

The staging build filters the encrypted account tree before importing file metadata, checks the pinned folder's exact ancestor path back to Cloud Drive, and uses byte-equivalent native CBC batching for MEGA segment MACs. Tests cover vault isolation and MAC equivalence at chunk boundaries. No persistent decrypted account-tree cache is used.

Build with `node scripts/build-staging.mjs`. Keep testing in the disposable staging vault. Verify repeated note creation/edit/read, persistent sign-in, and real attachment upload/download and CPU outcomes. Cloudflare Workers Free has a 10 ms CPU budget; successful requests above that limit are not evidence of reliable operation. A cutover requires consistent hosted operation and explicit authorization for production credentials, and must preserve the Google Drive rollback copy.

### Free Durable Object compute backend

The Worker delegates only `/api/` and `/auth/` requests to the internal, SQLite-backed `MegaCompute` binding. The object does not use SQLite storage at all; it runs the same authenticated request handler with the same D1 database, secrets, and folder checks. The public Worker forwards responses without parsing/re-encrypting attachments. The free Durable Object per-request CPU limit is 30 seconds; daily free duration and request quotas still apply.

Staging verification: fresh Google sign-in and reload; repeated new notes and saves; a stale browser draft after a separate MEGA edit rejected; 1 MiB and 24.1 MiB synthetic PNGs uploaded, displayed and the latter downloaded byte-identically. Sanitized traces showed successful private compute and 0–2 ms CPU for the outer Worker. The earlier standard Worker failed with `exceededCpu` at 10 ms, so do not revert to that design.

Before production, reconcile Google Drive and MEGA differences; obtain explicit authorization for production MEGA credentials; preserve the original D1 session key and Google OAuth; use the exact pinned production folder handle and no test-folder credentials or IDs in source. Remove staging credentials after testing.

Large original photos over 8 MiB are opened deliberately rather than repeatedly downloaded for Studio/Gallery thumbnails. Explicit attachment viewing and download retain the 25 MiB upload limit.

## Production deployment

Production uses the `wrangler.jsonc` configuration and the same tested `MegaCompute` binding, the existing Google identity and encrypted session database, and `npm run build:worker`. Set the MEGA folder and root handle only through protected environment variables. Do not put account credentials or personal identifiers in source. The old Google Drive vault remains an inactive rollback copy; do not edit it after the switch. If rolling back for any reason, reconcile subsequent MEGA edits before enabling Google Drive writes. The MEGA credential may expire independently of the Google device session; renew it privately on the Worker when necessary.
