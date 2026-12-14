/**
 * Les STICKERS PAR RÉFÉRENCE d'une scène (#23142, G4b) : l'objet sticker du canevas gagne une `ref`
 * OPTIONNELLE, admise ici par la MÊME porte que celle d'un message (`admitStickerRef`).
 *
 * - Chaque `ref` est relue champ par champ : une clé étrangère disparaît, l'`alt` d'un pack vient du
 *   manifeste, une version ou une clé inexistante refuse la scène ENTIÈRE (jamais une scène amputée en
 *   silence), une référence malformée aussi.
 * - Seule la `ref` est réécrite. Le mouvement, la transformation, la fenêtre de temps et l'image de repli
 *   (`postMediaId`, `emoji`, `templateId`) restent sur l'objet : une scène écrite avant les références, ou
 *   lue par un ancien client, garde son image.
 * - Un sticker de bibliothèque posé sur une scène est cité par la PUBLICATION : son audience est celle de
 *   la publication (`mayReadUserSticker`), et la citation se range après l'écriture
 *   (`recordCanvasStickerCitations`).
 * - Les deux formes du document sont lues : la v3 (`scenes[].objects[]` de genre `sticker`, `payload.ref`)
 *   et la v1 (`stickerObjects[].ref`), tant que l'écriture stricte n'est pas la règle
 *   (`CANVAS_V3_WRITE_STRICT`).
 * - Le nombre de références est BORNÉ avant toute lecture (60, et 10 stickers de bibliothèque distincts,
 *   chacun coûtant la loi de lecture entière), et le premier refus arrête l'admission.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readStickerRef, stickerRefIdentity, type StickerRef } from '@meeshy/shared/types/sticker-ref';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { STICKER_REF_REFUSAL_MESSAGES } from '../messaging/messageStickerRefSend';
import { legacyEmojiOf } from '../stickers/messageSticker';
import {
  admitStickerRef,
  STICKER_REF_REFUSALS,
  type StickerCitationToRecord,
  type StickerRefAdmissionDeps,
} from '../stickers/stickerRefAdmission';
import { UserStickerCitations } from '../stickers/UserStickerCitations';

const logger = enhancedLogger.child({ module: 'canvasStickerRefs' });

/** Le plafond des références d'un même canevas. */
export const CANVAS_STICKER_REFS_MAX = 60;

/** Le plafond des stickers de BIBLIOTHÈQUE distincts d'un canevas : chacun coûte la loi de lecture entière. */
export const CANVAS_USER_STICKER_REFS_MAX = 10;

export type CanvasStickerRefAdmission =
  | { readonly kind: 'admitted'; readonly storyEffects: unknown; readonly citations: readonly StickerCitationToRecord[] }
  | { readonly kind: 'refused'; readonly code: string; readonly message: string };

type Plain = Record<string, unknown>;

const isPlain = (value: unknown): value is Plain => value !== null && typeof value === 'object' && !Array.isArray(value);

const refused = (code: string): CanvasStickerRefAdmission => ({
  kind: 'refused',
  code,
  message: STICKER_REF_REFUSAL_MESSAGES[code] ?? 'Sticker refusé',
});

/** Où vit la `ref` d'un objet : la charge d'un objet v3 de genre `sticker`, ou l'objet v1 lui-même. */
type RefSite = { readonly carrier: Plain; readonly ref: unknown };

const v3Sites = (storyEffects: Plain): RefSite[] =>
  (Array.isArray(storyEffects['scenes']) ? storyEffects['scenes'] : [])
    .filter(isPlain)
    .flatMap((scene) => (Array.isArray(scene['objects']) ? scene['objects'] : []))
    .filter((object): object is Plain => isPlain(object) && object['kind'] === 'sticker' && isPlain(object['payload']))
    .map((object) => object['payload'] as Plain)
    .filter((payload) => payload['ref'] !== undefined && payload['ref'] !== null)
    .map((payload) => ({ carrier: payload, ref: payload['ref'] }));

const v1Sites = (storyEffects: Plain): RefSite[] =>
  (Array.isArray(storyEffects['stickerObjects']) ? storyEffects['stickerObjects'] : [])
    .filter((object): object is Plain => isPlain(object) && object['ref'] !== undefined && object['ref'] !== null)
    .map((object) => ({ carrier: object, ref: object['ref'] }));

type Admitted = { readonly ref: StickerRef; readonly citation: StickerCitationToRecord | null };

/** Admet UNE référence. Une référence d'emoji se prouve par sa clé. */
async function admitOne(
  deps: StickerRefAdmissionDeps,
  ref: StickerRef,
  authorId: string,
  senderLang: string,
): Promise<Admitted | { readonly code: string }> {
  if (ref.kind === 'emoji') return { ref, citation: null };
  const admission = await admitStickerRef(deps, { sticker: { ref }, sender: { kind: 'user', userId: authorId }, senderLang });
  if (admission.kind === 'refused') return { code: admission.code };
  if (admission.kind === 'not-a-reference' || admission.sticker.ref === undefined) return { code: STICKER_REF_REFUSALS.malformed };
  return { ref: admission.sticker.ref, citation: admission.citation };
}

