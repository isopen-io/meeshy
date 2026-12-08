import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import {
  stickerCombinationTable,
  stickerCombinationsOfCatalogue,
  stickerFusionTemplateOf,
  stickerHalvesOf,
  stickerTemplatesCompleting,
  type StickerCombinationTable,
} from '@meeshy/shared/utils/sticker-combinations';
import { awaitedStickerHalf, resolveStickerPairings, type StickerPairingMessage } from '@meeshy/shared/utils/sticker-pairing';
import { stickerCatalogueIdOf } from '@meeshy/shared/types/sticker-catalogue';
import { stickerSemanticsIn, type StickerSearchIndex } from '@meeshy/shared/utils/sticker-search';

import type { Message } from '@/lib/api/types';
import { protectionOf, type ProtectionKind } from '@/lib/reading-mode/protection';
import { stickerOf } from '@/lib/view/message-body';

import { catalogueLanguageOf } from './catalogue';

/**
 * **LES STICKERS À DEUX DANS LE FIL WEB** (#22853) — deux moitiés envoyées par
 * deux personnes se lisent comme UN sticker, leur fusion. La loi qui apparie
 * est celle de `@meeshy/shared/utils/sticker-pairing` (#22857), la même
 * qu'iOS ; ce module ne dit que ce que le web en FAIT :
 * - la moitié complétée juste en dessous QUITTE le fil (elle disparaît dans
 *   la fusion) ; complétée plus loin, elle reste à sa place ;
 * - le complément devient la fusion, titrée dans la langue du lecteur et
 *   signée des deux auteurs ; il ne cite plus la moitié qu'il vient
 *   d'absorber (la citation redirait ce que la fusion montre) ;
 * - une moitié laissée ouverte par quelqu'un d'autre fait proposer EN PREMIER
 *   ce qui la complète, et le complément part EN RÉPONSE à elle.
 *
 * UNE MOITIÉ PROTÉGÉE FUSIONNE UNE FOIS OUVERTE (décision porteur du
 * 2026-12-08, #22944) : le complément peut partir avant que la moitié vue
 * unique, floutée ou éphémère soit ouverte ; la fusion n'apparaît chez un
 * lecteur qu'une fois LES DEUX moitiés ouvertes PAR LUI (vue unique
 * consommée, flou révélé au moins une fois, éphémère encore vivant ; l'auteur
 * a toujours vu la sienne). Avant, chaque moitié reste à sa place et rien ne
 * s'absorbe ; après, une moitié protégée garde quand même sa rangée et ses
 * protections, la fusion paraissant sur celle de qui complète. La fusion vit dans le message de celui qui complète, sous SES
 * protections. Un message supprimé ou échu ne fusionne jamais.
 */

export type StickerFusionView = {
  readonly templateId: string;
  readonly title: string;
  /** La langue du titre — celle du lecteur, servie par le catalogue. */
  readonly language: string;
  /** L'auteur de la moitié `a`, puis celui de la moitié `b`. */
  readonly authors: readonly [string, string];
};

export type AwaitedStickerTemplates = {
  readonly messageId: string;
  readonly templateIds: readonly string[];
};

export type StickerDuoThread = {
  readonly visible: readonly Message[];
  readonly fusions: ReadonlyMap<string, StickerFusionView>;
  readonly awaited: AwaitedStickerTemplates | null;
};

const NO_FUSIONS: ReadonlyMap<string, StickerFusionView> = new Map();

const tables = new WeakMap<StickerSearchIndex, StickerCombinationTable>();

/** La table des combinaisons du catalogue chargé, calculée une fois par index. */
export function catalogueCombinationTable(index: StickerSearchIndex): StickerCombinationTable {
  const known = tables.get(index);
  if (known !== undefined) return known;
  const table = stickerCombinationTable(stickerCombinationsOfCatalogue(index.entries));
  tables.set(index, table);
  return table;
}

/** Ce que le lecteur a déjà ouvert : l'instant du rendu et les flous révélés au moins une fois. */
export type StickerHalfOpenings = {
  readonly now: number;
  readonly revealedOnce: ReadonlySet<string>;
};

const NOTHING_REVEALED: StickerHalfOpenings = { now: 0, revealedOnce: new Set() };

const isProtected = (message: Message): boolean =>
  message.isViewOnce || message.isBlurred || (message.ephemeralDuration ?? 0) > 0 || message.expiresAt != null;

const isGone = (kind: ProtectionKind): boolean => kind === 'deleted' || kind === 'expired';

const openedBy = (message: Message, viewerId: string | undefined, openings: StickerHalfOpenings): boolean => {
  const kind = protectionOf(message, openings.now);
  if (isGone(kind)) return false;
  if (viewerId !== undefined && message.senderId === viewerId) return true;
  if (kind === 'viewOnce') return false;
  if (message.isBlurred) return openings.revealedOnce.has(message.id);
  return true;
};

