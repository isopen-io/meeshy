/**
 * LA FIN D'UN PARTAGE, PORTÉE À L'APPAREIL SUSPENDU (#19463).
 *
 * L'Activité en direct iOS, l'écran verrouillé et la notification en cours Android vivent app
 * suspendue : `location:share-ended` ne les atteint pas. Le relais signale chaque fin servie
 * (`SharedLocationRelayDeps.ended`, appelé là où la socket l'annonce et nulle part ailleurs) ;
 * ce module la pousse :
 *
 * - une poussée SILENCIEUSE au seul lecteur (type, émetteur, heure — rien de la position) ;
 * - `event: end` à chaque jeton d'Activité en direct que le lecteur a enregistré pour CE sujet,
 *   jeton aussitôt effacé.
 *
 * Et l'ARRIVÉE (#24881) : un lecteur EXACT enregistre le jeton de son Activité d'arrivée
 * (`shared-location-arrival`). Chaque arrivée servie qui change pousse `event: update` à ces
 * jetons-là seuls — l'heure et la distance que la socket lui sert déjà, aucune coordonnée ; une
 * arrivée qui disparaît (arrivé, ou précision baissée) les clôt et les efface.
 *
 * Les jetons vivent dans le cache STRICT du partage, une clé par lecteur, SCELLÉE et liée au
 * compte (aucun jeton en clair), échue avec la dernière échéance qu'elle porte, bornée à
 * `LIVE_ACTIVITY_TOKENS_PER_ACCOUNT_MAX`. Trois rédacteurs la récrivent (l'enregistrement, la fin,
 * l'arrivée) ; chacun par COMPARAISON-ÉCRITURE, pour qu'aucun n'en perde ni n'en ressuscite un jeton
 * (#25016). Un jeton qu'Apple dit mort à une mise à jour en sort aussitôt. On n'enregistre qu'un jeton de lecteur SERVI par le
 * partage courant du sujet : ce que le lecteur sait déjà, rien de plus. Une poussée ratée ne
 * lève jamais : la fin est déjà actée, et la socket comme le rattrapage restent la vérité.
 */
import {
  LIVE_ACTIVITY_TOKENS_PER_ACCOUNT_MAX,
  LOCATION_SHARE_ENDED_PUSH_TYPE,
  SHARED_LOCATION_ARRIVAL_UPDATE_MIN_INTERVAL_SECONDS,
  SHARED_LOCATION_ARRIVAL_URGENT_SHIFT_SECONDS,
  type LiveActivityTokenKind,
  type LiveActivityTokenRegistered,
  type LiveActivityTokenRegistration,
  type LocationShareEndedPushData,
  type SharedLocationArrivalLiveActivityState,
  type SharedLocationLiveActivityEndState,
  type SharedLocationLiveActivityUpdateOptions,
} from '@meeshy/shared/types/shared-location-live-activity';
import type { SharedLocationServedArrival } from '@meeshy/shared/types/shared-location';
import { hasValidSecretsKey, isSealedSecret, openSecret, sealSecret } from '../../utils/secret-at-rest';
import { RETIRING_TTL_SECONDS, type SharedLocationKv } from './sharedLocationKv';
import { servedSharedLocationReader, type SharedLocationArrivalSignal, type SharedLocationEndSignal, type SharedLocationRelayDeps } from './sharedLocationRelay';

export type { SharedLocationArrivalSignal } from './sharedLocationRelay';

export type LiveActivityApnsEnvironment = 'development' | 'production';

export type SharedLocationLiveActivityToken = {
  readonly kind: LiveActivityTokenKind;
  readonly subjectUserId: string;
  readonly token: string;
  readonly apnsEnvironment: LiveActivityApnsEnvironment;
  readonly expiresAt: string;
};

type LiveActivityPushTarget = { readonly token: string; readonly apnsEnvironment: LiveActivityApnsEnvironment };

/** Ce qu'Apple a dit du JETON visé : `tokenDead` seulement quand il est mort pour de bon (#25016). Rien : on ne sait pas. */
export type LiveActivityPushVerdict = { readonly tokenDead: boolean };

