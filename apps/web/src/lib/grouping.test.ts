import { describe, expect, test } from 'bun:test';

import type { Message } from './api/types';
import { loadSharedVectors, sharedVectorTestName } from '@/test-support/shared-vectors';
import { continues, dayLabel, mergeTimeline, place } from './grouping';

/**
 * Un `Message` du domaine porte une quinzaine de champs d'état dont le
 * groupage ne lit RIEN — il ne regarde que l'expéditeur et l'horloge. Les
 * poser ici garde les cas lisibles sans mentir sur la forme : c'est bien la
 * charge que la passerelle rend.
 */
const msg = (id: string, senderId: string, createdAt: string): Message => ({
  id,
  conversationId: 'c1',
  senderId,
  content: id,
  originalLanguage: 'fr',
  messageType: 'text',
  messageSource: 'user',
  isEdited: false,
  isViewOnce: false,
  viewOnceCount: 0,
  isBlurred: false,
  deliveredCount: 0,
  readCount: 0,
  reactionCount: 0,
  isEncrypted: false,
  translations: [],
  createdAt: new Date(createdAt),
  timestamp: new Date(createdAt),
});

test('deux messages du meme auteur a deux minutes d ecart se groupent', () => {
  const a = msg('a', 'u1', '2026-09-06T08:00:00');
  const b = msg('b', 'u1', '2026-09-06T08:02:00');
  expect(continues(a, b)).toBe(true);
});

/**
 * #25144 — UN SILENCE DE TROIS MINUTES ROMPT LE REGROUPEMENT. Le temoin qui
 * compte est la BORNE : 180 000 ms pile rompent, 179 999 tiennent. L'ancienne
 * loi n'avait pas de fenetre et groupait deux messages separes de six heures.
 */
test('un silence de trois minutes rompt le groupe, deux minutes cinquante-neuf le gardent', () => {
  const a = msg('a', 'u1', '2026-09-06T08:00:00.000');
  expect(continues(a, msg('b', 'u1', '2026-09-06T08:02:59.999'))).toBe(true);
  expect(continues(a, msg('b', 'u1', '2026-09-06T08:03:00.000'))).toBe(false);
});

test('six heures de silence le meme jour ne sont plus une suite', () => {
  expect(continues(msg('a', 'u1', '2026-09-06T02:00:00'), msg('b', 'u1', '2026-09-06T08:00:00'))).toBe(false);
});

test('la fenetre se mesure de voisin a voisin : une suite espacee de deux minutes reste UNE suite', () => {
  const placed = place(
    [
      msg('a', 'u1', '2026-09-06T08:00:00'),
      msg('b', 'u1', '2026-09-06T08:02:00'),
      msg('c', 'u1', '2026-09-06T08:04:00'),
      msg('d', 'u1', '2026-09-06T08:06:00'),
    ],
    { locale: 'fr' },
  );
  expect(placed.map((p) => p.head)).toEqual([true, false, false, false]);
  expect(placed.map((p) => p.tail)).toEqual([false, false, false, true]);
});

test('un silence au milieu ouvre une nouvelle suite : la queue de la premiere porte l identite', () => {
  const placed = place(
    [
      msg('a', 'u1', '2026-09-06T08:00:00'),
      msg('b', 'u1', '2026-09-06T08:01:00'),
      msg('c', 'u1', '2026-09-06T08:30:00'),
    ],
    { locale: 'fr' },
  );
  expect(placed.map((p) => p.head)).toEqual([true, false, true]);
  expect(placed.map((p) => p.tail)).toEqual([false, true, true]);
});

test('le passage de minuit rompt le groupe', () => {
  expect(continues(msg('a', 'u1', '2026-09-05T23:59:00'), msg('b', 'u1', '2026-09-06T00:01:00'))).toBe(false);
});

test('un auteur different rompt le groupe', () => {
  expect(continues(msg('a', 'u1', '2026-09-06T08:00:00'), msg('b', 'u2', '2026-09-06T08:01:00'))).toBe(false);
});

/**
 * T10 (#5936) — un message SYSTÈME n'entre dans AUCUNE suite, ni comme
 * prédécesseur ni comme successeur (`MessageDayGrouping.swift:97`).
 */
test('un message SYSTEME rompt le groupe, dans les deux sens', () => {
  const user = msg('a', 'u1', '2026-09-06T08:00:00');
  const system: Message = { ...msg('sys', 'u1', '2026-09-06T08:01:00'), messageType: 'system', messageSource: 'system' };
  const userAfter = msg('c', 'u1', '2026-09-06T08:02:00');

  expect(continues(user, system)).toBe(false);
  expect(continues(system, userAfter)).toBe(false);
  expect(continues(user, userAfter)).toBe(true);
});

