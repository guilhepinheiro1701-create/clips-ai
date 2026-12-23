# ClipForge for Android

A native app for a ClipForge that runs on your own Umbrel: review clips, send them back with notes, approve or schedule them, follow the posting calendar, watch projects being processed, and follow the Viewx championships (Ranking). Kotlin and Jetpack Compose, dark glass over one coloured light, made for a tall high-refresh phone (Galaxy S26 Ultra). Android 12 or newer.

## Build

Needs JDK 17 and the Android SDK (platform 36). `local.properties` points at the SDK.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:assembleRelease
```

To see the screens at 360 dp without a phone: `./gradlew testDebugUnitTest -Pscreens` writes PNGs to `build/screens` (Robolectric; `docs/AGENT_HANDOFF.md` item 21 has the Maven mirror for when Central answers 429).

The signed app is `app/build/outputs/apk/release/app-release.apk`. Add `--offline` once the dependencies are in the Gradle cache. For an update, raise `versionCode` and `versionName` in `app/build.gradle.kts`.

### Signing

The release build is signed with a personal key: `personal.jks`, with its passwords in `keystore.properties`. Git ignores both. **Back up the two files together, somewhere private.** Android only installs an update signed with the same key; without it the app has to be uninstalled first.

The **debug** build (`app.clipforge.android.debug`, the one CI bundles into the server image) is signed with `android/debug.keystore` when the file is there (git ignores it; password `android`, alias `androiddebugkey`). Every machine and CI must use the same file, or a build cannot install over the last and the app cannot update itself. CI reads it from the repository secret `ANDROID_DEBUG_KEYSTORE` (the file in base64: `base64 -w0 debug.keystore`); without the secret the image is built without the phone app.

To make a new key, create one with `keytool -genkeypair -keystore personal.jks -storetype PKCS12 -alias clipforge -keyalg RSA -keysize 3072 -validity 10950` and write `keystore.properties` with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`.

## Install on the phone

1. Copy the `.apk` to the phone (USB, Quick Share or a cloud drive) and open it in My Files.
2. Allow My Files to install apps when Android asks. If Samsung's Auto Blocker stops it, turn that off in Settings > Security and privacy, install, and turn it on again.
3. Open ClipForge, type the Umbrel's address (or tap Find my Umbrel) and sign in on Umbrel's own page.

With USB debugging on: `adb install -r app-release.apk`.

## How it works

- **Login.** umbrelOS puts its login in front of ClipForge and recognises a signed-in browser by a cookie. The app shows Umbrel's own page in a web view and uses that cookie for the API, the posters and the video. The password never passes through app code, and the server needs no change. When the session ends, the login page comes back.
- **Network.** Umbrel serves apps over plain HTTP at home, so the app allows it. Use it at home or through Tailscale; don't open the port to the internet. The address is typed or found, never built in.
- **Honest posts.** A TikTok post that ClipForge calls published but has no link shows as "Rascunho no TikTok": it waits in the TikTok inbox and is not public (`data/Posts.kt`).
- **Viewx.** The server reads the owner's Viewx account and leaderboards every few hours and forecasts views, final positions and prizes (`/api/viewx`); the tab (`ui/Ranking.kt`, `ui/ViewxParts.kt`) only draws what it answers: Overview (balance, profit for 7 to 90 days after the monthly costs, what to do next, goals, charts, views per platform), Campaigns (search and categories, join / stay / leave advice), Rankings (clippers by views gained over 24 h to 30 d, or by total), Simulate (clips a day × views a clip over N days, with what each paid place needs) and Goals. Connecting Viewx sends the login to the ClipForge server, which keeps it encrypted.
- **Updates.** CI builds the debug APK next to the server image and bundles it (`apk/README.md`); the server offers it at `/api/app/android`. The app checks on start and every 3 hours, downloads a newer build, checks its SHA-256 and installs it with PackageInstaller (`data/Updater.kt`, `ui/Updates.kt`, Settings › App updates). Android asks once to allow installs from ClipForge and to confirm the first update; after that the app is the installer of record and updates go in without a prompt. "Ask first" in Settings turns the automatic install into a button.
- **Language.** The app speaks Portuguese (pt-BR); text lives inline in the screens. Tabs: Início, Revisão, Métricas, Agenda, Viewx; Projetos opens from Início.
- **Métricas.** `ui/Metrics.kt` draws `/api/metrics`: total views for 7, 30, 90 days or everything, the change against the period before, views per day and per channel, and the videos with the most views (Viewx statement plus ClipForge's own posts).
- **Freshness.** Lists refresh every 10 seconds while the app is open.
- **Notifications.** They come straight from the server, with no push service in between: an open connection ("Na hora", which Android marks with a fixed notice) or a check every 15 minutes. They arrive while the phone reaches the server, and what was missed comes on reconnecting. `data/Notes.kt` decides what is told and how it is grouped; `data/Notifier.kt` shows it.
- **Everything else on the site.** What has no native screen opens as the site itself inside the app (`ui/Studio.kt`), with the same login.
- **Landscape.** A rail replaces the dock and `Board` (`ui/Wide.kt`) spreads a page's panels over columns; reviewing becomes a desk (`ui/ReviewFlow.kt`).

| Where | What |
| --- | --- |
| `data/` | API models and client, address parsing, what a post's state means |
| `AppModel.kt` | Server, session and the lists every tab shares |
| `ui/Glass.kt`, `Theme.kt`, `Parts.kt`, `Sheet.kt` | The design: the light, panes, type, controls, sheets. Each tab and each project has one hue (`Accent`) |
| `ui/Pip.kt` | Pip, the play mark with a face, and the glossy icon tiles |
| `ui/Home.kt`, `Review.kt`, `Calendar.kt`, `Projects.kt`, `Metrics.kt`, `Ranking.kt`, `Schedule.kt`, `Player.kt`, `Connect.kt`, `Create.kt`, `ClipTools.kt`, `Library.kt`, `ReviewFlow.kt`, `NotifySettings.kt` | The screens |
| `ui/Deck.kt` | The review cards that are dragged aside |

## Try it without the real server

`tools/mock-server.mjs` imitates Umbrel's login and ClipForge's API in memory, so nothing real is approved or posted.

```powershell
node tools/mock-server.mjs
```

In an emulator, connect to `10.0.2.2`; any password works. It serves `tools/mock-media` (not in git): `posters/0.jpg` to `5.jpg`, `posters/w0.jpg`, `posters/w1.jpg`, `renders/0.mp4`, `renders/1.mp4` and `source.mp4`. Any images and videos will do.

## Credits

The look follows [Murmur](https://github.com/getumbrel/murmur) (MIT); no code was copied. Icons are from [Lucide](https://lucide.dev) (ISC) and the typeface is [Inter](https://rsms.me/inter/) (OFL); their licences are in `app/src/main/assets`.
