/**
 * LA PURGE D'UN COMPTE NE LAISSE AUCUN JETON D'ACTIVITÉ, MÊME RANGÉ PAR UN ENREGISTREMENT EN VOL (#25076).
 *
 * La purge effaçait la liste `shared-location-la:{lecteur}` d'un `del`. Un enregistrement qui avait lu le service
 * avant elle relisait ensuite une clé ABSENTE, et sa comparaison-écriture y rangeait `[jeton]` : un jeton neuf,
 * scellé sous le contexte d'un compte qui n'existe plus, survivait à la purge. La purge pose désormais une PIERRE
 * TOMBALE dans le même créneau `{id}` avant d'effacer, et la comparaison-écriture la refuse dans le même script.
 *
 * Et une valeur rangée ILLISIBLE alors que la clé de scellement est valide (en clair, ou scellée sous une ancienne
 * clé) n'est jamais servie : elle se lit vide, et la prochaine écriture la remplace par une valeur scellée.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { createCipheriv, randomBytes } from 'crypto';
import { startSharedLocation } from '../../../../services/sharedLocation/sharedLocationRelay';
import {
  purgeSharedLocationLiveActivityTokens,
  pushSharedLocationEnd,
  readSharedLocationLiveActivityTokens,
  registerSharedLocationLiveActivityToken,
  type SharedLocationEndPush,
} from '../../../../services/sharedLocation/sharedLocationLiveActivity';
import { isSealedSecret } from '../../../../utils/secret-at-rest';
import { AMI, EMETTEUR, monde, PARIS, PROCHE } from '../../../helpers/shared-location-relay-world';

const JETON_ARRIVEE = 'ab'.repeat(40);
const JETON_PARTAGE = 'cd'.repeat(40);
const JETON_ILLISIBLE = 'ef'.repeat(40);
const CLE_AMI = `shared-location-la:{${AMI}}`;
const CLE_PROCHE = `shared-location-la:{${PROCHE}}`;
const CLE_SCELLEMENT = 'a2tra2tra2tra2tra2tra2tra2tra2tra2tra2tra2s=';
const ANCIENNE_CLE = 'bGxsbGxsbGxsbGxsbGxsbGxsbGxsbGxsbGxsbGxsbGw=';
const EN_ROUTE = { ...PARIS, arrival: { etaSeconds: 12 * 60, remainingMeters: 2_437 } } as const;

async function demarre() {
  const m = monde();
  await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }, { userId: PROCHE, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
  await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location-arrival', subjectUserId: EMETTEUR, token: JETON_ARRIVEE } });
  return m;
}

/** La prochaine comparaison-écriture de la liste d'AMI attend `relacher()` : la latence d'un enregistrement en vol. */
function magasinEnCourse(m: ReturnType<typeof monde>) {
  const cache = m.deps.cache;
  let relacher = (): void => undefined;
  let signalerAtteinte = (): void => undefined;
  let armee = true;
  const atteinte = new Promise<void>((resolve) => {
    signalerAtteinte = resolve;
  });
  const enCourse = new Proxy(cache, {
    get: (target, prop) => {
      const original = Reflect.get(target, prop) as unknown;
      if (prop !== 'swap' || typeof original !== 'function') return original;
      return async (...args: unknown[]) => {
        if (armee && args[0] === CLE_AMI) {
          armee = false;
          const attente = new Promise<void>((resolve) => {
            relacher = resolve;
          });
          signalerAtteinte();
          await attente;
        }
        return (original as (...a: unknown[]) => Promise<unknown>).apply(target, args);
      };
    },
  }) as typeof cache;
  return { cache: enCourse, atteinte, relacher: () => relacher() };
}

const jetonsDe = async (m: ReturnType<typeof monde>, lecteur: string) => (await readSharedLocationLiveActivityTokens(m.deps.cache, lecteur, m.deps.now())).map((t) => t.token);