test("c'est le DERNIER d'une suite qui porte l'identite, pas le premier", () => {
  const placed = place(
    [
      msg('a', 'u1', '2026-09-06T08:00:00'),
      msg('b', 'u1', '2026-09-06T08:01:00'),
      msg('c', 'u1', '2026-09-06T08:02:00'),
    ],
    { locale: 'fr' },
  );
  expect(placed.map((p) => p.head)).toEqual([true, false, false]);
  expect(placed.map((p) => p.tail)).toEqual([false, false, true]);
});

test('le separateur de jour ne se pose que sur le premier message du jour', () => {
  const placed = place(
    [
      msg('a', 'u1', '2026-09-05T08:00:00'),
      msg('b', 'u1', '2026-09-06T08:00:00'),
      msg('c', 'u2', '2026-09-06T09:00:00'),
    ],
    { locale: 'fr' },
  );
  expect(placed.map((p) => p.opensDay !== null)).toEqual([true, true, false]);
});

/**
 * `dayLabel` — miroir de `MessageDayLabel.label` (§4.9 de la spécification
 * #5695). `now` est FIGÉ dans chaque cas (UTC) — jamais l'horloge réelle.
 */
const NOW = new Date('2026-03-10T12:00:00Z');
const opts = (overrides: Partial<Parameters<typeof dayLabel>[1]> = {}) => ({
  now: NOW,
  locale: 'fr',
  timeZone: 'UTC',
  ...overrides,
});

test('J0 => Aujourd’hui', () => {
  expect(dayLabel('2026-03-10T09:00:00Z', opts())).toBe("Aujourd'hui");
});

test('J-1 => Hier', () => {
  expect(dayLabel('2026-03-09T09:00:00Z', opts())).toBe('Hier');
});

test('J-2 => Avant-hier', () => {
  expect(dayLabel('2026-03-08T09:00:00Z', opts())).toBe('Avant-hier');
});

test('J-3 => nom de jour capitalisé', () => {
  // 2026-03-07 est un samedi.
  expect(dayLabel('2026-03-07T09:00:00Z', opts())).toBe('Samedi');
});

test('J-7, même année => jour de semaine + jour + mois', () => {
  // 2026-03-03 est un mardi.
  expect(dayLabel('2026-03-03T09:00:00Z', opts())).toBe('Mardi 3 mars');
});

test('année différente => + année', () => {
  expect(dayLabel('2025-12-20T09:00:00Z', opts())).toBe('Samedi 20 décembre 2025');
});

test('date future le même jour calendaire => Aujourd’hui', () => {
  expect(dayLabel('2026-03-10T23:00:00Z', opts())).toBe("Aujourd'hui");
});

test('témoin à deux locales — J-3', () => {
  const expected = new Intl.DateTimeFormat('en', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date('2026-03-07T09:00:00Z'),
  );
  expect(dayLabel('2026-03-07T09:00:00Z', opts({ locale: 'en' }))).toBe(expected);
  expect(dayLabel('2026-03-07T09:00:00Z', opts({ locale: 'en' }))).not.toBe('Samedi');
});

test('témoin à deux locales — J-8', () => {
  const target = '2026-03-02T09:00:00Z';
  const fr = dayLabel(target, opts({ locale: 'fr' }));
  const en = dayLabel(target, opts({ locale: 'en' }));
  expect(fr).not.toBe(en);
  expect(en).toMatch(/Monday/);
});

/**
 * #9710 — recette du 2026-10-08 : un fil lu en anglais (noms de jours anglais)
 * s'ouvrait sur « Aujourd'hui ». Les trois mots relatifs suivent la MÊME
 * locale que le nom du jour — celle du lecteur — jamais un français par défaut.
 */
test('les mots relatifs parlent la locale du lecteur : anglais, portugais régional, et une langue hors du produit', () => {
  expect(dayLabel('2026-03-10T09:00:00Z', opts({ locale: 'en' }))).toBe('Today');
  expect(dayLabel('2026-03-09T09:00:00Z', opts({ locale: 'en' }))).toBe('Yesterday');
  expect(dayLabel('2026-03-08T09:00:00Z', opts({ locale: 'en' }))).toBe('Day before yesterday');
  expect(dayLabel('2026-03-10T09:00:00Z', opts({ locale: 'pt-BR' }))).toBe('Hoje');
  expect(dayLabel('2026-03-09T09:00:00Z', opts({ locale: 'ar' }))).toBe('أمس');
  const japanese = dayLabel('2026-03-10T09:00:00Z', opts({ locale: 'ja' }));
  expect(japanese).not.toBe("Aujourd'hui");
  expect(japanese).toBe(new Intl.RelativeTimeFormat('ja', { numeric: 'auto' }).format(0, 'day'));
});

test('labels injectables => un catalogue peut remplacer « Aujourd’hui »', () => {
  expect(
    dayLabel('2026-03-10T09:00:00Z', opts({ labels: { today: 'Today', yesterday: 'Hier', dayBeforeYesterday: 'Avant-hier' } })),
  ).toBe('Today');
});

/**
 * `mergeTimeline` (revue-correction #5813, défaut majeur 5) — la fusion
 * REMPLACE une concaténation qui affichait deux messages dans l'ordre
 * INVERSE de leur saisie dès que le second confirmait plus vite que le
 * premier.
 */
