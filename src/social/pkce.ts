/** PKCE (RFC 7636) for the OAuth flows. */
import { createHash, randomBytes } from 'node:crypto';

/** 64 characters from the unreserved set, as RFC 7636 asks (43-128). */
export const newVerifier = () => randomBytes(48).toString('base64url');

export const challengeS256 = (verifier: string) => createHash('sha256').update(verifier).digest('base64url');

/** TikTok's desktop flow wants the SHA-256 in hex, not base64url. */
export const challengeS256Hex = (verifier: string) => createHash('sha256').update(verifier).digest('hex');
