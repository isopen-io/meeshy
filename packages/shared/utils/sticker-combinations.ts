/**
 * LA TABLE DES COMBINAISONS DE STICKERS (#22857) — quels stickers se
 * complètent, et quel sticker leur réunion affiche.
 *
 * Une combinaison nomme trois stickers par leur `templateId` : la moitié qui
 * ouvre (`a`), celle qui complète (`b`), et la fusion. Le catalogue Meeshy
 * déclare les siennes sur ses entrées (`u: { key, role }`) ; un créateur
 * déclare les siennes dans son pack, et peut y nommer un sticker qu'il n'a pas
 * dessiné : compléter une moitié EXISTANTE par la sienne et en proposer la
 * fusion, ou réunir autrement des stickers déjà publiés. Un sticker entre donc
 * dans autant de combinaisons qu'on lui en déclare.
 *
 * La table est PUBLIQUE, comme le catalogue : celui qui LIT une fusion n'a pas
 * besoin de posséder le pack qui la propose. Seul celui qui envoie la moitié
 * d'un créateur doit la posséder.
 *
 * Deux garde-fous tiennent la loi d'appariement déterministe : une clé ne
 * désigne qu'une combinaison, et deux stickers n'ont qu'une fusion. La première
 * déclarée l'emporte, et la table dit ce qu'elle a refusé et pourquoi.
 *
 * La loi elle-même (`utils/sticker-pairing.ts`) ne lit que les moitiés d'un
 * message : `stickerHalvesOf` est le pont entre un `templateId` et elle.
 */

import { stickerCatalogueTemplateId, type StickerCatalogueEntry, type StickerDuoRole } from '../types/sticker-catalogue.js';
import type { StickerHalf } from './sticker-pairing.js';

export type StickerCombination = {
  /** `calin` pour une combinaison Meeshy, `<pack>.<nom>` pour celle d'un créateur. */
  readonly key: string;
  readonly a: string;
  readonly b: string;
  readonly fusion: string;
};

export const STICKER_COMBINATION_KEY_PATTERN = /^[a-z0-9-]+(?:\.[a-z0-9-]+)?$/;

export const STICKER_COMBINATION_REFUSALS = ['malformed', 'fusion-is-a-half', 'key-taken', 'pair-taken'] as const;
export type StickerCombinationRefusal = (typeof STICKER_COMBINATION_REFUSALS)[number];

export type StickerCombinationTable = {
  readonly combinations: readonly StickerCombination[];
  readonly refused: readonly { readonly combination: StickerCombination; readonly reason: StickerCombinationRefusal }[];
  readonly halves: ReadonlyMap<string, readonly StickerHalf[]>;
  readonly byKey: ReadonlyMap<string, StickerCombination>;
};

type Refused = StickerCombinationTable['refused'][number];

/**
 * Ce que la table a déjà admis, tenu pour que juger une combinaison ne relise pas les précédentes : la table
 * se construit en un passage, chez le serveur comme chez chaque client, quelle que soit sa longueur.
 */
type Admitted = { readonly keys: Set<string>; readonly partners: Map<string, Set<string>> };

const areJoined = ({ partners }: Admitted, a: string, b: string): boolean => partners.get(a)?.has(b) === true;

const join = ({ partners }: Admitted, from: string, to: string): void => {
  const known = partners.get(from);
  if (known === undefined) partners.set(from, new Set([to]));
  else known.add(to);
};

const refusalOf = (combination: StickerCombination, admitted: Admitted): StickerCombinationRefusal | null => {
  const { key, a, b, fusion } = combination;
  if (!STICKER_COMBINATION_KEY_PATTERN.test(key) || a === '' || b === '' || fusion === '') return 'malformed';
  if (fusion === a || fusion === b) return 'fusion-is-a-half';
  if (admitted.keys.has(key)) return 'key-taken';
  if (areJoined(admitted, a, b)) return 'pair-taken';
  return null;
};

const halvesByTemplate = (combinations: readonly StickerCombination[]): ReadonlyMap<string, readonly StickerHalf[]> => {
  const halves = new Map<string, StickerHalf[]>();
  const carry = (templateId: string, half: StickerHalf): void => {
    const known = halves.get(templateId);
    if (known === undefined) halves.set(templateId, [half]);
    else known.push(half);
  };
  combinations.forEach(({ key, a, b }) => {
    carry(a, { key, role: 'a' });
    carry(b, { key, role: 'b' });
  });
  return halves;
};

/** La table que lisent les clients. Les combinaisons se présentent dans l'ordre de leur publication : la première l'emporte. */
export const stickerCombinationTable = (declared: readonly StickerCombination[]): StickerCombinationTable => {
  const admitted: Admitted = { keys: new Set(), partners: new Map() };
  const combinations: StickerCombination[] = [];
  const refused: Refused[] = [];
  declared.forEach((combination) => {
    const reason = refusalOf(combination, admitted);
    if (reason !== null) {
      refused.push({ combination, reason });
      return;
    }
    combinations.push(combination);
    admitted.keys.add(combination.key);
    join(admitted, combination.a, combination.b);
    join(admitted, combination.b, combination.a);
  });
  return {
    combinations,
    refused,
    halves: halvesByTemplate(combinations),
    byKey: new Map(combinations.map((combination) => [combination.key, combination])),
  };
};

const NO_HALVES: readonly StickerHalf[] = [];

/** Les moitiés que porte un message, d'après le `templateId` de son sticker. Vide pour tout ce qui n'est pas une moitié. */
export const stickerHalvesOf = (table: StickerCombinationTable, templateId: string | null | undefined): readonly StickerHalf[] =>
  templateId === null || templateId === undefined ? NO_HALVES : (table.halves.get(templateId) ?? NO_HALVES);

/** Le sticker entier qu'affiche la fusion d'une combinaison. */
export const stickerFusionTemplateOf = (table: StickerCombinationTable, key: string): string | null =>
  table.byKey.get(key)?.fusion ?? null;

/** Les stickers à proposer en premier à qui est invité à compléter une moitié, dans l'ordre des compléments, sans doublon. */
export const stickerTemplatesCompleting = (table: StickerCombinationTable, complements: readonly StickerHalf[]): readonly string[] => {
  const templateIds = complements.flatMap((half) => {
    const combination = table.byKey.get(half.key);
    return combination === undefined ? [] : [combination[half.role]];
  });
  return [...new Set(templateIds)];
};

type DuoEntry = Pick<StickerCatalogueEntry, 'id' | 'u'>;

const onlyTemplateOf = (entries: readonly DuoEntry[], key: string, role: StickerDuoRole): string | null => {
  const found = entries.filter((entry) => entry.u?.key === key && entry.u.role === role);
  const only = found[0];
  return only === undefined || found.length !== 1 ? null : stickerCatalogueTemplateId(only.id);
};

/**
 * Les combinaisons que le catalogue Meeshy déclare sur ses entrées, dans
 * l'ordre où il les ouvre. Un duo incomplet, ou dont deux stickers réclament le
 * même rôle, n'est pas une combinaison.
 */
export const stickerCombinationsOfCatalogue = (entries: readonly DuoEntry[]): readonly StickerCombination[] => {
  const keys = [...new Set(entries.flatMap((entry) => (entry.u === undefined ? [] : [entry.u.key])))];
  return keys.flatMap((key) => {
    const a = onlyTemplateOf(entries, key, 'a');
    const b = onlyTemplateOf(entries, key, 'b');
    const fusion = onlyTemplateOf(entries, key, 'fusion');
    return a === null || b === null || fusion === null ? [] : [{ key, a, b, fusion }];
  });
};
