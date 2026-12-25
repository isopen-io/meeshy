import { createStore, type StoreApi } from 'zustand/vanilla';

import {
  conversationTranslationOfferStep,
  type ConversationTranslationOfferEvent,
  type ConversationTranslationOfferInput,
  type ConversationTranslationOfferState,
} from '@meeshy/shared/utils/conversation-translation-offer';
import type { ConversationTranslationDisplay } from '@meeshy/shared/utils/translation-display';

/**
 * UNE VISITE DU FIL, ET SON OFFRE DE TOUT TRADUIRE (#26427) — ce que la loi partagée laisse à l'hôte : les suites
 * distinctes traduites d'un geste, la mémoire de la conversation, l'horloge. Chaque geste passe par
 * `conversationTranslationOfferStep` ; ce qu'elle rend s'applique tel quel.
 *
 * L'offre n'est proposée que si une bande est à l'écran pour la montrer (`attach`) : barre repliée, fil en lecture
 * seule ou sélection en cours, l'occasion passe sans être consommée.
 */
export type ConversationOfferPort = {
  readonly state: StoreApi<ConversationTranslationOfferState>;
  /** Une bande sait montrer l'offre, jusqu'à l'appel de ce qui est rendu. */
  readonly attach: () => () => void;
  readonly activate: () => void;
  readonly undo: () => void;
  readonly typed: () => void;
  readonly sent: () => void;
  readonly close: () => void;
};

type Settings = Pick<ConversationTranslationOfferInput, 'conversationDisplay' | 'accountDisplay'>;

export type ConversationOfferVisit = {
  readonly port: ConversationOfferPort;
  /** Un geste vient de traduire tout ou partie de cette suite, dite par ses messages. */
  readonly translated: (gesture: Settings & Pick<ConversationTranslationOfferInput, 'engine'> & { readonly suite: readonly string[] }) => void;
  readonly settingsChanged: (settings: Settings) => void;
  readonly leave: () => void;
};

const scheduled = (run: () => void, delay: number): (() => void) => {
  const timer = setTimeout(run, delay);
  return () => clearTimeout(timer);
};

export function openConversationOfferVisit({
  wasShown,
  remember,
  write,
  now = Date.now,
  schedule = scheduled,
}: {
  readonly wasShown: () => boolean;
  readonly remember: () => void;
  /** Écrit le réglage de la conversation ; `false` quand il a été refusé et défait. */
  readonly write: (display: ConversationTranslationDisplay) => Promise<boolean>;
  readonly now?: () => number;
  readonly schedule?: (run: () => void, delay: number) => () => void;
}): ConversationOfferVisit {
  const state = createStore<ConversationTranslationOfferState>(() => ({ kind: 'none' }));
  const suites = new Map<string, number>();
  let count = 0;
  let bands = 0;
  let cancelTick: () => void = () => undefined;

  const apply = (event: ConversationTranslationOfferEvent): void => {
    const step = conversationTranslationOfferStep(state.getState(), event);
    state.setState(step.state, true);
    cancelTick();
    if (step.state.kind === 'confirmation') cancelTick = schedule(() => apply({ kind: 'tick', at: now() }), Math.max(0, step.state.until - now()));
    if (step.marksShown) remember();
    if (step.write === null) return;
    void write(step.write).then((kept) => {
      if (!kept) apply({ kind: 'closed' });
    });
  };

  /** Une suite s'allonge quand l'historique arrive : la même tant qu'un de ses messages est déjà compté. */
  const countSuite = (suite: readonly string[]): void => {
    const known = suite.map((id) => suites.get(id)).find((rank) => rank !== undefined);
    if (known === undefined) count += 1;
    suite.forEach((id) => suites.set(id, known ?? count));
  };

  return {
    port: {
      state,
      attach: () => {
        bands += 1;
        return () => void (bands -= 1);
      },
      activate: () => apply({ kind: 'activate', at: now() }),
      undo: () => apply({ kind: 'undo', at: now() }),
      typed: () => apply({ kind: 'typed' }),
      sent: () => apply({ kind: 'sent' }),
      close: () => apply({ kind: 'closed' }),
    },
    translated: ({ suite, ...rest }) => {
      countSuite(suite);
      if (bands > 0) apply({ kind: 'suite-translated', translatedSuites: count, wasShown: wasShown(), ...rest });
    },
    settingsChanged: (settings) => apply({ kind: 'settings-changed', ...settings }),
    leave: () => {
      suites.clear();
      count = 0;
      apply({ kind: 'left' });
    },
  };
}