export type SharedLocationEndPush = {
  readonly silent: (readerId: string, data: LocationShareEndedPushData) => Promise<void>;
  readonly liveActivityEnd: (target: LiveActivityPushTarget, state: SharedLocationLiveActivityEndState) => Promise<void>;
  readonly liveActivityUpdate: (
    target: LiveActivityPushTarget,
    state: SharedLocationArrivalLiveActivityState,
    options: SharedLocationLiveActivityUpdateOptions,
  ) => Promise<LiveActivityPushVerdict | undefined>;
};

export type SharedLocationEndPushDeps = {
  readonly cache: SharedLocationKv;
  readonly push: SharedLocationEndPush;
  readonly now: () => number;
  readonly report?: (error: unknown) => void;
};

const keyOf = (readerId: string): string => `shared-location-la:{${readerId.toLowerCase()}}`;
/** La pierre tombale d'une purge (#25076), dans le même créneau `{id}` que la liste qu'elle garde. */
const purgedKeyOf = (readerId: string): string => `shared-location-la-purged:{${readerId.toLowerCase()}}`;
const contextOf = (readerId: string): string => `SharedLocation.liveActivity:${readerId.toLowerCase()}`;

const isEnvironment = (value: unknown): value is LiveActivityApnsEnvironment => value === 'development' || value === 'production';
const ARRIVAL: LiveActivityTokenKind = 'shared-location-arrival';
const kindOf = (value: unknown): LiveActivityTokenKind | null => (value === undefined || value === 'shared-location' ? 'shared-location' : value === ARRIVAL ? ARRIVAL : null);

function parseToken(value: unknown): SharedLocationLiveActivityToken | null {
  if (typeof value !== 'object' || value === null) return null;
  const { kind: rawKind, subjectUserId, token, apnsEnvironment, expiresAt } = value as Record<string, unknown>;
  const kind = kindOf(rawKind);
  if (kind === null || typeof subjectUserId !== 'string' || typeof token !== 'string' || !isEnvironment(apnsEnvironment)) return null;
  if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt))) return null;
  return { kind, subjectUserId, token, apnsEnvironment, expiresAt };
}

function openTokens(readerId: string, stored: string | null): readonly SharedLocationLiveActivityToken[] {
  if (stored === null || (hasValidSecretsKey() && !isSealedSecret(stored))) return [];
  try {
    const parsed: unknown = JSON.parse(openSecret(stored, contextOf(readerId)));
    const list = Array.isArray((parsed as { tokens?: unknown } | null)?.tokens) ? (parsed as { tokens: unknown[] }).tokens : [];
    return list.flatMap((entry) => parseToken(entry) ?? []);
  } catch {
    return [];
  }
}

const alive = (tokens: readonly SharedLocationLiveActivityToken[], now: number): readonly SharedLocationLiveActivityToken[] =>
  tokens.filter((token) => Date.parse(token.expiresAt) > now);

const sealedOf = (readerId: string, tokens: readonly SharedLocationLiveActivityToken[], now: number): { readonly value: string; readonly ttlSeconds: number } | null => {
  if (tokens.length === 0) return null;
  const last = Math.max(...tokens.map((token) => Date.parse(token.expiresAt)));
  return { value: sealSecret(JSON.stringify({ tokens }), contextOf(readerId)), ttlSeconds: Math.max(1, Math.ceil((last - now) / 1000)) };
};

/**
 * Sous la pierre tombale, la liste n'a plus de lecteur : si une purge a posé la pierre sans réussir à effacer (panne entre
 * les deux gestes), le premier qui la croise l'efface. Rien n'en est servi ni récrit.
 */
async function eraseUnderTombstone(cache: SharedLocationKv, key: string, stored: string | null): Promise<readonly SharedLocationLiveActivityToken[]> {
  if (stored !== null) await cache.del(key);
  return [];
}

/** Au-delà, un rédacteur que d'autres devancent à chaque relecture lève : jamais d'écriture aveugle. */
export const LIVE_ACTIVITY_TOKENS_SWAP_ATTEMPTS = 8;

