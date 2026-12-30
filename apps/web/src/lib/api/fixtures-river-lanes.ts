import { amina, bruno, conversationDefaults, fatou, kwame, message, threadMoment, translation, VIEWER_ID, viewer } from './fixtures-base';
import type { Conversation, Message, Participant } from './types';

/**
 * LE CORPUS DE LA RIVIÈRE EN COULOIRS (#5756) — HORS LISTE (`fixtures.ts` §
 * `OFF_LIST_CONVERSATIONS`) : il s'ouvre par son ADRESSE, aucune liste ne le
 * compte.
 *
 * Le Salon Rivière n'a que deux voix en alternance : servi par le fil, il ne
 * peut rendre que le repli en une colonne. Ici cinq voix se croisent en neuf
 * minutes, avec deux réponses d'un couloir à l'autre — la page servie rend
 * donc `layout: 'lanes'` sans dépendre ni de la pagination ni d'un avis
 * système (`fixtures-river-opening.ts`).
 */
export const RIVER_LANES_CONVERSATION_ID = 'c-riviere-couloirs';

type Line = { readonly from: Participant; readonly fr: string; readonly en: string; readonly answers?: number };

const LINES: readonly Line[] = [
  { from: amina, fr: 'La démo est à quinze heures, qui prend quoi ?', en: 'The demo is at three, who takes what?' },
  { from: kwame, fr: 'Je prends la traduction en direct.', en: 'I’ll take live translation.' },
  { from: fatou, fr: 'Et moi les appels à plusieurs.', en: 'And I’ll take group calls.' },
  { from: viewer, fr: 'Je garde l’ouverture et la conclusion.', en: 'I’ll keep the opening and the closing.' },
  { from: bruno, fr: 'Il manque quelqu’un pour les stories.', en: 'We still need someone for stories.' },
  { from: amina, fr: 'Les stories sont pour moi alors.', en: 'Stories are mine, then.', answers: 4 },
  { from: fatou, fr: 'On répète une fois avant ?', en: 'Do we rehearse once first?' },
  { from: kwame, fr: 'Oui, à quatorze heures dans la petite salle.', en: 'Yes, at two in the small room.', answers: 6 },
  { from: bruno, fr: 'J’apporte le second téléphone.', en: 'I’ll bring the second phone.' },
  { from: viewer, fr: 'Parfait, à tout à l’heure.', en: 'Perfect, see you then.' },
];

const idOf = (index: number): string => `rivl-${index}`;

export const RIVER_LANES_MESSAGES: readonly Message[] = LINES.map(({ from, fr, en, answers }, index) =>
  message({
    id: idOf(index),
    conversationId: RIVER_LANES_CONVERSATION_ID,
    senderId: from.userId ?? VIEWER_ID,
    sender: from,
    content: fr,
    originalLanguage: 'fr',
    translations: [translation(idOf(index), 'en', en)],
    ...(answers === undefined ? {} : { replyToId: idOf(answers) }),
    createdAt: threadMoment(LINES.length - index),
  }),
);

const last = RIVER_LANES_MESSAGES[RIVER_LANES_MESSAGES.length - 1];

export const RIVER_LANES_CONVERSATION: Conversation = {
  ...conversationDefaults,
  id: RIVER_LANES_CONVERSATION_ID,
  title: 'Rivière en couloirs',
  type: 'group',
  memberCount: 5,
  participants: [viewer, amina, kwame, fatou, bruno],
  unreadCount: 0,
  ...(last === undefined ? {} : { lastMessage: last, lastMessageAt: last.createdAt }),
  lastMessageOriginalLanguage: 'fr',
};
