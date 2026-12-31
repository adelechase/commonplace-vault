> **Persistent-auth deployment branch.** Commonplace uses MEGA for the live Obsidian vault, Google for persistent identity, and a free Cloudflare private Durable Object for MEGA compute. See [MEGA-STORAGE.md](MEGA-STORAGE.md) for setup and limitations; [PERSISTENT-AUTH.md](PERSISTENT-AUTH.md) documents the earlier Google Drive backend and rollback architecture. The older browser-only instructions below apply to the main branch, not this deployment.

# Commonplace — v0.1

A mobile-first Progressive Web App for browsing and editing an existing Obsidian vault kept in cloud storage. The vault remains an ordinary folder of Markdown files; Commonplace is an additional interface, not a replacement filesystem.

## Browser compatibility requirement

- Primary mobile browser: **Brave on Android** (including its installed home-screen/PWA mode when available). Desktop browsers remain supported.
- New features must preserve first-party persistent Google sign-in, work with Brave's default Shields/privacy settings, and avoid reliance on third-party cookies, tracking, or browser-specific APIs without a fallback.
- Test capture, editing, sync, dashboards and external integrations on Brave Android; Chromium desktop/mobile simulation alone is not a substitute for an actual device check. Do not suggest disabling Shields globally.

## Creative workspace

The creative archive layout opens Studio with a selected active project, an indexed project list, its actual local cover and a short excerpt, plus a photographic contact sheet and compact recent notes and agenda. Library offers Gallery (original photo proportions and a compact file index) and List views, three thumbnail sizes, media filters, search by title/path and sorting. Journal is a dated notebook of notes in the existing Journal folder, ordered by last modification, with short excerpts and local photo embeds. Project and journal excerpts load only when visible, with at most two additional note reads in flight and a bounded, version-aware in-memory excerpt cache cleared on logout; restricted or ambiguous privacy notes do not display excerpts. No new persistent content cache or external image requests. The existing WYSIWYG/Markdown editor and attachment workflows are unchanged. Mobile uses a compact capture-centered navigation and must work in Brave Android. No sample artwork is installed in the real vault. Fonts are bundled locally under their included open licenses.

## What works in the first version

- Browse the selected vault and its folders, with title/path search.
- Open and edit notes in Read, visual Edit (WYSIWYG), and raw Markdown modes; explicitly save to Drive. The local visual editor supports headings, bold, italic, underline, strike, highlights, inline/fenced code, quotes, lists/checklists, links, dividers, tables and undo/redo. The H control cycles the six standard Markdown headings H1–H6 and back to H1. YAML frontmatter and protected advanced Markdown blocks remain intact; edit them in Markdown mode. Wikilinks and local embeds round-trip. Pasted text is treated as plain text and remote images do not auto-load.
- Preview headings, lists, basic emphasis, code, blockquotes, external links, Obsidian wiki links, simple task checkboxes and raw frontmatter.
- Create notes and folders.
- Today (persistent-auth branch): live dashboard of structured open tasks, overdue and upcoming deadlines (14 days), recent captures and active projects; reads the selected vault on demand, does not modify notes or create reminders. Startup loads root navigation first, indexes the remaining vault in the background, and loads Today progressively without disabling note/capture controls. Dashboard summaries are reused during the same page session only when Drive versions match; no persisted note or summary cache. Restricted records, templates and system notes are excluded; dashboard indicates partial scans/errors, with a Load more option.
- Quick Capture (persistent-auth branch): save an idea, task or memory directly to the corresponding existing vault folder, with template-compatible properties, optional tags, privacy and dates. A complete Markdown note is uploaded in one create request; editing an existing note still uses the version-conflict check. In sample mode captures are memory-only.
- Attachments (persistent-auth branch): take a photo or choose a supported photo/PDF/EPUB/video/audio file up to 25 MiB, upload into the existing 10 Attachments folder, browse and search supported files (including subfolders), preview images and compatible audio/video, open PDFs or download originals, and copy or insert Obsidian links. Open any writable note and use Attach media to upload a new photo or choose a file, or attach a file already in the library. Camera acceptance uploads automatically. The note uses ordinary Obsidian embeds; photos/audio/video preview within the note, PDF opens in the browser, and EPUB downloads to a reader. A previously saved note is saved automatically with the attachment; existing unsaved drafts remain unsaved. EPUB and HEIC/HEIF use a compatible external reader; no built-in EPUB reader yet. No AI processing, sharing or external services.
- Explore a sample vault in memory without authenticating.
- Install an app shell on a compatible browser over HTTPS.

