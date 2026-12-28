import { isEngagementProgressPayload, type EngagementProgressPayload } from '@meeshy/shared/types/engagement';
import { resolveEngagementProgress, type EngagementProgress } from '@meeshy/shared/utils/engagement-progress';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import type { GameBlockV2 } from './game-v2';

import { mintBadgeImpact, type MintBadgeImpact } from '@/lib/view/game-mint';

import { unwrap } from './client';
import type { DataSource } from './config';
import { readGameBlock } from './game';
import { ENGAGEMENT_PROGRESS_QUERY_KEY, servedGameRevision } from './game-state-order';
import type { ApiResult, HttpTransport } from './http';

/**
 * LE PORT DE LA PROGRESSION (#5547) — `GET me.engagement`
 * (`services/gateway/src/routes/me/engagement.ts`, #5670) : compteurs par
 * axe, paliers déjà gravés, série et score de l'utilisateur AUTHENTIFIÉ.
 * Lecture seule, le verbe fait partie du contrat (`net/transport.ts`).
 *
 * LA CHARGE EST VALIDÉE À LA FRONTIÈRE, jamais crue sur parole : le transport
 * rend `envelope.data as T` sans regarder dedans (`http.ts`), donc un
 * déploiement de passerelle qui changerait la forme arriverait ici en
 * `unknown` déguisé. `isEngagementProgressPayload` (la garde écrite avec le
 * type, `@meeshy/shared/types/engagement`) refuse une charge malformée
 * ENTIÈRE — code `MALFORMED_PAYLOAD`, distinct d'une panne réseau — plutôt
 * que de peindre un niveau depuis un score en chaîne.
 *
 * `loadEngagementProgress` rend la progression RÉSOLUE (la loi partagée,
 * `resolveEngagementProgress`), depuis la source déclarée à la construction :
 * `'fixtures'` sert la fixture sans toucher au réseau — c'est ce qui laisse le
 * POC, ses captures et `bun test` sans passerelle ; `'gateway'` parle au
 * transport. Les deux fixtures (`engagement-fixture.ts`, `game-fixture.ts`)
 * s'importent dynamiquement, à l'intérieur de la branche `'fixtures'` — même
 * patron que `account-deletion.ts`/`affiliate-tokens.ts` — pour que
 * `check-gateway-build.mjs` (#5815, #9510) ne les trouve jamais dans le
 * morceau `engagement` d'un dist `VITE_DATA_SOURCE=gateway`.
 */
export const ENGAGEMENT_PROGRESS_PATH = meEndpoints.engagement;

export { ENGAGEMENT_PROGRESS_QUERY_KEY };

export async function fetchEngagementProgress(
  transport: HttpTransport,
  signal?: AbortSignal,
): Promise<ApiResult<EngagementProgressPayload>> {
  const result = await transport.request<unknown>({
    method: 'GET',
    path: ENGAGEMENT_PROGRESS_PATH,
    ...(signal !== undefined ? { signal } : {}),
  });
  if (!result.ok) return result;
  if (!isEngagementProgressPayload(result.data)) {
    return {
      ok: false,
      status: 502,
      error: 'La progression servie est illisible — forme inattendue',
      code: 'MALFORMED_PAYLOAD',
    };
  }
  return { ok: true, data: result.data };
}

/**
 * LA PROGRESSION ET, À CÔTÉ, LE JEU (#9383) — `game` est le bloc que la
 * passerelle sert depuis #9378, `mintBadgeLoss` les badges que la frappe
 * éteindrait (calculé sur les compteurs servis, avec le prix de CETTE frappe ;
 * absent quand le serveur ne sert pas les points par axe : inconnu n'est pas zéro).
 * Les deux sont ABSENTS (clé omise) devant un ancien serveur ou un bloc partiel :
 * l'écran actuel reste alors intact, il ne reçoit rien à moitié.
 */
export type EngagementWithGame = EngagementProgress & {
  readonly game?: GameBlockV2;
  readonly mintBadgeLoss?: number;
  /** Actions à refaire pour rallumer le badge le plus proche de ceux qu'une frappe éteindrait. */
  readonly mintBadgeRegain?: number;
  /** Le marqueur d'ordre de l'état du jeu (#10900) — absent devant une passerelle antérieure (`game-state-order.ts`). */
  readonly gameRevision?: number;
};

const withGame = (progress: EngagementProgress, game: GameBlockV2 | null, impact: MintBadgeImpact | null): EngagementWithGame =>
  game === null
    ? progress
    : { ...progress, game, ...(impact === null ? {} : { mintBadgeLoss: impact.lost, mintBadgeRegain: impact.regain }) };

