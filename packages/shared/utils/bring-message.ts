/**
 * L'INDICATEUR BRING d'un message de conversation (#26042). Le message choisi en faisant sonner, et la réponse choisie
 * en arrêtant, s'écrivent dans la conversation privée comme des messages SIMPLES de leur auteur ; `metadata` dit d'où
 * ils viennent et quelle phrase ils portent. Un client à jour affiche la phrase dans la langue du LECTEUR
 * (`bring-phrases.ts`) ; `content` la porte écrite, pour les autres.
 *
 * Seule la passerelle pose cet indicateur : aucun envoi, transfert ou modification d'un client ne le crée, et un
 * message modifié le perd ({@link withoutBringMark}).
 */
import { BRING_MESSAGES, BRING_STOP_REPLIES, type BringMessage, type BringStopReply } from '../types/bring.js';

export const BRING_MESSAGE_KIND = 'bring' as const;

export type BringMessageMark =
  | { readonly bringId: string; readonly direction: 'sent'; readonly phrase: BringMessage }
  | { readonly bringId: string; readonly direction: 'reply'; readonly phrase: BringStopReply };
export type BringMessageMetadata = { readonly kind: typeof BRING_MESSAGE_KIND } & BringMessageMark;

const BRING_ID = /^[0-9a-f]{24}$/;

export const bringMessageMetadata = (mark: BringMessageMark): BringMessageMetadata => ({ kind: BRING_MESSAGE_KIND, ...mark });

/**
 * La clé d'unicité d'une trace : une par Bring et par sens. Hors de l'espace `cid_…` des clients, qui ne peuvent donc
 * pas la prendre d'avance.
 */
export const bringMessageClientId = ({ bringId, direction }: Pick<BringMessageMark, 'bringId' | 'direction'>): string =>
  `bring:${bringId}:${direction}`;

const recordOf = (value: unknown): Readonly<Record<string, unknown>> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const known = <T extends string>(ids: readonly T[], value: unknown): T | null => ids.find((id) => id === value) ?? null;

/** Lit `Message.metadata` comme un message de Bring, ou rend `null` : le message s'affiche alors par son `content`. */
export function parseBringMessage(metadata: unknown): BringMessageMetadata | null {
  const record = recordOf(metadata);
  if (record?.kind !== BRING_MESSAGE_KIND || typeof record.bringId !== 'string' || !BRING_ID.test(record.bringId)) return null;
  const { bringId } = record;
  if (record.direction === 'sent') {
    const phrase = known(BRING_MESSAGES, record.phrase);
    return phrase && bringMessageMetadata({ bringId, direction: 'sent', phrase });
  }
  if (record.direction === 'reply') {
    const phrase = known(BRING_STOP_REPLIES, record.phrase);
    return phrase && bringMessageMetadata({ bringId, direction: 'reply', phrase });
  }
  return null;
}

/** L'indicateur HISSÉ sur un dernier message de liste ou un message cité, qui ne servent pas tout `metadata`. */
export function bringMarkOf(metadata: unknown): BringMessageMark | null {
  const parsed = parseBringMessage(metadata);
  if (!parsed) return null;
  const { kind: _kind, ...mark } = parsed;
  return mark;
}

const MARK_KEYS: ReadonlySet<string> = new Set(['kind', 'bringId', 'direction', 'phrase']);

/** `metadata` sans l'indicateur, le reste intact ; rendue telle quelle quand elle ne le porte pas. */
export function withoutBringMark(metadata: unknown): unknown {
  const record = recordOf(metadata);
  if (record?.kind !== BRING_MESSAGE_KIND) return metadata;
  return Object.fromEntries(Object.entries(record).filter(([key]) => !MARK_KEYS.has(key)));
}
