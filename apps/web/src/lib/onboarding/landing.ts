import type { QueryClient } from '@tanstack/react-query';

import type { DataSource } from '@/lib/api/config';
import { ONBOARDING_QUERY_KEY, onboardingStaleTime, type OnboardingState } from '@/lib/api/onboarding';
import type { SessionState } from '@/lib/api/session';

import { takeOnboardingWaiver } from './landing-waiver';

/**
 * **L'ACCUEIL POST-INSCRIPTION SE PROPOSE À L'ARRIVÉE, UNE FOIS** (#7729).
 *
 * Une session qui s'ouvre — connexion, inscription vérifiée, lien magique —
 * atterrit sur l'accueil (`/`). C'est LÀ, et seulement là, que le parcours se
 * propose : un lien profond (une invitation `/chat/…`, un fil nommé, une
 * story) mène où il promet, jamais dans un détour. Le serveur tranche
 * l'éligibilité (compte neuf, non fini, moins de sept jours) ; ce module ne
 * fait que lire sa réponse, en cache d'abord TANT QU'IL EST FRAIS.
 *
 * **Une fois par lancement et par compte** : « Plus tard » ou le bouton retour
 * doivent pouvoir sortir du parcours sans qu'il revienne à la navigation
 * suivante — un parcours qui revient est une porte, et le produit l'interdit
 * (§ 5, « il n'existe pas d'écran bloquant »). La reprise se fait au lancement
 * suivant, à la première étape manquante.
 *
 * **Jamais en fixtures** — même doctrine que `resolveRouteAccess` : le POC et
 * ses captures ne sont pas détournés de l'écran qu'ils visent. La route
 * `/onboarding` reste ouverte pour la recette.
 */

export const ONBOARDING_PATH = '/onboarding';

export type LandingInput = {
  readonly source: DataSource;
  readonly sessionStatus: SessionState['status'];
  readonly routeKey: string;
};

const isLandingMoment = (input: LandingInput): boolean =>
  input.source === 'gateway' && input.sessionStatus === 'authenticated' && input.routeKey === 'list';

const isOpenJourney = (state: OnboardingState | undefined): boolean =>
  state !== undefined && state.eligible && state.completedAt === null;

export function shouldOfferOnboarding(input: LandingInput & { readonly state: OnboardingState | undefined }): boolean {
  return isLandingMoment(input) && isOpenJourney(input.state);
}

export type OnboardingLandingDeps = {
  readonly queryClient: QueryClient;
  readonly load: () => Promise<OnboardingState>;
  readonly navigate: (path: string) => void;
  /** Encore sur l'accueil ? La réponse peut mettre une minute à venir quand la passerelle redémarre (#26657). */
  readonly stillHome: () => boolean;
};

export type OnboardingLanding = {
  offer(input: LandingInput & { readonly viewerId: string | null }): Promise<void>;
};

export function createOnboardingLanding(deps: OnboardingLandingDeps): OnboardingLanding {
  const decided = new Set<string>();

  /* `fetchQuery` et sa fraîcheur, jamais `getQueryData` : le cache de
     requêtes est PERSISTÉ, un état vieux d'une heure (un parcours fini depuis
     sur iOS, un compte passé les sept jours) proposerait sinon un parcours
     clos. Frais ou TERMINÉ, il décide sans réseau ; périmé, le serveur relu tranche. */
  const stateOf = async (): Promise<OnboardingState | undefined> => {
    try {
      return await deps.queryClient.fetchQuery({ queryKey: ONBOARDING_QUERY_KEY, queryFn: deps.load, staleTime: onboardingStaleTime });
    } catch {
      return undefined;
    }
  };

  return {
    offer: async (input) => {
      if (input.viewerId === null || decided.has(input.viewerId)) return;
      if (!isLandingMoment(input)) return;
      if (takeOnboardingWaiver()) {
        decided.add(input.viewerId);
        return;
      }
      const state = await stateOf();
      if (state === undefined || decided.has(input.viewerId) || !deps.stillHome()) return;
      decided.add(input.viewerId);
      if (shouldOfferOnboarding({ ...input, state })) deps.navigate(ONBOARDING_PATH);
    },
  };
}
