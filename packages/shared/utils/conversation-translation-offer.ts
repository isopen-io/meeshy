import { translationDisplayMode, type ConversationTranslationDisplay } from './translation-display.js';
import type { TranslationEngineDecision } from './translation-engine.js';

/**
 * L'OFFRE « TOUJOURS TRADUIRE CETTE CONVERSATION » (loi 5, #26427) — quelqu'un
 * qui traduit une deuxième suite pendant la même visite du fil veut sans doute
 * lire toute la conversation dans sa langue. On le lui propose UNE fois, dans la
 * bande au-dessus du champ de saisie, sans insister.
 *
 * Cette loi dit quand l'offre paraît et porte ses transitions, pour qu'aucun
 * hôte ne décide. Elle ne traduit aucun libellé, ne garde aucune mémoire et ne
 * lit aucune horloge : l'hôte lui remet le compte des suites, la mémoire « déjà
 * montrée » de la conversation et l'instant de chaque geste, en millisecondes.
 *
 * Elle paraît quand tout est vrai : le seuil de suites est atteint, la
 * conversation hérite et le compte ne traduit pas déjà (`translationDisplayMode`
 * le dit), elle n'a jamais paru dans cette conversation, et un moteur a le droit
 * de traduire. Un compte explicitement réglé sur l'original ne l'empêche pas :
 * c'est une exception pour UNE conversation. Un refus du moteur ne la marque pas
 * comme montrée : elle paraîtra à l'occasion suivante.
 *
 * Miroirs : Swift `ConversationTranslationOffer`, Kotlin `ConversationTranslationOffer` ;
 * vecteurs communs `fixtures/reading-modes/conversation-translation-offer.vectors.json`.
 */
export const CONVERSATION_TRANSLATION_OFFER_MIN_SUITES = 2;
/** « Cette conversation est traduite · Annuler » : visible de l'activation jusqu'à cette durée, borne exclue. */
export const CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS = 5_000;

export type ConversationTranslationOfferInput = {
  /** Les suites DISTINCTES traduites par un geste du lecteur pendant cette visite ; revenir à l'original ne décompte pas. */
  readonly translatedSuites: number;
  readonly conversationDisplay?: unknown;
  readonly accountDisplay?: unknown;
  /** La mémoire de l'hôte, par conversation : l'offre y a déjà paru. */
  readonly wasShown: boolean;
  /** Ce que la loi du moteur rend pour une langue PAS ENCORE disponible. */
  readonly engine: TranslationEngineDecision;
};

export type ConversationTranslationOfferState =
  | { readonly kind: 'none' }
  | { readonly kind: 'offer' }
  /** `until` : l'instant où la confirmation n'est plus là. */
  | { readonly kind: 'confirmation'; readonly until: number };

export type ConversationTranslationOfferEvent =
  /** Une suite vient d'être traduite à la demande. */
  | ({ readonly kind: 'suite-translated' } & ConversationTranslationOfferInput)
  /** Le réglage de la conversation ou du compte a changé, ici ou ailleurs. */
  | { readonly kind: 'settings-changed'; readonly conversationDisplay?: unknown; readonly accountDisplay?: unknown }
  | { readonly kind: 'activate'; readonly at: number }
  | { readonly kind: 'undo'; readonly at: number }
  /** On écrit, on envoie, on quitte le fil, on ferme la bande. */
  | { readonly kind: 'typed' | 'sent' | 'left' | 'closed' }
  | { readonly kind: 'tick'; readonly at: number };

export type ConversationTranslationOfferStepResult = {
  readonly state: ConversationTranslationOfferState;
  /** Ce que l'hôte écrit dans le réglage de la conversation, avec retour immédiat ; `null` : rien. */
  readonly write: ConversationTranslationDisplay | null;
  /** L'offre vient de paraître : l'hôte la retient pour cette conversation, elle n'y reviendra pas. */
  readonly marksShown: boolean;
};

const NONE: ConversationTranslationOfferState = { kind: 'none' };

const step = (
  state: ConversationTranslationOfferState,
  write: ConversationTranslationDisplay | null = null,
  marksShown = false,
): ConversationTranslationOfferStepResult => ({ state, write, marksShown });

const leavesRoom = (settings: { readonly conversationDisplay?: unknown; readonly accountDisplay?: unknown }): boolean => {
  const { mode, reason } = translationDisplayMode(settings);
  return reason !== 'conversation' && mode !== 'translated';
};

export function offersConversationTranslation(input: ConversationTranslationOfferInput): boolean {
  if (input.wasShown || input.translatedSuites < CONVERSATION_TRANSLATION_OFFER_MIN_SUITES) return false;
  return leavesRoom(input) && (input.engine.use === 'device' || input.engine.use === 'meeshy');
}

/**
 * Ce que devient l'offre après un événement. Un événement qu'un état n'attend
 * pas le laisse tel quel. `Annuler` ne vaut que pendant la confirmation : à
 * l'échéance, elle est déjà partie et le réglage reste.
 */
export function conversationTranslationOfferStep(
  state: ConversationTranslationOfferState,
  event: ConversationTranslationOfferEvent,
): ConversationTranslationOfferStepResult {
  switch (event.kind) {
    case 'typed':
    case 'sent':
    case 'left':
    case 'closed':
      return step(NONE);
    case 'suite-translated':
      return state.kind === 'none' && offersConversationTranslation(event) ? step({ kind: 'offer' }, null, true) : step(state);
    case 'settings-changed':
      return state.kind === 'offer' && !leavesRoom(event) ? step(NONE) : step(state);
    case 'activate':
      return state.kind === 'offer'
        ? step({ kind: 'confirmation', until: event.at + CONVERSATION_TRANSLATION_OFFER_CONFIRMATION_MS }, 'translated')
        : step(state);
    case 'undo':
      return state.kind === 'confirmation' ? step(NONE, event.at < state.until ? 'inherit' : null) : step(state);
    case 'tick':
      return state.kind === 'confirmation' && event.at >= state.until ? step(NONE) : step(state);
  }
}
