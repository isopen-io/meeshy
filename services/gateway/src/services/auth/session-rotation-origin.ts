import { createHmac } from 'crypto';
import { readerKeySecret } from '../posts/readerKey';
import { hashSessionToken } from '../../utils/session-token';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'SessionRotationOrigin' });

export const UNVERSIONED_TOKEN_WINDOW_CLOSES_AT = new Date('2027-02-15T00:00:00.000Z');

const WEB_PLATFORMS: ReadonlySet<string> = new Set(['web', 'pwa']);
const NET_HASH = /^[0-9a-f]{64}$/;

export type PresenterOrigin = {
  readonly holder: boolean;
  readonly net: string | null;
  readonly web: boolean;
};

export type OriginVerdict = 'same' | 'different' | 'unknown';

export const networkOriginOf = (trace: { readonly ipAddress: string; readonly userAgent: string | null }): string | null => {
  try {
    return createHmac('sha256', readerKeySecret())
      .update(`session-rotation:${trace.ipAddress}\n${trace.userAgent ?? ''}`)
      .digest('hex');
  } catch (error: unknown) {
    logger.error('rotation origin not computable — treated as unknown', {
      message: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
};

export const presenterOriginOf = (params: {
  readonly presentedSessionToken?: string | null;
  readonly sessionTokenHash?: string | null;
  readonly platform?: string | null;
  readonly trace: { readonly ipAddress: string; readonly userAgent: string | null };
}): PresenterOrigin => ({
  holder:
    typeof params.presentedSessionToken === 'string' &&
    params.presentedSessionToken.length > 0 &&
    typeof params.sessionTokenHash === 'string' &&
    hashSessionToken(params.presentedSessionToken) === params.sessionTokenHash,
  net: networkOriginOf(params.trace),
  web: WEB_PLATFORMS.has((params.platform ?? '').trim().toLowerCase()),
});

export const rotationOriginStamp = (presenter: PresenterOrigin): string =>
  `${presenter.holder ? 'holder' : 'net'}:${presenter.net ?? ''}`;

type RotationStamp = { readonly proof: 'holder' | 'none' | 'unrecorded'; readonly net: string | null };

const readStamp = (stamp: string | null | undefined): RotationStamp | null => {
  if (typeof stamp !== 'string' || stamp.length === 0) return null;
  const netOf = (value: string) => (NET_HASH.test(value) ? value : null);
  if (stamp.startsWith('holder:')) return { proof: 'holder', net: netOf(stamp.slice('holder:'.length)) };
  if (stamp.startsWith('net:')) return { proof: 'none', net: netOf(stamp.slice('net:'.length)) };
  return { proof: 'unrecorded', net: netOf(stamp) };
};

const networkVerdict = (rotation: RotationStamp, presenter: PresenterOrigin): OriginVerdict => {
  if (!presenter.web || rotation.net === null || presenter.net === null) return 'unknown';
  return rotation.net === presenter.net ? 'same' : 'different';
};

export function originVerdict(stamp: string | null | undefined, presenter: PresenterOrigin): OriginVerdict {
  const rotation = readStamp(stamp);
  if (!rotation) return 'unknown';
  if (presenter.holder) {
    if (rotation.proof === 'holder') return 'same';
    return rotation.proof === 'none' ? 'different' : 'unknown';
  }
  return rotation.proof === 'holder' ? 'unknown' : networkVerdict(rotation, presenter);
}

export function staleTokenResponse(params: {
  readonly verdict: OriginVerdict;
  readonly unversioned: boolean;
  readonly now: Date;
}): 'revoke' | 'soft' {
  if (params.verdict !== 'different') return 'soft';
  if (params.unversioned && params.now.getTime() < UNVERSIONED_TOKEN_WINDOW_CLOSES_AT.getTime()) return 'soft';
  return 'revoke';
}
