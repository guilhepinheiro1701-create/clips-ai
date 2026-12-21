# ClipForge for Android

A native app for a ClipForge that runs on your own Umbrel: review clips, send them back with notes, approve or schedule them, follow the posting calendar, watch projects being processed, and follow the Viewx championships (Ranking). Kotlin and Jetpack Compose, dark glass over one coloured light, made for a tall high-refresh phone (Galaxy S26 Ultra). Android 12 or newer.

## Build

Needs JDK 17 and the Android SDK (platform 36). `local.properties` points at the SDK.

```powershell
.\gradlew.bat :app:testDebugUnitTest :app:assembleRelease
```

The signed app is `app/build/outputs/apk/release/app-release.apk`. Add `--offline` once the dependencies are in the Gradle cache. For an update, raise `versionCode` and `versionName` in `app/build.gradle.kts`.

### Signing

The release build is signed with a personal key: `personal.jks`, with its passwords in `keystore.properties`. Git ignores both. **Back up the two files together, somewhere private.** Android only installs an update signed with the same key; without it the app has to be uninstalled first.

To make a new key, create one with `keytool -genkeypair -keystore personal.jks -storetype PKCS12 -alias clipforge -keyalg RSA -keysize 3072 -validity 10950` and write `keystore.properties` with `storeFile`, `storePassword`, `keyAlias` and `keyPassword`.

## Install on the phone

1. Copy the `.apk` to the phone (USB, Quick Share or a cloud drive) and open it in My Files.
2. Allow My Files to install apps when Android asks. If Samsung's Auto Blocker stops it, turn that off in Settings > Security and privacy, install, and turn it on again.
3. Open ClipForge, type the Umbrel's address (or tap Find my Umbrel) and sign in on Umbrel's own page.

With USB debugging on: `adb install -r app-release.apk`.

## How it works

- **Login.** umbrelOS puts its login in front of ClipForge and recognises a signed-in browser by a cookie. The app shows Umbrel's own page in a web view and uses that cookie for the API, the posters and the video. The password never passes through app code, and the server needs no change. When the session ends, the login page comes back.
- **Network.** Umbrel serves apps over plain HTTP at home, so the app allows it. Use it at home or through Tailscale; don't open the port to the internet. The address is typed or found, never built in.
- **Honest posts.** A TikTok post that ClipForge calls published but has no link shows as "Draft in TikTok": it waits in the TikTok inbox and is not public (`data/Posts.kt`).
- **Ranking.** The server reads the owner's Viewx account and leaderboards every few hours and forecasts views, final positions and prizes (`/api/viewx`); the tab only draws what it answers, for a window of 7 to 90 days, with the monthly costs typed in its sheet taken off as profit. Connecting Viewx sends the login to the ClipForge server, which keeps it encrypted.
- **Freshness.** Lists refresh every 10 seconds while the app is open. There are no background notifications.

| Where | What |
| --- | --- |
| `data/` | API models and client, address parsing, what a post's state means |
| `AppModel.kt` | Server, session and the lists every tab shares |
| `ui/Glass.kt`, `Theme.kt`, `Parts.kt`, `Sheet.kt` | The design: the light, panes, type, controls, sheets. Each tab and each project has one hue (`Accent`) |
| `ui/Pip.kt` | Pip, the play mark with a face, and the glossy icon tiles |
| `ui/Home.kt`, `Review.kt`, `Calendar.kt`, `Projects.kt`, `Ranking.kt`, `Schedule.kt`, `Player.kt`, `Connect.kt` | The screens |

## Try it without the real server

`tools/mock-server.mjs` imitates Umbrel's login and ClipForge's API in memory, so nothing real is approved or posted.

```powershell
node tools/mock-server.mjs
```

In an emulator, connect to `10.0.2.2`; any password works. It serves `tools/mock-media` (not in git): `posters/0.jpg` to `5.jpg`, `posters/w0.jpg`, `posters/w1.jpg`, `renders/0.mp4`, `renders/1.mp4` and `source.mp4`. Any images and videos will do.

## Credits

The look follows [Murmur](https://github.com/getumbrel/murmur) (MIT); no code was copied. Icons are from [Lucide](https://lucide.dev) (ISC) and the typeface is [Inter](https://rsms.me/inter/) (OFL); their licences are in `app/src/main/assets`.