test('deux envois rapprochés, le SECOND confirme AVANT le premier => l’ordre de SAISIE l’emporte', () => {
  const confirmed = [msg('second', 'u1', '2026-09-09T10:00:00.100Z')];
  const pending = [msg('premier-en-vol', 'u1', '2026-09-09T10:00:00.000Z')];
  // Concaténer donnerait [second, premier] — l'inverse de la saisie.
  expect(mergeTimeline(confirmed, pending).map((m) => m.id)).toEqual(['premier-en-vol', 'second']);
});

test('un message REPRIS (createdAt ANCIEN) reste avant un message parti ENTRE-TEMPS', () => {
  // A tapé à 09:00, échoue hors ligne ; B tapé ensuite part et se confirme ;
  // on reprend A, dont l'accusé porte le `createdAt` D'ORIGINE (60 s plus tôt).
  const confirmed = [
    msg('a-repris', 'u1', '2026-09-09T09:00:00.000Z'),
    msg('b-en-ligne', 'u1', '2026-09-09T09:01:00.000Z'),
  ];
  expect(mergeTimeline(confirmed, []).map((m) => m.id)).toEqual(['a-repris', 'b-en-ligne']);
});

test('même horodatage => départage STABLE par id, jamais l’ordre arbitraire du tri natif', () => {
  const confirmed = [msg('z', 'u1', '2026-09-09T09:00:00.000Z')];
  const pending = [msg('a', 'u1', '2026-09-09T09:00:00.000Z')];
  expect(mergeTimeline(confirmed, pending).map((m) => m.id)).toEqual(['a', 'z']);
});

test('l’ordre est IDENTIQUE que la source vienne du cache ou de l’outbox — même critère pour les deux', () => {
  const all = [
    msg('m1', 'u1', '2026-09-09T09:00:00.000Z'),
    msg('m2', 'u1', '2026-09-09T09:02:00.000Z'),
    msg('m3', 'u1', '2026-09-09T09:01:00.000Z'),
  ];
  expect(mergeTimeline(all, []).map((m) => m.id)).toEqual(['m1', 'm3', 'm2']);
  expect(mergeTimeline([], all).map((m) => m.id)).toEqual(['m1', 'm3', 'm2']);
});

type GroupingVectorInput = {
  readonly dayOffsetMinutes?: number;
  readonly turns: readonly { readonly senderId: string; readonly isSystem?: boolean; readonly atMs: number }[];
};
type GroupingVectorExpected = { readonly heads: readonly boolean[]; readonly tails: readonly boolean[] };

/** Les décalages non entiers des vecteurs -> un fuseau IANA SANS heure d'été à ce décalage (`Etc/GMT` n'en a que d'entiers). */
const FIXED_NON_WHOLE_HOUR_ZONES: Readonly<Record<number, string>> = { 330: 'Asia/Kolkata', 345: 'Asia/Kathmandu' };

/** Un decalage UTC -> le fuseau IANA fixe correspondant (`Etc/GMT-2` est UTC+2 : le signe est inverse). */
const zoneOfOffset = (minutes: number): string | undefined => {
  if (minutes === 0) return undefined;
  if (minutes % 60 === 0) return `Etc/GMT${minutes > 0 ? '-' : '+'}${Math.abs(minutes) / 60}`;
  const zone = FIXED_NON_WHOLE_HOUR_ZONES[minutes];
  if (zone === undefined) throw new Error(`aucun fuseau fixe déclaré pour le décalage de ${minutes} minutes`);
  return zone;
};

describe('vecteurs partages message-grouping (#25144) — rejoues a travers continues()', () => {
  const vectors = loadSharedVectors<GroupingVectorInput, GroupingVectorExpected>('message-grouping');

  test('au moins 19 cas sont charges (lecon 257 : jamais de vert silencieux)', () => {
    expect(vectors.length).toBeGreaterThanOrEqual(19);
  });

  test('un decalage non entier est EXERCE (+330 : ni cinq, ni six heures)', () => {
    expect(vectors.some((vector) => (vector.input.dayOffsetMinutes ?? 0) % 60 !== 0)).toBe(true);
  });

  vectors.forEach((vector, index) => {
    test(sharedVectorTestName(index, vector), () => {
      const zone = zoneOfOffset(vector.input.dayOffsetMinutes ?? 0);
      const messages = vector.input.turns.map((turn, i) => ({
        ...msg(`m${i}`, turn.senderId, new Date(turn.atMs).toISOString()),
        ...(turn.isSystem === true ? { messageType: 'system' as const, messageSource: 'system' as const } : {}),
      }));
      const heads = messages.map((message, i) => !continues(messages[i - 1], message, zone));
      const tails = messages.map((message, i) => !continues(message, messages[i + 1], zone));
      expect({ heads, tails }).toEqual(vector.expected);
    });
  });
});
