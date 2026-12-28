import { describe, expect, it } from 'vitest';

import {
  CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS,
  conversationTranslationOfferStep,
  offersConversationTranslation,
  type ConversationTranslationOfferEvent,
  type ConversationTranslationOfferInput,
  type ConversationTranslationOfferState,
} from '../../utils/conversation-translation-offer.js';
import { loadVectors, runVectors } from './harness.js';

type OfferVector = {
  readonly state: ConversationTranslationOfferState;
  readonly event: ConversationTranslationOfferEvent;
};

runVectors('conversation-translation-offer', ({ state, event }: OfferVector) => {
  const step = conversationTranslationOfferStep(state, event);
  return event.kind === 'suite-translated' ? { offers: offersConversationTranslation(event), ...step } : step;
});

const NONE: ConversationTranslationOfferState = { kind: 'none' };

const suite = (overrides: Partial<ConversationTranslationOfferInput> = {}): ConversationTranslationOfferEvent => ({
  kind: 'suite-translated',
  translatedSuites: 2,
  conversationDisplay: 'inherit',
  accountDisplay: null,
  wasShown: false,
  engine: { use: 'meeshy' },
  ...overrides,
});

describe('l’offre « Toujours traduire cette conversation », d’un bout à l’autre', () => {
  it('paraît à la deuxième suite, s’active, puis s’annule avant l’échéance', () => {
    const shown = conversationTranslationOfferStep(NONE, suite());
    const activated = conversationTranslationOfferStep(shown.state, { kind: 'activate', at: 10_000 });
    const undone = conversationTranslationOfferStep(activated.state, {
      kind: 'undo',
      at: 10_000 + CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS - 1,
    });

    expect(shown).toEqual({ state: { kind: 'offer' }, write: null, marksShown: true });
    expect(activated.write).toBe('translated');
    expect(undone).toEqual({ state: NONE, write: 'inherit', marksShown: false });
  });

  it('ne revient pas une fois partie : l’hôte la sait montrée', () => {
    const shown = conversationTranslationOfferStep(NONE, suite());
    const gone = conversationTranslationOfferStep(shown.state, { kind: 'typed' });
    const next = conversationTranslationOfferStep(gone.state, suite({ translatedSuites: 3, wasShown: shown.marksShown }));

    expect(next).toEqual({ state: NONE, write: null, marksShown: false });
  });

  it('n’est pas consommée par un refus du moteur : elle paraît à l’occasion suivante', () => {
    const refused = conversationTranslationOfferStep(NONE, suite({ engine: { use: 'none', reason: 'offline' } }));
    const next = conversationTranslationOfferStep(refused.state, suite({ translatedSuites: 3, wasShown: refused.marksShown }));

    expect(refused.marksShown).toBe(false);
    expect(next.state).toEqual({ kind: 'offer' });
  });

  it('laisse le réglage en place quand la confirmation s’éteint d’elle-même', () => {
    const activated = conversationTranslationOfferStep({ kind: 'offer' }, { kind: 'activate', at: 10_000 });
    const elapsed = conversationTranslationOfferStep(activated.state, {
      kind: 'tick',
      at: 10_000 + CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS,
    });
    const late = conversationTranslationOfferStep(elapsed.state, { kind: 'undo', at: 60_000 });

    expect([elapsed.write, late.write, late.state]).toEqual([null, null, NONE]);
  });
});

describe('les vecteurs communs couvrent chaque événement depuis chaque état', () => {
  const STATES = ['none', 'offer', 'confirmation'] as const;
  const EVENTS = ['suite-translated', 'settings-changed', 'activate', 'undo', 'typed', 'sent', 'left', 'closed', 'tick'] as const;
  const covered = new Set(
    loadVectors<OfferVector, unknown>('conversation-translation-offer').map(({ input }) => `${input.state.kind} × ${input.event.kind}`),
  );

  it.each(STATES.flatMap((state) => EVENTS.map((event) => `${state} × ${event}`)))('%s', (pair) => {
    expect(covered.has(pair)).toBe(true);
  });
});
