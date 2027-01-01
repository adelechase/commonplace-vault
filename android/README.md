# Commonplace for Android

A standalone Android app, with native Android views and an all-black interface, not a website wrapper or a fork of Readync. The live Commonplace web app and MEGA vault remain untouched.

## 0.2 native foundation
- Native Studio, Today, Journal, Library, Index, note search, and Media Archive, with the last primary screen restored. Bottom navigation uses the original Commonplace line icons (Studio, Today, Journal, Library, Media Archive and Search), with descriptive accessibility labels and visible active selection.
- Local note/task/memory/idea creation, one-page title and body entry, user-created folder paths, optional project templates, task completion, and app-private atomic storage.
- Android file picker grants access to chosen attachments only; no broad storage permission or file copying. Save before choosing the attachment. The native system opens the selected file.
- Reading journal is a single recency-sorted local collection with monthly views, search across months, duplicate title/author protection, print/audio and percentage, quarter-star rating selection and private review drafts. Libby export preview remains local.
- No account credentials, Google or Cloudflare dependency, browser launcher, or network permission in this milestone.

**This is an isolated preview**, not yet connected to your MEGA vault. Use test notes only: debug signing is not stable and uninstalling the preview clears its local data. Attachment grants may expire. No live reading-provider updates are sent. Plain text editor, attachments, reading metadata, and local search are first steps; full rich editing, media viewing, book cover lookup and AI are not yet implemented.

Fresh previews start without invented folders. Root-level notes need no folder; the Index reflects folders that exist in the local store, including nested paths. Journal displays memory entries independently of folder name. Pottery, writing and general project templates are optional and independent of folder paths. Existing saved folders are preserved. The MEGA-connected build will obtain its folder tree from the selected remote vault and allow configurable destinations, not force the user to adopt a predefined hierarchy.

## Next milestones
1. Direct official MEGA SDK Android bindings, private Keystore-protected account session (never hardcode a password), folder selection and read-only compatibility check against the existing vault; validate conflict-safe writes before enabling edits. Preserve the web app until the native app and storage have been verified.
2. Direct Bee API daily import using Android's persistent background work, stable IDs, resumable imports and connected network constraints. Add two-way todo status after validating matching.
3. Native attachment/photo capture, captions, metadata corrections, on-device searchable content and notes. Optional model downloads with a storage check; work queues for heavy inference while charging; no paid AI service or automatic cloud fallback.
4. Full Media Archive, source metadata, reading services with explicitly authorized and verified write integrations, later Health Connect and permitted reading-source integrations. Android cannot read other apps' private data merely because it is native.
5. Production signing, on-device testing, and migration verification before retiring Cloudflare/Google sign-in for Commonplace. Other Google connectors remain unaffected.

## Build and tests
Gradle 8.13, JDK 17, Android SDK 36. Run `gradle :app:testDebugUnitTest :app:assembleDebug` in this directory. CI builds, checks APK signing/package metadata, and uploads a debug APK on the android-app branch only. Unit tests cover models and Libby imports; UI/device behavior requires handset testing. No website deployment occurs.

## Direct MEGA read-only preview (0.3.3)
A separately installed ARM64 preview (com.adelechase.commonplace.mega.preview) offers an explicit MEGA vault connection in Studio. Sign in directly with your MEGA account on the phone. No application key is needed (the pinned SDK ignores the legacy constructor argument); the account password and optional MFA code are never saved by Commonplace. Username and password inputs support standard Android Autofill, including an explicit Use password manager action; the MFA field stays manual. Password managers may require the user to select or associate their MEGA login with Commonplace. The resumable MEGA session and selected folder handle are encrypted using Android Keystore AES-GCM in app-private, non-backed-up storage. The password is masked by default with an explicit eye toggle. The folder picker shows the current path and separate Open/Select controls, supports incoming shares and an optional direct folder path, and paginates large listings. The user selects the real vault by folder handle and can browse live folders and read bounded Markdown/text files. This does not merge data into the local notebook or write remote files. No other app permissions beyond network access are added. Forgetting a connection deletes only this device's saved session; the live web app and vault remain unchanged. Native SDK cache is off and text previews are temporary private files. The SDK's optional media metadata parser is disabled; Android can handle media metadata separately later. Device testing is still required; do not use this preview for live changes.

The CI workflow checks the pinned verified MEGA SDK artifact and official Kotlin wrappers before packaging the preview with its third-party licenses. Rebuild the pinned SDK workflow and update its verified artifact ID/digest once the 30-day artifact retention expires.
