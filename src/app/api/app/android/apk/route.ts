/** GET /api/app/android/apk — the bundled phone app itself (apk/README.md). */
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { NextResponse } from 'next/server';
import { route } from '@/lib/api';
import { errors } from '@/lib/errors';
import { androidRelease, apkPath } from '@/services/android-app';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const release = await androidRelease();
  if (!release) throw errors.notFound('Bundled app');
  const body = Readable.toWeb(createReadStream(apkPath())) as ReadableStream;
  return new NextResponse(body, {
    headers: {
      'Content-Type': 'application/vnd.android.package-archive',
      'Content-Length': String(release.size),
      'Content-Disposition': `attachment; filename="ClipForge-${release.versionName}.apk"`,
      'Cache-Control': 'no-store',
      ETag: `"${release.sha256}"`,
    },
  });
});
