/**
 * LE CORPUS DE FIXTURES NE PEUT PAS FAIRE ÉCHOUER UN TÉMOIN DE PRISME S'IL
 * NE PEUT PAS LE VALIDER. Correction de revue #5648, défaut majeur 4 :
 * `RIVER_MESSAGES` servait `content` (l'original) comme SA PROPRE
 * traduction « en » sur les 32 messages d'origine française — ouvrir 🇬🇧 sur
 * l'un d'eux affichait le français. Une traduction identique au texte
 * d'origine ne peut faire tomber AUCUN témoin de Prisme (`resolvePrismTranslation`
 * rendrait le même résultat qu'une absence de traduction) : ce témoin
 * garde tout le corpus, pas seulement `c-salon-riviere`.
 */
import { expect, test } from 'bun:test';

import {
  BLURRED_WITNESS_ID,
  BURNED_WITNESS_ID,
  CONVERSATIONS,
  DELETED_WITNESS_ID,
  EPHEMERAL_WITNESS_ID,
  PROTECTION_CONVERSATION_ID,
  RIVER_CONTINUATION_WITNESS_ID,
  RIVER_NO_TRANSLATION_WITNESS_ID,
  THREAD_MESSAGES,
  VIEW_ONCE_OFFLINE_WITNESS_ID,
  VIEW_ONCE_WITNESS_ID,
  messagesOf,
} from './fixtures';
import { CONVERSATION_ID, VIEWER_ID, parisCalendarDay } from './fixtures-base';
import { riverMessagesAt } from './fixtures-river';
import { flagsOf } from './preferences';
import { place } from '../grouping';
import { unreadBoundaryOf } from '../view/unread-boundary';

const ALL_MESSAGES = [
  ...THREAD_MESSAGES,
  ...messagesOf('c-salon-riviere'),
  ...messagesOf('c-rattrapage'),
  ...messagesOf('c-medias'),
  ...CONVERSATIONS.flatMap((c) => (c.lastMessage ? [c.lastMessage] : [])),
];

test('aucune traduction du corpus ne répète le texte du message d’origine', () => {
  const offenders = ALL_MESSAGES.flatMap((message) =>
    (message.translations ?? [])
      .filter((t) => t.translatedContent.trim() === message.content.trim())
      .map((t) => `${message.id} → ${t.targetLanguage}`),
  );
  expect(offenders).toEqual([]);
});

test('le Salon Rivière traduit ses 32 messages français par une VRAIE traduction anglaise, sauf le TÉMOIN sans traduction (#5648)', () => {
  const river = messagesOf('c-salon-riviere');
  const frenchOriginals = river.filter((m) => m.originalLanguage === 'fr');
  expect(frenchOriginals.length).toBe(32);
  // `RIVER_NO_TRANSLATION_WITNESS_ID` viole DÉLIBÉRÉMENT cet invariant — la
  // forme « message sans traduction ni réaction » que §10 de
  // `check-reading-mode.mjs` élit pour prouver l'absence de recouvrement du
  // tampon de focus (défaut 1, correction de revue #5648). Son absence de
  // traduction est vérifiée à part, ci-dessous.
  for (const message of frenchOriginals) {
    if (message.id === RIVER_NO_TRANSLATION_WITNESS_ID) continue;
    const en = message.translations?.find((t) => t.targetLanguage === 'en');
    expect(en).toBeDefined();
    expect(en?.translatedContent.trim()).not.toBe(message.content.trim());
  }
});

/**
 * LES DEUX TÉMOINS DU DÉFAUT 1 (#5648, correction de revue) — `place()` (la
 * MÊME loi de regroupement que la rangée plate consomme) doit rendre
 * `tail === false` pour le témoin de continuation, et le témoin sans
 * traduction doit porter un tableau `translations` VIDE et aucune réaction :
 * sans ces deux formes dans le corpus, `mountsBottomLine` ne peut jamais
 * rendre `false` sur `c-salon-riviere` et le témoin visuel de non-
 * recouvrement (`check-reading-mode.mjs` §10) ne prouve rien.
 */
