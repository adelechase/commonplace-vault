# Commonplace for Android
A native Android project maintained alongside the existing owner-only Commonplace web app, not a fork of Readync and not dependent on a Readync installation.

## Preview 0.1
- Launcher opens the current web app in a system-browser Custom Tab rather than an embedded WebView. If the default browser does not support Custom Tabs, the normal browser is used. This preserves existing web behavior and Google sign-in without copying browser credentials.
- Back returns to a native navigation screen. A Custom Tab menu action and launcher shortcut open the native reading import screen.
- Local, bounded Libby Reading Journey JSON preview demonstrates reading-file access with the Android document picker. It does not upload, update reading progress, publish reviews, or assume a loan date is a reading date.
- The web application remains unchanged and keeps its current MEGA storage, OAuth and reading sync. No health, cross-app accessibility or broad storage permissions are requested.

## Build
Open this directory in Android Studio, or run Gradle 8.13 with JDK 17 and Android SDK Platform 36:
`gradle :app:testDebugUnitTest :app:assembleDebug`

The Android-only CI workflow creates a debug APK for phone testing. It does not deploy the website. Debug package `com.adelechase.commonplace.preview` is intentionally separate from the future release app; CI debug keys are not persistent, so subsequent debug builds may require uninstalling the old preview. A stable owner-controlled signing key is needed for release upgrades and Digital Asset Links (full-screen Trusted Web Activity).

## Roadmap
1. Verify launch, sign-in reuse, attachments and mobile navigation on the owner's Android/Brave setup. Add stable app signing and an authenticated connection to the existing private backend; a one-use device pairing flow must issue new credentials, never copy browser cookies.
2. Connect native file and share imports to the Media Archive; preserve explicit review-publishing gates and match books by verified identity, without duplicating records.
3. Add permitted reading-source integrations, reading session timers, highlights, statistics, and a private import queue. Kindle and Libby live connectors are not included in the published Readync code; Android alone does not expose another app's private data.
4. Add Health Connect as a native module only after explicit permission. Keep all health data private and separate from the Media Archive.
5. The eventual Android application may retain the shared browser-backed UI where convenient while using native modules for device capabilities. No paid services or permanent third-party app dependency are required for this foundation.
