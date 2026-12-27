import * as z from 'zod/mini';

import type { OnboardingPatchBody, OnboardingState, OnboardingStepId } from '@meeshy/shared/types/onboarding';
import * as meEndpoints from '@meeshy/shared/api/endpoints/me';

import { capabilitiesHeaders } from './capabilities';
import { unwrap } from './client';
import type { DataSource } from './config';
import type { ApiResult, HttpTransport } from './http';
import { unreadableFailure } from './link-failure';

/**
 * **LE PORT DE L'ACCUEIL POST-INSCRIPTION** (#7729) — `GET`/`PATCH
 * me.onboarding` (`services/gateway/src/routes/me/onboarding.ts`).
 *
 * La FORME est celle de `packages/shared/types/onboarding.ts` : les TYPES en
 * viennent (`import type`, effacé à la compilation), le DÉCODEUR est écrit en
 * `zod/mini` parce que le schéma partagé tire `zod` entier dans le chunk qui
 * l'importe (D-14, chaque kilo-octet se paie sur la 3G visée). La jumelle ne
 * peut pas diverger en silence : `Served` est contraint, à la compilation,
 * de produire EXACTEMENT `OnboardingState` (`sameShape` plus bas).
 *
 * **Strict aux frontières** : une clé de plus sur une suggestion (une
 * présence qui voyagerait à côté) ou un régime protégé servi avec une
 * visibilité publique rendent la charge ILLISIBLE — jamais une valeur
 * devinée. Le cache de requêtes est persisté (`query-client.ts`) : ce qui
 * entre ici survit à la session.
 *
 * **Une étape inconnue de CE client est IGNORÉE** (#9928, D-182) : elle ne
 * révèle rien, et la refuser rendait tout l'accueil illisible au premier
 * serveur qui ajoute une étape — l'ancien client cassait contre le nouveau
 * serveur, ce que la rétrocompatibilité interdit.
 */

export const ONBOARDING_QUERY_KEY = ['me', 'onboarding'] as const;

export type OnboardingDeps = { readonly source: DataSource; readonly transport: HttpTransport };

const PATH = meEndpoints.onboarding;

/* Les types de l'accueil sont ceux du contrat partagé (#9927 : l'étape `age`
   et `viewerWriteRestriction` y sont déclarées) ; ils passent par ce module
   pour que l'écran n'importe qu'un seul port. `import type` : rien ne pèse. */
export type { OnboardingPatchBody, OnboardingState, OnboardingStepId } from '@meeshy/shared/types/onboarding';

/** L'ordre d'AFFICHAGE du parcours — les identifiants de `ONBOARDING_STEP_IDS`
 * (shared), lus sans importer `zod` : l'âge juste après les langues, avant
 * Meeshy Global, dont il dit si le salut peut y partir ; « Montre-toi »
 * (`profile`, #17237) juste après le courriel et avant Global — le serveur la
 * range en dernier dans son tableau, l'ordre montré est celui du client.
 * `satisfies` + `ExhaustiveSteps` le tiennent complet. */
export const ONBOARDING_STEPS = ['languages', 'age', 'email', 'profile', 'global', 'story', 'friends', 'notifications'] as const satisfies readonly OnboardingStepId[];

/** Les étapes dont la vue clôt le parcours — `ONBOARDING_COMPLETION_STEP_IDS`
 * (shared) : `email`, proposée au seul courriel non vérifié, n'en est pas. */
export const ONBOARDING_COMPLETION_STEPS = ['languages', 'global', 'story', 'friends', 'notifications'] as const satisfies readonly OnboardingStepId[];

type ExhaustiveSteps = [OnboardingStepId] extends [(typeof ONBOARDING_STEPS)[number]] ? true : never;
const stepsAreExhaustive: ExhaustiveSteps = true;
void stepsAreExhaustive;

const Suggestion = z.strictObject({
  id: z.string(),
  username: z.string(),
  displayName: z.string(),
  avatarUrl: z.nullable(z.string()),
  languages: z.array(z.string()),
});

const Count = z.number().check(z.int(), z.minimum(0));

const StepRewards = z.strictObject({ global: Count, story: Count, friendship: Count });

const isKnownStep = (id: string): id is OnboardingStepId => (ONBOARDING_STEPS as readonly string[]).includes(id);

/** Les étapes que ce client connaît, dans l'ordre servi ; les autres tombent. */
const Steps = z.pipe(
  z.array(z.string()),
  z.transform((ids: string[]) => ids.filter(isKnownStep)),
);

