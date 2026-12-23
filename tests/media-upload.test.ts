/** Upload links: a signed, expiring grant for one user's library. */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/db', () => ({ prisma: {} }));

import { readUploadToken, uploadToken } from '@/services/media';

describe('upload links', () => {
  const grant = { userId: 'u1', name: 'Goals', expires: Date.now() + 60_000 };

  it('carries the grant', () => expect(readUploadToken(uploadToken(grant))).toEqual(grant));

  it('is refused once expired, altered or malformed', () => {
    expect(readUploadToken(uploadToken({ ...grant, expires: Date.now() - 1 }))).toBeNull();
    const [, signature] = uploadToken(grant).split('.');
    const forged = Buffer.from(JSON.stringify({ ...grant, userId: 'u2' })).toString('base64url');
    expect(readUploadToken(`${forged}.${signature}`)).toBeNull();
    for (const bad of ['', 'x', 'a.b', '..']) expect(readUploadToken(bad)).toBeNull();
  });
});