describe('la purge d\'un compte lecteur et ses jetons d\'Activité', () => {
  it('un enregistrement en vol pendant la purge ne range AUCUN jeton, et l\'appareil reçoit `null`', async () => {
    const m = await demarre();
    const course = magasinEnCourse(m);

    const enregistrement = registerSharedLocationLiveActivityToken({ ...m.deps, cache: course.cache }, {
      readerId: AMI,
      registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE },
    });
    await course.atteinte;
    await purgeSharedLocationLiveActivityTokens(m.deps.cache, AMI);
    course.relacher();

    expect(await enregistrement).toBeNull();
    expect(await m.deps.cache.get(CLE_AMI)).toBeNull();
    expect(await jetonsDe(m, AMI)).toEqual([]);
  });

  it('après la purge, un enregistrement du compte purgé ne range rien', async () => {
    const m = await demarre();
    await purgeSharedLocationLiveActivityTokens(m.deps.cache, AMI);

    const rendu = await registerSharedLocationLiveActivityToken(m.deps, {
      readerId: AMI,
      registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE },
    });

    expect(rendu).toBeNull();
    expect(await m.deps.cache.get(CLE_AMI)).toBeNull();
  });

  it('une purge dont l\'effacement échoue après la pierre : rien n\'est servi, et le premier qui croise la pierre efface la liste', async () => {
    const m = await demarre();
    const effacementEnPanne = new Proxy(m.deps.cache, {
      get: (target, prop) => (prop === 'del' ? async () => Promise.reject(new Error('redis injoignable')) : Reflect.get(target, prop)),
    }) as typeof m.deps.cache;
    await expect(purgeSharedLocationLiveActivityTokens(effacementEnPanne, AMI)).rejects.toThrow('redis injoignable');
    expect(await m.deps.cache.get(CLE_AMI)).not.toBeNull();

    expect(await jetonsDe(m, AMI)).toEqual([]);
    const { push, fins } = pousseur();
    await pushSharedLocationEnd({ cache: m.deps.cache, push, now: m.deps.now }, { readerId: AMI, emitterId: EMETTEUR, endedAt: new Date(m.deps.now()).toISOString() });
    expect(fins).toEqual([]);
    expect(await m.deps.cache.get(CLE_AMI)).toBeNull();
  });

  it('la purge d\'un compte ne touche pas aux jetons d\'un autre lecteur', async () => {
    const m = await demarre();
    await registerSharedLocationLiveActivityToken(m.deps, { readerId: PROCHE, registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE } });
    await purgeSharedLocationLiveActivityTokens(m.deps.cache, AMI);

    expect(await jetonsDe(m, PROCHE)).toEqual([JETON_PARTAGE]);
    expect(await m.deps.cache.get(CLE_PROCHE)).not.toBeNull();
  });
});

function avecCle<T>(cle: string, corps: () => Promise<T>): Promise<T> {
  const avant = process.env.SECRETS_AT_REST_KEY;
  process.env.SECRETS_AT_REST_KEY = cle;
  return corps().finally(() => {
    if (avant === undefined) delete process.env.SECRETS_AT_REST_KEY;
    else process.env.SECRETS_AT_REST_KEY = avant;
  });
}

/** Le format scellé `v1:nonce:tag:données` sous une clé donnée — celle d'avant une rotation. */
function scelleSous(cle: string, clair: string, contexte: string): string {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(cle, 'base64'), nonce, { authTagLength: 16 });
  cipher.setAAD(Buffer.from(contexte, 'utf8'));
  const donnees = Buffer.concat([cipher.update(clair, 'utf8'), cipher.final()]);
  return ['v1', nonce.toString('base64'), cipher.getAuthTag().toString('base64'), donnees.toString('base64')].join(':');
}

const listeEnClair = (m: ReturnType<typeof monde>) =>
  JSON.stringify({ tokens: [{ kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_ILLISIBLE, apnsEnvironment: 'production', expiresAt: new Date(m.deps.now() + 3_600_000).toISOString() }] });

function pousseur() {
  const fins: string[] = [];
  const push: SharedLocationEndPush = {
    silent: async () => undefined,
    liveActivityEnd: async (target) => {
      fins.push(target.token);
    },
    liveActivityUpdate: async () => undefined,
  };
  return { push, fins };
}

describe('une valeur rangée illisible, avec une clé de scellement valide', () => {
  const illisibles: readonly (readonly [string, (m: ReturnType<typeof monde>) => string])[] = [
    ['en clair', (m) => listeEnClair(m)],
    ['scellée sous une ancienne clé', (m) => scelleSous(ANCIENNE_CLE, listeEnClair(m), `SharedLocation.liveActivity:${AMI}`)],
  ];

  it.each(illisibles)('%s : elle n\'est jamais servie, et l\'enregistrement suivant la remplace par une valeur scellée', (_cas, valeur) =>
    avecCle(CLE_SCELLEMENT, async () => {
      const m = monde();
      await startSharedLocation(m.deps, EMETTEUR, { recipients: [{ userId: AMI, precision: 'exact' }], durationMinutes: 60, position: EN_ROUTE });
      await m.deps.cache.set(CLE_AMI, valeur(m), 3600);

      expect(await jetonsDe(m, AMI)).toEqual([]);
      const { push, fins } = pousseur();
      await pushSharedLocationEnd({ cache: m.deps.cache, push, now: m.deps.now }, { readerId: AMI, emitterId: EMETTEUR, endedAt: new Date(m.deps.now()).toISOString() });
      expect(fins).toEqual([]);

      await registerSharedLocationLiveActivityToken(m.deps, { readerId: AMI, registration: { kind: 'shared-location', subjectUserId: EMETTEUR, token: JETON_PARTAGE } });
      const rangee = await m.deps.cache.get(CLE_AMI);
      expect(rangee).not.toBeNull();
      expect(isSealedSecret(rangee ?? '')).toBe(true);
      expect(rangee).not.toContain(JETON_ILLISIBLE);
      expect(await jetonsDe(m, AMI)).toEqual([JETON_PARTAGE]);
    }),
  );
});
