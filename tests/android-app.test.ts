import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { androidRelease } from "@/services/android-app";

describe("the bundled phone app", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "apk-"));
    process.env.APK_DIR = dir;
  });
  afterEach(async () => {
    delete process.env.APK_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it("is offered with its version, checksum and real size", async () => {
    await writeFile(path.join(dir, "clipforge.apk"), Buffer.alloc(1234));
    await writeFile(path.join(dir, "android.json"), JSON.stringify({ versionCode: 7, versionName: "1.4.0", sha256: "ABC123" }));
    expect(await androidRelease()).toEqual({ versionCode: 7, versionName: "1.4.0", sha256: "abc123", size: 1234 });
  });

  it("is not offered without the file or with a broken description", async () => {
    await writeFile(path.join(dir, "android.json"), JSON.stringify({ versionCode: 7, versionName: "1.4.0", sha256: "x" }));
    expect(await androidRelease()).toBeNull();
    await writeFile(path.join(dir, "clipforge.apk"), "x");
    await writeFile(path.join(dir, "android.json"), "{nope");
    expect(await androidRelease()).toBeNull();
    await writeFile(path.join(dir, "android.json"), JSON.stringify({ versionCode: "7", versionName: "1.4.0", sha256: "x" }));
    expect(await androidRelease()).toBeNull();
  });
});