/** Remplace, dans un objet, la `ref` lue par la `ref` admise ; tout le reste de l'objet est recopié. */
function rewrite(value: unknown, admitted: ReadonlyMap<Plain, StickerRef>): unknown {
  if (Array.isArray(value)) return value.map((entry) => rewrite(entry, admitted));
  if (!isPlain(value)) return value;
  const own = admitted.get(value);
  const copy = Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewrite(entry, admitted)]));
  if (own === undefined) return copy;
  // L'ancien client ne lit pas `ref` : il dessine l'emoji de repli, projeté de l'`alt` comme pour un message
  // (décision § 9, `legacyEmojiOf`) quand l'objet n'a aucun repli (emoji, image, gabarit).
  const hasFallback = ['emoji', 'postMediaId', 'mediaId', 'templateId'].some((key) => copy[key] !== undefined);
  const fallback = hasFallback ? undefined : legacyEmojiOf(own);
  return { ...copy, ref: own, ...(fallback !== undefined ? { emoji: fallback } : {}) };
}

/**
 * Admet les références d'un canevas, et rend le canevas à écrire. `deps` n'est construit que si une
 * référence est à prouver ; une scène sans référence est rendue telle quelle, à l'identité près.
 */
export async function admitCanvasStickerRefs(
  deps: () => StickerRefAdmissionDeps,
  input: { readonly storyEffects: unknown; readonly authorId: string; readonly lang?: string },
): Promise<CanvasStickerRefAdmission> {
  const { storyEffects } = input;
  if (!isPlain(storyEffects)) return { kind: 'admitted', storyEffects, citations: [] };
  const sites = [...v3Sites(storyEffects), ...v1Sites(storyEffects)];
  if (sites.length === 0) return { kind: 'admitted', storyEffects, citations: [] };
  if (sites.length > CANVAS_STICKER_REFS_MAX) return refused(STICKER_REF_REFUSALS.malformed);

  const read = sites.map((site) => ({ carrier: site.carrier, ref: readStickerRef(site.ref) }));
  if (read.some((site) => site.ref === null)) return refused(STICKER_REF_REFUSALS.malformed);

  const userIds = new Set(read.flatMap((site) => (site.ref?.kind === 'user' ? [site.ref.id] : [])));
  if (userIds.size > CANVAS_USER_STICKER_REFS_MAX) return refused(STICKER_REF_REFUSALS.malformed);

  const built = deps();
  const byIdentity = new Map<string, Admitted>();
  // Une à une, et la PREMIÈRE refusée arrête tout : rien ne se lit ni ne se marque au-delà d'un refus.
  for (const site of read) {
    const ref = site.ref as StickerRef;
    const identity = stickerRefIdentity(ref) + JSON.stringify(ref);
    if (byIdentity.has(identity)) continue;
    const outcome = await admitOne(built, ref, input.authorId, input.lang ?? 'fr');
    if ('code' in outcome) return refused(outcome.code);
    byIdentity.set(identity, outcome);
  }
  const outcomes = [...byIdentity.values()];

  const admitted = new Map<Plain, StickerRef>(
    read.map((site) => {
      const ref = site.ref as StickerRef;
      return [site.carrier, byIdentity.get(stickerRefIdentity(ref) + JSON.stringify(ref))!.ref];
    }),
  );
  const citations = [
    ...new Map(
      outcomes.flatMap((outcome) => (outcome.citation ? [[outcome.citation.stickerId, outcome.citation] as const] : [])),
    ).values(),
  ];
  return { kind: 'admitted', storyEffects: rewrite(storyEffects, admitted), citations };
}

/**
 * Range les citations d'une publication une fois écrite : son identifiant vient de la ligne. Un échec ne
 * défait pas la publication — chaque sticker est déjà marqué cité — et se journalise.
 */
export async function recordCanvasStickerCitations(
  prisma: PrismaClient,
  citations: readonly StickerCitationToRecord[],
  postId: string,
): Promise<void> {
  const ledger = new UserStickerCitations({ prisma });
  await Promise.all(
    citations.map((citation) =>
      ledger
        .record({ stickerId: citation.stickerId, subject: { kind: 'post', postId } })
        .then((outcome) => {
          if (outcome.kind !== 'recorded' && outcome.kind !== 'already-recorded') {
            logger.warn('canvas sticker citation not recorded', { postId, outcome: outcome.kind });
          }
        })
        .catch((error: unknown) => logger.error('canvas sticker citation failed', error as Error)),
    ),
  );
}