test('le Salon Rivière porte une rangée de CONTINUATION (tail === false)', () => {
  const river = messagesOf('c-salon-riviere');
  const placed = place(river, { locale: 'fr' });
  const witness = placed.find((p) => p.message.id === RIVER_CONTINUATION_WITNESS_ID);
  expect(witness).toBeDefined();
  expect(witness?.tail).toBe(false);
  expect((witness?.message.translations?.length ?? 0) > 0).toBe(true);
});

/**
 * #23068 — LE TÉMOIN NE DÉPEND PLUS DE L'HEURE DE CHARGEMENT. Chargé à
 * 00:44:30 UTC, l'ancien corpus posait `riv-5` à 23:59 et `riv-6` à 00:00 :
 * un séparateur de jour entre eux, et la continuation redevenait une fin de
 * groupe. Le corpus est désormais une fonction pure de l'instant.
 */
const utcCalendarDay = (date: Date): string => date.toISOString().slice(0, 10);

test('chargé à 00:44:30 UTC, le Salon Rivière garde sa continuation et ne franchit aucun minuit (#23068)', () => {
  const at = new Date('2026-12-14T00:44:30.000Z');
  const river = riverMessagesAt(at);
  const witness = place(river, { locale: 'fr' }).find((p) => p.message.id === RIVER_CONTINUATION_WITNESS_ID);
  expect(witness?.tail).toBe(false);
  const instants = river.map((m) => new Date(m.createdAt));
  expect(new Set(instants.map(utcCalendarDay))).toEqual(new Set([utcCalendarDay(at)]));
  expect(new Set(instants.map(parisCalendarDay))).toEqual(new Set([parisCalendarDay(at)]));
  expect(instants.every((d) => d.getTime() <= at.getTime())).toBe(true);
});

test('loin de minuit, le Salon Rivière garde ses écarts d\'une minute et son ordre (#23068)', () => {
  const at = new Date('2026-12-14T12:00:00.000Z');
  const instants = riverMessagesAt(at).map((m) => new Date(m.createdAt).getTime());
  expect(instants[0]).toBe(at.getTime() - 50 * 60_000);
  expect(instants.slice(1).map((t, i) => t - (instants[i] as number))).toEqual(instants.slice(1).map(() => 60_000));
});

test('le Salon Rivière porte une rangée SANS traduction ni réaction', () => {
  const river = messagesOf('c-salon-riviere');
  const witness = river.find((m) => m.id === RIVER_NO_TRANSLATION_WITNESS_ID);
  expect(witness).toBeDefined();
  expect(witness?.translations ?? []).toEqual([]);
  expect(Object.keys(witness?.reactionSummary ?? {}).length).toBe(0);
});

/**
 * LA SALLE SÉCURISÉE (D-23, #5676) — les six témoins de protection, chacun
 * dans son état exact, dans l'ordre chronologique.
 */
test('la Salle sécurisée porte les six témoins de protection, chronologiques, dans SA conversation', () => {
  const room = messagesOf(PROTECTION_CONVERSATION_ID);
  const ids = [
    BLURRED_WITNESS_ID,
    VIEW_ONCE_WITNESS_ID,
    VIEW_ONCE_OFFLINE_WITNESS_ID,
    EPHEMERAL_WITNESS_ID,
    DELETED_WITNESS_ID,
    BURNED_WITNESS_ID,
  ];
  for (const id of ids) {
    expect(room.some((m) => m.id === id)).toBe(true);
  }
  for (const m of room) {
    expect(m.conversationId).toBe(PROTECTION_CONVERSATION_ID);
  }
  const times = room.map((m) => new Date(m.createdAt).getTime());
  expect(times).toEqual([...times].sort((a, b) => a - b));
});

test('BLURRED_WITNESS_ID : isBlurred, contenu non vide', () => {
  const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === BLURRED_WITNESS_ID);
  expect(witness?.isBlurred).toBe(true);
  expect((witness?.content ?? '').length).toBeGreaterThan(0);
});

