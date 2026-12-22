# Bundled Android app

CI (`.github/workflows/umbrel-image.yml`, job `apk`) builds the phone app and
puts `clipforge.apk` and `android.json` here before the image is built; the
Dockerfile copies this folder to `/app/apk`. The server offers it at
`GET /api/app/android` (version) and `GET /api/app/android/apk` (the file), and
the app updates itself from there (`android/.../data/Updater.kt`).

Locally the folder holds only this file: the server then answers that no app
is bundled.
