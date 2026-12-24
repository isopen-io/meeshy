/** Les jetons du Kernel (session, dépôt, destruction) : rendus une fois, gardés en empreinte. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function hashKernelToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function newKernelToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Le jeton présenté est-il celui de cette empreinte ? En temps constant. */
export function isKernelToken(token: string, hash: string | null): boolean {
  const presented = Buffer.from(hashKernelToken(token));
  const kept = Buffer.from(hash ?? '');
  return presented.length === kept.length && timingSafeEqual(presented, kept);
}