test('VIEW_ONCE_WITNESS_ID : vue unique non consommée, ET une traduction (le témoin « pas de drapeau » doit pouvoir rougir)', () => {
  const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === VIEW_ONCE_WITNESS_ID);
  expect(witness?.isViewOnce).toBe(true);
  expect(witness?.viewOnceCount).toBe(0);
  expect(witness?.maxViewOnceCount).toBe(1);
  expect((witness?.translations?.length ?? 0) > 0).toBe(true);
});

/**
 * LA SECONDE CONDITION DU MÊME TÉMOIN (revue) — la traduction ne suffit pas :
 * `mountsBottomLine` exige aussi `isLastInGroup`. Un `prot-3` continué par un
 * message du MÊME auteur ne porterait aucun drapeau, garde `isVeiled` posée
 * ou non — le témoin DOM de `check-thread-states.mjs` restait alors vert avec
 * la garde retirée des deux peaux (mesuré). Ce test épingle la PLACE, pas
 * seulement le champ : c'est elle qui rend le témoin falsifiable.
 */
test('VIEW_ONCE_WITNESS_ID est le DERNIER de son groupe — sans quoi le témoin « pas de drapeau » ne peut pas rougir', () => {
  const placed = place(messagesOf(PROTECTION_CONVERSATION_ID), { locale: 'fr' });
  expect(placed.find((p) => p.message.id === VIEW_ONCE_WITNESS_ID)?.tail).toBe(true);
});

test('EPHEMERAL_WITNESS_ID : expiresAt dans le futur, contre l’horloge réelle de la lecture (#6969)', () => {
  const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === EPHEMERAL_WITNESS_ID);
  expect(witness?.expiresAt).toBeDefined();
  expect(new Date(witness!.expiresAt!).getTime()).toBeGreaterThan(Date.now());
});

/**
 * #6969 — SIMULER UN CHARGEMENT VIEUX DE `shiftMs` SANS ATTENDRE : remplace
 * `Date` par une sous-classe dont `now()` ET `new Date()` sont décalés de la
 * même quantité, pour que la lecture de la fixture et l'assertion voient le
 * MÊME instant. Une fixture figée au chargement accuse alors un `expiresAt`
 * passé dès que le décalage dépasse sa marge de 2 minutes, quelle que soit la
 * vitesse de la suite ; une fixture calculée à la lecture reste à +2 minutes.
 * Rendu dans `finally`.
 */
function withShiftedDate<T>(shiftMs: number, run: () => T): T {
  const RealDate = globalThis.Date;
  const shifted = RealDate.now() + shiftMs;
  class ShiftedDate extends RealDate {
    constructor();
    constructor(value: number | string | Date);
    constructor(year: number, month: number, ...rest: number[]);
    constructor(...args: [] | [number | string | Date] | [number, number, ...number[]]) {
      super(...(args.length === 0 ? [shifted] : args));
    }
    static now(): number {
      return shifted;
    }
  }
  const global = globalThis as { Date: typeof Date };
  global.Date = ShiftedDate as typeof Date;
  try {
    return run();
  } finally {
    global.Date = RealDate;
  }
}

test('EPHEMERAL_WITNESS_ID : vivant à la lecture, même chargé depuis longtemps (#6969)', () => {
  withShiftedDate(10 * 60_000, () => {
    const readAt = Date.now();
    const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === EPHEMERAL_WITNESS_ID);
    expect(witness?.expiresAt).toBeDefined();
    expect(new Date(witness!.expiresAt!).getTime()).toBe(readAt + 2 * 60_000);
    expect(new Date(witness!.createdAt).getTime()).toBe(readAt - 14 * 60_000);
    expect(new Date(witness!.expiresAt!).getTime() - new Date(witness!.createdAt).getTime()).toBe(16 * 60_000);
  });
});