const pairingMessageOf = (table: StickerCombinationTable, message: Message, now: number): StickerPairingMessage => ({
  id: message.id,
  senderId: message.senderId,
  replyToId: message.replyToId ?? null,
  halves: isGone(protectionOf(message, now)) ? [] : stickerHalvesOf(table, stickerOf(message)?.templateId),
});

const nameOf = (message: Message | undefined): string => message?.sender?.displayName ?? '';

const fusionTitleOf = (index: StickerSearchIndex, templateId: string, language: string): string => {
  const id = stickerCatalogueIdOf(templateId);
  if (id === null) return '';
  return stickerSemanticsIn(index, id, catalogueLanguageOf(language))?.title ?? '';
};

const withoutQuote = (message: Message): Message => {
  const { replyTo: _replyTo, replyToId: _replyToId, ...rest } = message;
  return rest as Message;
};

export function stickerDuoThread(
  messages: readonly Message[],
  index: StickerSearchIndex | null,
  language: string,
  viewerId?: string,
  openings: StickerHalfOpenings = NOTHING_REVEALED,
): StickerDuoThread {
  if (index === null) return { visible: messages, fusions: NO_FUSIONS, awaited: null };
  const table = catalogueCombinationTable(index);
  const pairingMessages = messages.map((message) => pairingMessageOf(table, message, openings.now));
  const pairings = resolveStickerPairings(pairingMessages);
  const byId = new Map(messages.map((message) => [message.id, message] as const));
  const opened = (id: string): boolean => {
    const message = byId.get(id);
    return message !== undefined && openedBy(message, viewerId, openings);
  };

  const fusions = new Map<string, StickerFusionView>();
  const absorbed = new Set<string>();
  pairings.forEach((pairing, position) => {
    const message = messages[position];
    if (message === undefined) return;
    if (pairing.kind === 'absorbed' && !isProtected(message) && opened(message.id) && opened(pairing.intoId)) absorbed.add(message.id);
    if (pairing.kind !== 'fusion' || !opened(message.id) || !opened(pairing.withId)) return;
    const templateId = stickerFusionTemplateOf(table, pairing.key);
    if (templateId === null) return;
    const authorOf = (senderId: string) => nameOf(senderId === message.senderId ? message : byId.get(pairing.withId));
    fusions.set(message.id, { templateId, title: fusionTitleOf(index, templateId, language), language: catalogueLanguageOf(language), authors: [authorOf(pairing.authorA), authorOf(pairing.authorB)] });
  });

  const visible = messages.flatMap((message): Message[] => {
    if (absorbed.has(message.id)) return [];
    const replyToId = message.replyToId;
    return fusions.has(message.id) && replyToId !== undefined && absorbed.has(replyToId) ? [withoutQuote(message)] : [message];
  });

  const found = viewerId === undefined ? null : awaitedStickerHalf(pairingMessages, viewerId);
  const awaiting = found !== null && opened(found.messageId) ? found : null;
  const templateIds = awaiting === null ? [] : stickerTemplatesCompleting(table, awaiting.complements);
  return {
    visible: fusions.size === 0 && absorbed.size === 0 ? messages : visible,
    fusions: fusions.size === 0 ? NO_FUSIONS : fusions,
    awaited: awaiting === null || templateIds.length === 0 ? null : { messageId: awaiting.messageId, templateIds },
  };
}

/** Le message auquel un sticker choisi RÉPOND : la moitié qu'il complète, sinon rien. */
export function stickerReplyTargetOf(awaited: AwaitedStickerTemplates | null, sticker: Pick<MessageSticker, 'templateId'> | null | undefined): string | null {
  const templateId = sticker?.templateId;
  if (awaited === null || templateId === undefined) return null;
  return awaited.templateIds.includes(templateId) ? awaited.messageId : null;
}

const LEGEND = /<g\b[^>]*\sdata-legende="1"[^>]*>/;
const GROUP_TAG = /<g\b[^>]*?(\/?)>|<\/g>/g;

/**
 * Le dessin d'une fusion SANS son calque légendé (`data-legende`, #22857) : la
 * légende dessinée est en français, le client écrit la sienne dans la langue
 * du lecteur. Le calque se retire avec tout ce qu'il contient, groupes
 * imbriqués compris ; un dessin sans légende est rendu tel quel.
 */
export function withoutFusionLegend(svg: string): string {
  const opening = LEGEND.exec(svg);
  if (opening === null) return svg;
  const tags = [...svg.slice(opening.index + opening[0].length).matchAll(GROUP_TAG)];
  const closing = tags.reduce<{ depth: number; end: number | null }>(
    (state, tag) => {
      if (state.end !== null || tag[1] === '/') return state;
      const depth = tag[0] === '</g>' ? state.depth - 1 : state.depth + 1;
      return depth === 0 ? { depth, end: (tag.index ?? 0) + tag[0].length } : { depth, end: null };
    },
    { depth: 1, end: null },
  );
  if (closing.end === null) return svg;
  const after = opening.index + opening[0].length + closing.end;
  return svg.slice(0, opening.index) + svg.slice(after);
}