const sameTokens = (a: readonly SharedLocationLiveActivityToken[], b: readonly SharedLocationLiveActivityToken[]): boolean =>
  a.length === b.length && a.every((token, index) => token === b[index]);

/**
 * Récrit la liste du lecteur par COMPARAISON-ÉCRITURE (#25016) : la liste scellée ne s'édite pas en place, donc on lit
 * la valeur rangée, on recalcule, et l'écriture n'aboutit que si personne n'a écrit entre-temps — sinon on relit. Rend
 * la liste VIVANTE sur laquelle le calcul gagnant a porté : ce qu'un appelant en retire est exactement ce qui est parti.
 * Une liste inchangée ne s'écrit pas. Un compte PURGÉ (#25076) n'a plus de liste : sa pierre tombale se lit avec elle, et
 * le script la vérifie encore au moment d'écrire — un rédacteur en vol pendant la purge n'y range rien.
 */
async function rewriteTokens(
  cache: SharedLocationKv,
  readerId: string,
  now: () => number,
  next: (tokens: readonly SharedLocationLiveActivityToken[]) => readonly SharedLocationLiveActivityToken[],
): Promise<readonly SharedLocationLiveActivityToken[]> {
  const key = keyOf(readerId);
  const barredBy = purgedKeyOf(readerId);
  for (let attempt = 0; attempt < LIVE_ACTIVITY_TOKENS_SWAP_ATTEMPTS; attempt += 1) {
    const [stored, purged] = await cache.mget([key, barredBy]);
    if (purged !== null) return eraseUnderTombstone(cache, key, stored);
    const at = now();
    const tokens = alive(openTokens(readerId, stored), at);
    const written = next(tokens);
    if (sameTokens(written, tokens) && (stored === null) === (tokens.length === 0)) return tokens;
    if (await cache.swap(key, stored, sealedOf(readerId, written, at), { barredBy })) return tokens;
  }
  throw new Error('shared location live activity tokens contended');
}

/** Les jetons vivants du lecteur ; aucun pour un compte purgé. */
export async function readSharedLocationLiveActivityTokens(cache: SharedLocationKv, readerId: string, now: number): Promise<readonly SharedLocationLiveActivityToken[]> {
  const key = keyOf(readerId);
  const [stored, purged] = await cache.mget([key, purgedKeyOf(readerId)]);
  if (purged !== null) return eraseUnderTombstone(cache, key, stored);
  return alive(openTokens(readerId, stored), now);
}

/**
 * Range le jeton d'un lecteur SERVI par le partage courant du sujet, jusqu'à son échéance ;
 * rend `null` (rien rangé) à qui ne l'est pas. Le même jeton réenregistré remplace l'ancien.
 * Rend aussi `null` quand le jeton n'est plus tenu juste après l'écriture : une purge du compte, une fin concurrente, ou
 * une éviction par la borne sous des enregistrements simultanés — l'appareil clôt alors son Activité.
 * Un jeton d'ARRIVÉE n'est rangé qu'au lecteur EXACT : aucun autre ne reçoit d'arrivée. Le
 * service est RELU après l'écriture, pour les deux sortes : une fin (#25016) ou une baisse de
 * précision publiée entre la lecture et l'écriture est partie vers un lecteur qui n'avait encore
 * aucun jeton, donc rien ne l'aurait clos — le jeton est retiré et l'appareil reçoit `null`, qui
 * clôt son Activité.
 */