test('deux lectures successives de la Salle sécurisée donnent deux expiresAt futurs (#6969)', () => {
  withShiftedDate(10 * 60_000, () => {
    for (const room of [messagesOf(PROTECTION_CONVERSATION_ID), messagesOf(PROTECTION_CONVERSATION_ID)]) {
      const witness = room.find((m) => m.id === EPHEMERAL_WITNESS_ID);
      expect(witness?.expiresAt).toBeDefined();
      expect(new Date(witness!.expiresAt!).getTime()).toBeGreaterThan(Date.now());
    }
  });
});

test('la Salle sécurisée : ordre et écarts calculés à la lecture, pas au chargement (#6969)', () => {
  withShiftedDate(10 * 60_000, () => {
    const readAt = Date.now();
    const room = messagesOf(PROTECTION_CONVERSATION_ID);
    expect(room.map((m) => m.id)).toEqual(['prot-1', 'prot-1b', 'prot-2', 'prot-3', 'prot-4', 'prot-5', 'prot-6', 'prot-7', 'prot-8']);
    const offsetsMinutes = [30, 28, 26, 22, 18, 14, 10, 6, 1];
    room.forEach((m, index) => {
      expect(new Date(m.createdAt).getTime()).toBe(readAt - (offsetsMinutes[index] as number) * 60_000);
    });
  });
});

test('DELETED_WITNESS_ID : deletedAt posé ET contenu NON VIDE (la fuite doit pouvoir rougir)', () => {
  const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === DELETED_WITNESS_ID);
  expect(witness?.deletedAt).toBeDefined();
  expect((witness?.content ?? '').length).toBeGreaterThan(0);
});

test('BURNED_WITNESS_ID : viewOnceCount >= maxViewOnceCount (brûlé à l’arrivée)', () => {
  const witness = messagesOf(PROTECTION_CONVERSATION_ID).find((m) => m.id === BURNED_WITNESS_ID);
  expect(witness?.viewOnceCount ?? 0).toBeGreaterThanOrEqual(witness?.maxViewOnceCount ?? Infinity);
});

test('l’aperçu de liste de la Salle sécurisée a un sujet flouté', () => {
  const room = CONVERSATIONS.find((c) => c.id === PROTECTION_CONVERSATION_ID);
  expect(room?.lastMessage?.isBlurred).toBe(true);
});

test('la Salle sécurisée n’est ni épinglée ni archivée (check-list-actions.mjs compte 2 archivées, 1 épinglée)', () => {
  const room = CONVERSATIONS.find((c) => c.id === PROTECTION_CONVERSATION_ID);
  expect(room).toBeDefined();
  const flags = flagsOf(room!);
  expect(flags.isPinned).toBe(false);
  expect(flags.isArchived).toBe(false);
});

/**
 * L'APPAREIL NEUF DU CORPUS (#7351, D-L2) — « Équipe déploiement » n'a AUCUN
 * curseur de lecture et la liste l'annonce non lue : c'est le fil que reçoit
 * un appareil qui ne l'a jamais ouvert, et celui qu'ouvrent les gates
 * navigateur du fil (`check-thread-virtualization.mjs` sur 500 messages,
 * `check-list-actions.mjs` pour le badge). Le mettre à 0 pour garder un fil
 * « ouvert en bas » effaçait le badge que `check-list-actions.mjs` bascule, et
 * retirait aux gates le seul chemin navigateur du profil neuf.
 */
test('« Équipe déploiement » : aucun curseur, des non-lus servis — le séparateur annonce le MÊME nombre que le badge (#7351)', () => {
  const deploiement = CONVERSATIONS.find((c) => c.id === CONVERSATION_ID);
  expect(deploiement).toBeDefined();
  const conversation = deploiement!;
  expect(conversation.lastReadMessageId).toBeUndefined();
  expect(conversation.lastReadAt).toBeUndefined();
  expect(conversation.lastReadMessageCreatedAt).toBeUndefined();
  expect(conversation.currentUserJoinedAt).toBeUndefined();
  expect(conversation.unreadCount ?? 0).toBeGreaterThan(0);

  const boundary = unreadBoundaryOf({ conversation, messages: messagesOf(CONVERSATION_ID), viewerId: VIEWER_ID });

  expect(boundary?.unreadCount).toBe(conversation.unreadCount);
});
