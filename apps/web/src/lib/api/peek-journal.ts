import { PEEKING_TIMING } from '@meeshy/shared/types/socketio-events/peeking-event-names';

/**
 * LE JOURNAL DES ÉPIAGES (#26295) — qui a épié, de quand à quand, tant que
 * l'application est ouverte. Il se DÉRIVE des épieurs déjà montrés, avant et
 * après chaque changement, à l'horloge du client : aucun événement de plus.
 *
 * En mémoire seulement : jamais écrit sur l'appareil, jamais envoyé.
 *
 * Quand c'est NOTRE lien qui tombe (`cut`), l'autre n'a peut-être pas arrêté :
 * l'épiage se ferme, et la MÊME ligne reprend si la même personne est
 * réannoncée dans les `clientExpiryMs` qui suivent.
 */
export type PeekSpell = {
  readonly userId: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  /** Fermé par notre coupure, donc rouvrable. */
  readonly cut: boolean;
};

export type PeekJournal = ReadonlyMap<string, readonly PeekSpell[]>;

export const PEEK_JOURNAL_SPELLS = 50;
export const PEEK_JOURNAL_CONVERSATIONS = 200;
export const EMPTY_PEEK_JOURNAL: PeekJournal = new Map();

const NONE: readonly PeekSpell[] = [];

/** Les épiages d'une conversation, le plus récent d'abord. */
export const spellsIn = (state: { readonly journal: PeekJournal }, conversationId: string): readonly PeekSpell[] => state.journal.get(conversationId) ?? NONE;

const opened = (spells: readonly PeekSpell[], userId: string, now: number): readonly PeekSpell[] => {
  const last = spells.find((spell) => spell.userId === userId);
  const resumes = last !== undefined && last.cut && last.endedAt !== null && now - last.endedAt <= PEEKING_TIMING.clientExpiryMs;
  return resumes ? spells.map((spell) => (spell === last ? { ...last, endedAt: null, cut: false } : spell)) : [{ userId, startedAt: now, endedAt: null, cut: false }, ...spells];
};

export function journalAfter(
  journal: PeekJournal,
  change: { readonly conversationId: string; readonly before: readonly string[]; readonly after: readonly string[]; readonly now: number; readonly cut: boolean },
): PeekJournal {
  const { conversationId, before, after, now, cut } = change;
  const gone = new Set(before.filter((id) => !after.includes(id)));
  const come = after.filter((id) => !before.includes(id));
  if (gone.size === 0 && come.length === 0) return journal;
  const closed = (journal.get(conversationId) ?? NONE).map((spell) => (spell.endedAt === null && gone.has(spell.userId) ? { ...spell, endedAt: now, cut } : spell));
  const spells = come.reduce<readonly PeekSpell[]>((all, userId) => opened(all, userId, now), closed).slice(0, PEEK_JOURNAL_SPELLS);
  /* La conversation touchée passe en queue : c'est la plus ancienne qui part. */
  const entries: readonly (readonly [string, readonly PeekSpell[]])[] = [...[...journal].filter(([id]) => id !== conversationId), [conversationId, spells]];
  return new Map(entries.slice(-PEEK_JOURNAL_CONVERSATIONS));
}