export async function registerSharedLocationLiveActivityToken(
  deps: SharedLocationRelayDeps,
  input: { readonly readerId: string; readonly registration: LiveActivityTokenRegistration },
): Promise<LiveActivityTokenRegistered | null> {
  const { readerId, registration } = input;
  const subjectUserId = registration.subjectUserId.toLowerCase();
  if (subjectUserId === readerId.toLowerCase()) return null;
  const served = await servedSharedLocationReader(deps, subjectUserId, readerId);
  if (served === null || (registration.kind === ARRIVAL && served.precision !== 'exact')) return null;
  const { expiresAt } = served;
  const token = registration.token.toLowerCase();
  const entry: SharedLocationLiveActivityToken = { kind: registration.kind, subjectUserId, token, apnsEnvironment: registration.apnsEnvironment ?? 'production', expiresAt };
  const without = (tokens: readonly SharedLocationLiveActivityToken[]) => tokens.filter((kept) => kept.token !== token);
  await rewriteTokens(deps.cache, readerId, deps.now, (tokens) => [...without(tokens), entry].slice(-LIVE_ACTIVITY_TOKENS_PER_ACCOUNT_MAX));
  const held = (await readSharedLocationLiveActivityTokens(deps.cache, readerId, deps.now())).some((kept) => kept.token === token);
  if (!held) return null;
  const after = await servedSharedLocationReader(deps, subjectUserId, readerId);
  if (after === null || (registration.kind === ARRIVAL && after.precision !== 'exact')) {
    await rewriteTokens(deps.cache, readerId, deps.now, without);
    return null;
  }
  return { expiresAt };
}

/**
 * La purge du compte lecteur : ses jetons partent avec lui. La pierre tombale se pose AVANT l'effacement (#25076) : une
 * comparaison-écriture qui passe avant elle est effacée par le `del`, une qui passe après est refusée par le script.
 * Elle tient la durée du plus long partage, au-delà de laquelle aucun jeton servi ne vivrait de toute façon.
 */
export async function purgeSharedLocationLiveActivityTokens(cache: SharedLocationKv, accountId: string): Promise<void> {
  await cache.set(purgedKeyOf(accountId), '1', RETIRING_TTL_SECONDS);
  await cache.del(keyOf(accountId));
}

const quietly = async (deps: SharedLocationEndPushDeps, send: () => Promise<void>): Promise<void> => {
  try {
    await send();
  } catch (error) {
    deps.report?.(error);
  }
};

/** Pousse UNE fin servie : la silencieuse au lecteur, puis `end` à ses jetons pour ce sujet, effacés d'abord. */
export async function pushSharedLocationEnd(deps: SharedLocationEndPushDeps, end: SharedLocationEndSignal): Promise<void> {
  const data: LocationShareEndedPushData = { type: LOCATION_SHARE_ENDED_PUSH_TYPE, userId: end.emitterId, endedAt: end.endedAt };
  await quietly(deps, () => deps.push.silent(end.readerId, data));

  let ending: readonly SharedLocationLiveActivityToken[] = [];
  await quietly(deps, async () => {
    const subject = end.emitterId.toLowerCase();
    const before = await rewriteTokens(deps.cache, end.readerId, deps.now, (tokens) => tokens.filter((token) => token.subjectUserId !== subject));
    ending = before.filter((token) => token.subjectUserId === subject);
  });
  const state: SharedLocationLiveActivityEndState = { endedAt: end.endedAt };
  await Promise.all(ending.map((token) => quietly(deps, () => deps.push.liveActivityEnd({ token: token.token, apnsEnvironment: token.apnsEnvironment }, state))));
}

/** Le signal `ended` du relais : synchrone pour lui, la poussée part sans être attendue. */
export function sharedLocationEndPusherOf(deps: SharedLocationEndPushDeps): (end: SharedLocationEndSignal) => void {
  return (end) => {
    pushSharedLocationEnd(deps, end).catch((error: unknown) => deps.report?.(error));
  };
}

const unix = (iso: string): number => Math.floor(Date.parse(iso) / 1000);
const tickKeyOf = (readerId: string, subject: string): string => `shared-location-la-tick:{${readerId.toLowerCase()}}:${subject}`;
const shiftedEnough = (arrival: SharedLocationServedArrival, previous: SharedLocationServedArrival | null | undefined): boolean =>
  previous === null || previous === undefined || Math.abs(unix(arrival.arrivesAt) - unix(previous.arrivesAt)) >= SHARED_LOCATION_ARRIVAL_URGENT_SHIFT_SECONDS;