export async function loadEngagementProgress(params: {
  readonly source: DataSource;
  readonly transport: HttpTransport;
  readonly signal?: AbortSignal;
}): Promise<ApiResult<EngagementWithGame>> {
  if (__FIXTURES__ && params.source === 'fixtures') {
    const { ENGAGEMENT_PROGRESS_FIXTURE } = await import('./engagement-fixture');
    /* Un gate qui mesure les débordements arme les valeurs LONGUES (`game-fixture-long.ts`, #9563). */
    const long = await import('./game-fixture-long');
    const armed = long.gameLongArmed();
    /* Un gate qui mesure la pastille de l'acte (#19761) fait avancer les actes à chaque envoi. */
    const acts = await import('./game-fixture-act-advance');
    const payload = armed ? long.ENGAGEMENT_LONG_FIXTURE : ENGAGEMENT_PROGRESS_FIXTURE;
    const game = armed ? long.gameBlockLongFixture() : acts.fixtureGameBlock();
    return {
      ok: true,
      data: withGame(resolveEngagementProgress(payload), game, mintBadgeImpact(payload.counters, game.mint.price)),
    };
  }
  const result = await fetchEngagementProgress(params.transport, params.signal);
  if (!result.ok) return result;
  const game = readGameBlock(Reflect.get(result.data, 'game'));
  const revision = servedGameRevision(result.data);
  const view = withGame(
    resolveEngagementProgress(result.data),
    game,
    game === null ? null : mintBadgeImpact(result.data.counters, game.mint.price),
  );
  return { ok: true, data: revision === undefined ? view : { ...view, gameRevision: revision } };
}

/**
 * **LA PROGRESSION EN MARGE D'UN ÉCRAN** (#26652) — la barre du joueur, les alertes photo et la bannière de ma fiche.
 * `game:updated` et la connexion du temps réel, sauf la première quand cette page vient de la lire, la font déjà relire ;
 * cinq minutes couvrent ce qui bouge avec l'HORLOGE (élan, série) et une socket muette. Les écrans Progression gardent la fraîcheur courte de l'application.
 */
const ENGAGEMENT_AMBIENT_STALE_TIME = 5 * 60_000;

export function ambientEngagementQueryOptions(deps: { readonly source: DataSource; readonly transport: HttpTransport }) {
  return {
    queryKey: ENGAGEMENT_PROGRESS_QUERY_KEY,
    staleTime: ENGAGEMENT_AMBIENT_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) =>
      unwrap(await loadEngagementProgress({ ...deps, ...(signal === undefined ? {} : { signal }) })),
  };
}

/**
 * LA FRAPPE D'UNE MEESH — `POST me.meeshMint` (#5743).
 *
 * `requestId` est fourni par l'APPELANT et porte l'idempotence : un double-tap,
 * un retry réseau ou une reprise d'onglet ne frappent qu'une fois. Il est donc
 * généré UNE fois par intention de frappe, pas une fois par requête — sans quoi
 * le retry deviendrait une seconde frappe, ce que l'identifiant est justement
 * là pour empêcher.
 */
export const MEESH_MINT_PATH = meEndpoints.meeshMint;

export type MeeshMintResult = {
  readonly status: 'minted' | 'already-minted' | 'insufficient';
  readonly balance?: number;
  readonly mintedLifetime?: number;
  /**
   * La réponse ÉTENDUE (#9378) : le numéro gravé, l'édition, le prix payé, la
   * Gloire gagnée et les niveaux avant et après. Absents d'un serveur antérieur
   * — l'écran retombe alors sur l'aperçu qu'il a montré avant le geste.
   */
  readonly number?: number;
  readonly edition?: 'silver' | 'gold' | 'prism';
  readonly price?: number;
  readonly gloryGained?: number;
  readonly levelBefore?: number;
  readonly levelAfter?: number;
  /** Le marqueur d'ordre de l'état du jeu APRÈS la frappe (#10900) : toute lecture partie avant elle porte un marqueur plus petit. */
  readonly gameRevision?: number;
};

/**
 * `maxPrice` (#10903) : le prix que l'écran a MONTRÉ. Si le prix rejugé par la passerelle le dépasse, elle refuse en
 * 409 `PRICE_CHANGED` sans rien débiter — jamais un débit que l'utilisateur n'a pas vu.
 */
export async function mintMeesh(
  transport: HttpTransport,
  requestId: string,
  options: { readonly maxPrice?: number; readonly signal?: AbortSignal } = {},
): Promise<ApiResult<MeeshMintResult>> {
  return transport.request<MeeshMintResult>({
    method: 'POST',
    path: MEESH_MINT_PATH,
    body: options.maxPrice === undefined ? { requestId } : { requestId, maxPrice: options.maxPrice },
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
  });
}
