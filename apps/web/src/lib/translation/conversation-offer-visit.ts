import {
  conversationTranslationOfferStep,
  type ConversationTranslationOfferEvent,
} from '@meeshy/shared/utils/conversation-translation-offer';
import type { ConversationTranslationDisplay } from '@meeshy/shared/utils/translation-display';

import type { ConversationOffer, ConversationOfferVisit } from './conversation-offer-port';

const scheduled = (run: () => void, delay: number): (() => void) => {
  const timer = setTimeout(run, delay);
  return () => clearTimeout(timer);
};

/**
 * UNE VISITE DU FIL, ET SON OFFRE DE TOUT TRADUIRE (#26427) — ce que la loi partagée laisse à l'hôte : les suites
 * distinctes traduites d'un geste, la mémoire de la conversation, l'horloge. Chaque geste passe par
 * `conversationTranslationOfferStep` ; ce qu'elle rend s'applique tel quel.
 *
 * L'offre n'est proposée que si une bande est à l'écran pour la montrer (`hasBand`) : barre repliée ou mise de côté,
 * l'occasion passe sans être consommée. Sans composeur (sélection en cours), l'hôte la redit quand il revient.
 */
export function openConversationOfferVisit({
  state,
  hasBand,
  wasShown,
  remember,
  write,
  now = Date.now,
  schedule = scheduled,
}: Pick<ConversationOffer, 'state'> & {
  readonly hasBand: () => boolean;
  readonly wasShown: () => boolean;
  readonly remember: () => void;
  /** Écrit le réglage de la conversation ; `false` quand il a été refusé et défait. */
  readonly write: (display: ConversationTranslationDisplay) => Promise<boolean>;
  readonly now?: () => number;
  readonly schedule?: (run: () => void, delay: number) => () => void;
}): ConversationOfferVisit {
  const suites = new Map<string, number>();
  let count = 0;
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
    tell: (gesture) => apply(gesture === 'activate' || gesture === 'undo' ? { kind: gesture, at: now() } : { kind: gesture }),
    translated: ({ suite, ...rest }) => {
      countSuite(suite);
      if (hasBand()) apply({ kind: 'suite-translated', translatedSuites: count, wasShown: wasShown(), ...rest });
    },
    settingsChanged: (settings) => apply({ kind: 'settings-changed', ...settings }),
    leave: () => {
      suites.clear();
      count = 0;
      apply({ kind: 'left' });
    },
  };
}