const sameArrival = (a: SharedLocationServedArrival, b: SharedLocationServedArrival | null | undefined): boolean =>
  b !== null && b !== undefined && a.arrivesAt === b.arrivesAt && a.remainingMeters === b.remainingMeters;

/**
 * Porte UNE arrivée servie aux Activités d'arrivée du lecteur pour ce sujet (#24881) : `update` si
 * elle a changé, `end` (jetons effacés d'abord) si elle a disparu. Les jetons du partage n'en
 * reçoivent rien. Une mise à jour non urgente (l'heure bouge de moins de deux minutes) part au plus
 * une fois par fenêtre et par (lecteur, sujet) : un émetteur en mouvement change la distance à
 * chaque relevé, et iOS bride une Activité qui reçoit trop. Une poussée ratée ne lève jamais.
 */
export async function pushSharedLocationArrival(deps: SharedLocationEndPushDeps, signal: SharedLocationArrivalSignal): Promise<void> {
  const { arrival, previous } = signal;
  if (arrival !== null && sameArrival(arrival, previous)) return;
  if (arrival === null && previous === null) return;
  const subject = signal.emitterId.toLowerCase();
  const isTarget = (token: SharedLocationLiveActivityToken): boolean => token.kind === ARRIVAL && token.subjectUserId === subject;

  const urgent = arrival !== null && shiftedEnough(arrival, previous);
  let targets: readonly SharedLocationLiveActivityToken[] = [];
  await quietly(deps, async () => {
    if (arrival === null) {
      targets = (await rewriteTokens(deps.cache, signal.readerId, deps.now, (tokens) => tokens.filter((token) => !isTarget(token)))).filter(isTarget);
      return;
    }
    const found = (await readSharedLocationLiveActivityTokens(deps.cache, signal.readerId, deps.now())).filter(isTarget);
    if (found.length === 0) return;
    const tick = tickKeyOf(signal.readerId, subject);
    if (!urgent && (await deps.cache.get(tick)) !== null) return;
    await deps.cache.set(tick, '1', SHARED_LOCATION_ARRIVAL_UPDATE_MIN_INTERVAL_SECONDS);
    targets = found;
  });
  if (arrival === null) {
    const state: SharedLocationLiveActivityEndState = { endedAt: new Date(deps.now()).toISOString() };
    await Promise.all(targets.map((token) => quietly(deps, () => deps.push.liveActivityEnd({ token: token.token, apnsEnvironment: token.apnsEnvironment }, state))));
    return;
  }
  const state: SharedLocationArrivalLiveActivityState = { arrivesAtUnix: unix(arrival.arrivesAt), remainingMeters: arrival.remainingMeters };
  const options: SharedLocationLiveActivityUpdateOptions = { staleAtUnix: unix(signal.expiresAt), timestampUnix: unix(signal.updatedAt), urgent };
  const dead: SharedLocationLiveActivityToken[] = [];
  await Promise.all(
    targets.map((token) =>
      quietly(deps, async () => {
        const verdict = await deps.push.liveActivityUpdate({ token: token.token, apnsEnvironment: token.apnsEnvironment }, state, options);
        if (verdict?.tokenDead === true) dead.push(token);
      }),
    ),
  );
  const refused = (token: SharedLocationLiveActivityToken): boolean =>
    dead.some((entry) => entry.token === token.token && entry.apnsEnvironment === token.apnsEnvironment && entry.kind === token.kind);
  if (dead.length > 0) await quietly(deps, () => rewriteTokens(deps.cache, signal.readerId, deps.now, (tokens) => tokens.filter((token) => !refused(token))).then(() => undefined));
}

/** Le signal `arrivalServed` du relais : synchrone pour lui, la poussée part sans être attendue. */
export function sharedLocationArrivalPusherOf(deps: SharedLocationEndPushDeps): (signal: SharedLocationArrivalSignal) => void {
  return (signal) => {
    pushSharedLocationArrival(deps, signal).catch((error: unknown) => deps.report?.(error));
  };
}
