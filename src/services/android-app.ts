/**
 * The phone app bundled with this server (apk/README.md): CI builds it next to
 * the image, so updating the Umbrel app also brings the matching phone app,
 * and the phone installs it from here instead of a file sent by hand.
 */
import "server-only";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";

export interface AndroidRelease {
  versionCode: number;
  versionName: string;
  sha256: string;
  size: number;
}

export const apkDir = () => process.env.APK_DIR ?? path.join(process.cwd(), "apk");
export const apkPath = () => path.join(apkDir(), "clipforge.apk");

/** The bundled release, or null when the image carries none (local runs). */
export async function androidRelease(): Promise<AndroidRelease | null> {
  try {
    const meta = JSON.parse(await readFile(path.join(apkDir(), "android.json"), "utf8")) as Partial<AndroidRelease>;
    const file = await stat(apkPath());
    if (!Number.isInteger(meta.versionCode) || typeof meta.versionName !== "string" || typeof meta.sha256 !== "string") return null;
    return { versionCode: meta.versionCode!, versionName: meta.versionName, sha256: meta.sha256.toLowerCase(), size: file.size };
  } catch {
    return null;
  }
}