const Served = z.strictObject({
  eligible: z.boolean(),
  completedAt: z.nullable(z.string()),
  seenSteps: Steps,
  prefilledSteps: Steps,
  globalConversationId: z.nullable(z.string()),
  protectedRegime: z.boolean(),
  storyDefaultVisibility: z.enum(['public', 'friends']),
  suggestions: z.array(Suggestion).check(z.maxLength(6)),
  emailVerified: z.optional(z.boolean()),
  canPublishStory: z.optional(z.boolean()),
  pendingFriendRequests: z.optional(Count),
  stepRewards: z.optional(StepRewards),
  viewerWriteRestriction: z.optional(z.nullable(z.literal('minor-global'))),
});

type SameShape<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;
const sameShape: SameShape<z.infer<typeof Served>, OnboardingState> = true;
void sameShape;

export function decodeOnboardingState(raw: unknown): OnboardingState | null {
  const parsed = Served.safeParse(raw);
  if (!parsed.success) return null;
  if (parsed.data.protectedRegime && parsed.data.storyDefaultVisibility !== 'friends') return null;
  return parsed.data;
}

const decoded = (result: ApiResult<unknown>): ApiResult<OnboardingState> => {
  if (!result.ok) return result;
  const state = decodeOnboardingState(result.data);
  return state === null ? unreadableFailure('Accueil') : { ok: true, data: state };
};

const withSignal = (signal: AbortSignal | undefined) => (signal === undefined ? {} : { signal });

export async function loadOnboarding(deps: OnboardingDeps & { readonly signal?: AbortSignal }): Promise<ApiResult<OnboardingState>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixtureOnboarding } = await import('./fixtures-onboarding');
    return { ok: true, data: fixtureOnboarding() };
  }
  return decoded(await deps.transport.request<unknown>({ method: 'GET', path: PATH, headers: capabilitiesHeaders(), ...withSignal(deps.signal) }));
}

export async function patchOnboarding(deps: OnboardingDeps, body: OnboardingPatchBody): Promise<ApiResult<OnboardingState>> {
  if (__FIXTURES__ && deps.source === 'fixtures') {
    const { fixturePatchOnboarding } = await import('./fixtures-onboarding');
    return { ok: true, data: fixturePatchOnboarding(body) };
  }
  return decoded(await deps.transport.request<unknown>({ method: 'PATCH', path: PATH, body, headers: capabilitiesHeaders() }));
}

/**
 * **CINQ MINUTES DE FRAÎCHEUR** — l'état n'a qu'un auteur, assis devant
 * l'écran, et chaque geste du parcours écrit le cache avec la valeur SERVIE
 * (`onboarding-actions.ts`). Ce qui peut changer ailleurs (une story publiée
 * depuis un autre appareil pré-coche l'étape) arrive à la relecture suivante.
 */
export const ONBOARDING_STALE_TIME = 5 * 60_000;

type HeldOnboarding = { readonly state: { readonly data?: OnboardingState | undefined; readonly dataUpdatedAt: number } };

const isOver = (query: HeldOnboarding): boolean => (query.state.data?.completedAt ?? null) !== null;

/** Un parcours TERMINÉ ne bouge plus (#26652) : il ne se relit jamais. */
export const onboardingStaleTime = (query: HeldOnboarding): number => (isOver(query) ? Infinity : ONBOARDING_STALE_TIME);

/** Le temps de passer de l'atterrissage, qui vient de lire l'état, à l'écran du parcours. */
const JUST_READ_MS = 10_000;

/**
 * L'ÉCRAN RELIT À CHAQUE OUVERTURE (#7910) — ce qui avance le parcours ailleurs (une demande acceptée, l'adresse
 * vérifiée) doit rattraper la carte sans attendre cinq minutes. Sauf si l'état vient d'être lu, ou si le parcours est fini.
 */
export const rereadsOnboardingOnMount = (query: HeldOnboarding): boolean | 'always' =>
  isOver(query) || Date.now() - query.state.dataUpdatedAt < JUST_READ_MS ? false : 'always';

export function onboardingQueryOptions(deps: OnboardingDeps) {
  return {
    queryKey: ONBOARDING_QUERY_KEY,
    staleTime: ONBOARDING_STALE_TIME,
    queryFn: async ({ signal }: { readonly signal?: AbortSignal }) => unwrap(await loadOnboarding({ ...deps, ...withSignal(signal) })),
  };
}