The app intentionally does not delete, move, rename, or automate external services yet. It does not read native Google Docs or follow Drive shortcuts. Preview is a subset of Markdown/Obsidian syntax, not a complete Obsidian renderer. Search is by title and path, not full text.

## Run locally

From this folder:

```sh
npm install
npm run build
python3 -m http.server 8080 --directory dist
```

Open http://localhost:8080 and choose **Explore sample vault**. The sample data is illustrative, not personal. Reloading or leaving the app discards sample changes.

Tests:
```sh
node --test tests/drive.test.mjs
```

The browser smoke test in `tests/smoke.py` requires Python Playwright and working Chromium. Run it after installing a supported browser. In the build workspace, JavaScript syntax checks and five mocked-provider tests passed; the browser test could not launch because the installed Chromium executable is missing. Real OAuth and Drive requests have not been tested. No Google Cloud project or live web deployment has been created.

## Set up a private personal deployment

1. Choose an HTTPS static host. GitHub Pages is an option. Publish the contents of this folder (the source only), not your vault. If using a public repository, do not commit your vault ID, tokens, secrets, or contents. The client ID itself is not a secret.
2. In the [Google Cloud console](https://console.cloud.google.com/), create a project for this app and enable the Google Drive API.
3. Configure Google Auth Platform branding, audience and scope. For an individual test, use the external testing configuration and add your own Google account as a test user. Do not publish the OAuth app broadly without resolving Google's restricted-scope requirements. Google may warn about an unverified test application.
4. Under OAuth clients, create a **Web application** client and register the exact hosting origin, e.g. `https://your-account.github.io` (origin only, not the repository subpath). For local testing also register `http://localhost:8080` and, if required by the configuration, `http://localhost`. Do not distribute a client secret; this browser-based token flow does not use one.
5. Optionally put the public OAuth client ID into `config.js`, or paste it into the connection dialog. If you change the published shell, increment the service-worker cache version in `sw.js`.
6. Open the deployed app, paste the link to the Obsidian folder in your Drive, and choose **Authorize Google Drive**. Inspect the permission screen before consenting.
7. Use a non-sensitive test note first. Create it in the app, confirm it shows in Obsidian on Mac, change it on Mac, wait for Google Drive for Desktop, and refresh in the web app. Do not use your real personal records until two-way sync is checked.
8. On Android, use your browser's Install app or Add to Home screen option. App shell assets can be stored offline; actual notes are requested on demand, not stored in a persistent app-side vault.

### Privacy and important limitations

- The browser gets a short-lived OAuth access token directly from Google Identity Services. No custom server gets that token or Markdown. Tokens, folder IDs, note text and metadata are not written to localStorage, IndexedDB or the app service-worker cache; they are held in page memory. Browser/OS behavior outside the app (e.g. screenshots, clipboard, crash recovery or independent caching) cannot be guaranteed. API requests use no-store.
- The app requests **full Drive access** (`https://www.googleapis.com/auth/drive`) because the existing Obsidian files are created outside the application and the user wants to browse and edit them all. Google's narrower `drive.file` scope is per-file and does not automatically grant access to every existing child of a selected folder. The app limits its own requests to the chosen folder, ignores hidden configuration, and rechecks a file's parent chain before reading or saving. This is an application-level restriction, not an OAuth permission boundary. For stronger isolation, a separate Google account dedicated to the vault can be considered before authorizing. For wider distribution, reassess auth architecture and verification before deployment.
- Static hosting may make the application source publicly viewable, but a Google authentication session is required for real vault data. Keep the app host and its code under your control.
- The editor compares the file version before saving, and sends If-Match when Drive exposes an ETag. This reduces accidental stale writes, but version comparison is not a guaranteed atomic compare-and-swap if ETags are unavailable or disregarded by Drive. Avoid editing the same note in both places at once; maintain backups. There is no automatic conflict merge or guaranteed offline draft recovery. Copy unsaved text before reconnecting or refreshing the page. A reconnect prompts if there are dirty edits.
- No AI calls, analytics, trackers, or background note transfers are implemented. External Markdown links open only when clicked. Markdown HTML is displayed as text rather than executed. Google sign-in loads Google's official script when requested.
- Service worker caches only a fixed public app shell, not API results. Compatibility of Google OAuth popups with an installed standalone app is not yet verified; use the normal browser if necessary.
- The first launch after a reload may need an OAuth authorization action. The app has no persistent refresh token.

## Next

1. Verify Google Drive sign-in and read/edit roundtrip in a deployed HTTPS origin.
2. Build the final vault taxonomy and templates in Drive.
3. Prioritize multimedia capture and viewing (photos, PDFs, videos, EPUBs, audio), including Brave Android camera/file picking, then improve readers and larger/resumable uploads.
4. Add opt-in AI-assisted identification from book covers and movie posters with user review before saving. Plan book integration around StoryGraph instead of Goodreads; verify supported integration methods before implementing. Keep media private and do not transfer images to an AI provider without the user authorizing the specific workflow.
5. Add searchable collections, backlinks, full-text search and improved property handling; separately assess Bee and Spotify integrations. Do not put service credentials in the vault or client bundle.

## Docs

- Google Identity Services token model: https://developers.google.com/identity/oauth2/web/guides/use-token-model
- Google Drive scopes: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
- Drive uploads: https://developers.google.com/workspace/drive/api/guides/manage-uploads
- Obsidian vault file storage: https://obsidian.md/help/How%20Obsidian%20stores%20data

### Photo address lookup (optional server configuration)

Commonplace can automatically reverse-geocode embedded GPS after a visible photo and its EXIF caption have loaded. It does not use the device's live location or send photographs, filenames, or notes to Geoapify. To enable it, create a free Geoapify API key and configure it as the **GEOAPIFY_API_KEY** secret on the production Cloudflare Worker (never in the repository or client). Only the authenticated owner can call the lookup. Up to 1,000 new requests per UTC day are permitted; successful results are reused across devices from the private D1 database with HMAC coordinate keys and AES-GCM encrypted values. Missing matches retry after a day, provider failures leave the EXIF location intact. Addresses are labeled "Near" because GPS-to-address matching is approximate. Geoapify and its underlying map sources are credited in the interface.

To correct an address, open an individual photo, select **Edit location**, enter the address or place name, and select **Save location**. A correction is encrypted and stored against that photo version; it takes priority over the automatic result without changing the original image. **Use automatic** removes only that manual correction. Other photographs, even ones with identical coordinates, are unaffected.

### The commonplace-book interface

The Index displays dotted leaders and recursive Markdown note counts (partial counts carry a plus sign until the index finishes). Studio and Today display a unified dated daily log: task •, memory ○, idea !, completed ×, later scheduled >, and ordinary note –. Notes retain real capture/creation/modified dates; older items are not represented as freshly written. Current-day ordinary Markdown notes are included in the bounded scan, excluding archive/import/system/attachment folders. Related Obsidian wiki links appear as margin references, with restricted/ambiguous frontmatter, hidden comments and code excluded. Opening the global paperclip while editing a writable note attaches a file to that note; otherwise it opens the attachment library. The existing Refresh vault and Connection settings controls are unique and available on desktop and mobile. Photo duplicates are suppressed on the Studio spread and only the tape is angled.

### Bee Frontier cloud import

Set **BEE_API_TOKEN** as a secret on the production Worker. Bee's official developer API is read-only for this integration; no Bee record is edited or deleted. The Cloudflare Cron Trigger checks the private compute object every five minutes, does incremental imports daily after 5 a.m. America/New_York, and resumes a bounded initial backfill even while the Mac and phone are off. Settings shows import progress and has an **Import now** control. The importer archives conversations including full utterances, daily summaries and their supplied locations/email/calendar summaries, facts, todos, journals, and insights as individual Markdown files under **11 Imports/Bee**. Each uses a stable Bee ID, retains the complete JSON source record, and is marked restricted so automated summaries do not process imported private content. Edits to generated source notes are preserved; a new source revision is stored separately only if necessary. Bee removals never remove the local archive. The official API does not provide retained audio; linked phone photos and original email/calendar records are not imported separately. Screen-capture and preview-only agent endpoints are not part of this six-category archive. The private Durable Object stores cursors and counters, not Bee content or tokens.

### Private photo-content search
Library’s single search box combines EmbeddingGemma 2 (256-dimensional visual embeddings) with Gemma 4 vision descriptions, OCR, tags (Moondream fallback) and saved capture metadata. In a photo's viewer, expand Search information to correct descriptions, OCR or tags, or find similar images. Filename and title matches appear immediately; photo-content queries run after a brief typing pause or Enter. Notes-only and other non-photo filters avoid AI requests. Normal Library startup does not fetch the AI index. Only the configured owner can query or edit it; the cron runs through a separate private Durable Object instance, with an independent schedule from Bee. Original photo files remain untouched in MEGA; supported JPEG, PNG and static WebP up to 12 MiB are sanitized to remove embedded GPS/other metadata before direct Cloudflare-hosted inference. Unsupported images are counted, not silently treated as indexed. Cloudflare's standard Workers AI inference policy does not use customer inputs for training; the derived search records are persisted in the private SQLite-backed object rather than on an external publicly accessible service. Original capture metadata and reverse-geocoded addresses are handled separately from AI inputs. No AI Gateway or paid-plan configuration is used. The app limits background attempts to 24 per UTC day, at most two per five-minute run, and text-query embeddings to 150 per UTC day, falling back to literal search if an embedding is temporarily unavailable. Cloudflare Free limits remain the account-wide backstop. Existing attachments are indexed first, then periodically rescanned; changed versions are reindexed, unchanged versions are reused, and deleted entries are removed after a complete listing. Current search scope follows the existing Library attachment listing (2,000 attachments; a partial listing is explicitly reported). A larger collection can migrate vector retrieval to Vectorize later.

### Full-text note search
Both Library and Index search match note bodies, including Bee imports. Adele approved the separate private Cloudflare word index on Dec. 28. It stores keyed HMAC fingerprints of normalized words (not raw words or transcripts), opaque vault IDs/versions and aggregate progress in a private SQLite-backed Durable Object. The HMAC secret is server-side and the index is rebuilt on key rotation. It never submits note text to an AI service, and MEGA remains authoritative. The existing five-minute cron indexes up to 24 new or changed notes per run, newest Bee imports first; deleted/changed entries are removed after a successful vault listing. The search compares case-insensitive words (multiple terms must all match); filename/title matching remains immediate. While the index catches up, the existing owner-authenticated on-demand search checks only missing/changed versions so new imports remain searchable. Neither searches nor raw note bodies are retained in this index. The Notes filter avoids photo AI queries. Connection settings → Note index shows coverage and allows a manual batch. No paid service or public endpoint is added.

### Two-way Bee completion
Accepted open Bee to-dos are mirrored as stable, ordinary Markdown tasks under `04 Tasks/Bee` using their original Bee IDs; completed historical to-dos remain in the separate Bee archive, and a previously linked task stays linked after completion. Suggested tasks are not fetched or accepted. The same five-minute cloud schedule checks Bee for status changes. Polling never writes to Bee, deletes a task, changes a reminder or overwrites a user's task notes. A linked task's bullet in the Today/Studio log marks it complete; its completed mark reopens it. Open the task itself for the matching explicit completion/reopen button. The owner-authenticated action verifies the original linked ID and current MEGA version, sends only the requested `completed` Boolean to Bee's documented PUT endpoint, confirms the remote state by GET, then updates the Markdown status and completion date. If the local write races, the scheduled sync catches it up without another Bee write. Unrelated note text is preserved. Connection settings → Bee to-dos reports mirror progress and can run a batch. No test completion or reopening is performed against Adele's real tasks.

### Media Archive
The dedicated Media Archive navigation entry sits between Library and Index. Book-cover/barcode and film-poster captures automatically save as private photographs in the separate MEGA `Media Archive` root folder, created on first capture. Its JSON identification sidecars and photographs are excluded server-side from note listing, direct note reads, ordinary attachments, full-text search, photo search, and all derived search indexes. The private scheduled handler processes saved images with metadata stripped for one-time Cloudflare vision inference, bounded to 12 attempts per day; it stores identification details with the image in MEGA, not a search index. Uncertain identification can be corrected or retried. StoryGraph's public developer API is not available and automated public browsing encounters a challenge, so Commonplace generates a normal StoryGraph title/author or checksum-validated ISBN lookup; the owner adds the book there and may mark it added or report no match. An unverified lookup is never presented as a confirmed match or failure. Film captures remain in the archive. No external reading-list writes, paid services, or account credentials are added.

#### Goodreads and StoryGraph reading-list queue

Each identified book has separate Goodreads and StoryGraph statuses in its private MEGA sidecar. The owner-authorized browser integration uses the ordinary signed-in website controls, not stored third-party passwords, copied cookies, or undocumented server APIs. Check both matching title/author or exact ISBN and both existing reading statuses before adding. Never move an existing book backward to Want to Read. A read status holds the other pending destination and raises a review flag; missing or ambiguous matches are flagged rather than guessed. The status-only endpoint uses both photo and sidecar versions so a concurrent correction cannot silently overwrite reading metadata. No external account writes occur in the Cloudflare Worker. Future roadmap: capture ebook and audiobook progress screenshots, identify book/edition and position, and reconcile multiple formats of one reading record without double counting. Build after verified reading-list connections.

### Reading log
The Media Archive also includes a private reading log. Create a record directly or choose Log reading on an identified cover; title/author and optional ISBN identify one work, and the editor offers Print and Audio checkboxes and one work-level percentage (old edition-specific data is retained, not converted or discarded). Save draft or Sync both; the latter queues the nonblank update for the linked StoryGraph and Goodreads accounts. Each provider's verified outcome and unsupported fields are recorded separately. User-entered data is stored in MEGA's excluded Media Archive/reading-log.json, never the note/attachment index; no service credentials are stored there. Browser-based sync runs asynchronously and uses each service's normal signed-in controls. A shared five-star graphic accepts quarter stars for both services; tags entered in one field are stored in Commonplace and queued for both providers, with autocomplete from past personal book tags. Reviews are only submitted when explicitly queued and explicitly finished on a finished book. No inferred page/minute conversions, duplicate shelf additions, or forced overwrite of conflicting existing records.

### Refresh and navigation
The selected workspace has a section address (e.g. `#media-archive` or `#library`). Reloading restores the section and, in the same browser tab, the saved note and editor mode or Library search/filter/layout. Private note IDs and search terms are held in session storage only, never URL parameters. Signing out clears remembered state. Unsaved drafts retain the browser's leave-page warning; the app does not silently save them. Refresh Vault updates the active view, including Media Archive and the reading queue, instead of redirecting to Studio.
