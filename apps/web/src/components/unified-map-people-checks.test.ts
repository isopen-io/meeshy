import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult, HttpRequest, HttpTransport } from '@/lib/api/http';
import type { RelationCheckAskOutcome } from '@/lib/api/relation-check';
import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { cardHandlers, checkNotice } from './unified-map-people';

/**
 * « TU VAS BIEN ? » ET « DISPO POUR UN APPEL ? » DEPUIS LE ⋯ DE LA PLAQUE (#25271, iso `RelationCheckGestures.ask`
 * d'iOS #25269) : la demande part vers la personne de la fiche, et un toast dit son issue — « déjà demandé » compris,
 * qui n'est pas un échec.
 */

const PEER = '65a1b2c3d4e5f60718293a4b';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadCirclesCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const location = (): SharedLocation =>
  ({ userId: PEER, latitude: 48.86, longitude: 2.33, precision: 'exact', radiusMeters: 0, updatedAt: '2026-12-21T14:58:00Z', expiresAt: '2026-12-21T16:00:00Z' });

function gateway(reply: ApiResult<unknown>) {
  const calls: HttpRequest[] = [];
  const transport = {
    request: async <T,>(request: HttpRequest) => {
      calls.push(request);
      return reply as ApiResult<T>;
    },
  } as unknown as HttpTransport;
  return { deps: { source: 'gateway' as const, transport }, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const handlersWith = (reply: ApiResult<unknown>) => {
  const { deps, calls } = gateway(reply);
  const said: string[] = [];
  const handlers = cardHandlers({
    language: 'fr',
    location: location(),
    name: 'Awa',
    avatar: undefined,
    deps,
    talkie: undefined,
    announce: (text) => said.push(text),
    onBring: () => undefined,
    onShareMine: () => undefined,
    onAuthorizeLocation: () => undefined,
    onStep: () => undefined,
    onDismiss: () => undefined,
  });
  return { handlers, calls, said };
};

describe('la demande part vers la personne de la fiche', () => {
  test('« Tu vas bien ? » : `wellbeing`, puis « Demande envoyée à Awa »', async () => {
    const { handlers, calls, said } = handlersWith({ ok: true, data: { askId: '0123456789abcdef0123456789abcdef', kind: 'wellbeing', askedAt: '2026-12-21T15:00:00Z' } } as ApiResult<unknown>);
    handlers.onOverflow('askWellbeing');
    await settle();
    expect(calls).toEqual([{ method: 'POST', path: `/api/v1/relations/${PEER}/check/ask`, body: { kind: 'wellbeing' } }]);
    expect(said).toEqual(['Demande envoyée à Awa']);
  });

  test('« Dispo pour un appel ? » : `call` ; déjà demandé se dit, sans échec', async () => {
    const { handlers, calls, said } = handlersWith({ ok: false, status: 429, code: 'RELATION_CHECK_TOO_SOON', error: 'trop tôt' } as unknown as ApiResult<unknown>);
    handlers.onOverflow('askCall');
    await settle();
    expect(calls.map((call) => call.body)).toEqual([{ kind: 'call' }]);
    expect(said).toEqual(['Déjà demandé il y a moins de 10 minutes']);
  });
});

describe('le toast dit chaque issue par son nom', () => {
  const said = (outcome: RelationCheckAskOutcome) => checkNotice('fr', outcome, 'Awa');
  test('chaque issue a sa phrase', () => {
    expect(said('sent')).toBe('Demande envoyée à Awa');
    expect(said('too-soon')).toBe('Déjà demandé il y a moins de 10 minutes');
    expect(said('forbidden')).toBe('Demande impossible avec cette personne');
    expect(said('unavailable')).toBe('Demande indisponible pour le moment.');
    expect(said('offline')).toBe('Hors ligne : réessayez au retour du réseau.');
    expect(said('failed')).toBe('Demande non envoyée, réessayez.');
  });
});
