import type { RevealPhase } from '@/lib/reading-mode/protection';

/**
 * LES CONTENUS PROTÉGÉS QUE LE LECTEUR A SOUS LES YEUX (#22910) — un flou révélé, une
 * vue unique ouverte. Le témoin des réponses suggérées s'en nourrit : un contenu
 * protégé n'entre dans leur contexte que révélé, et en sort dès que son voile revient.
 *
 * Seule la phase `revealed` compte, jusqu'à son échéance : le brouillard est déjà le
 * secret qui se referme. Le fil publie chaque phase (`thread-modes.tsx`,
 * `publishRevealPhase`) ; rien n'est écrit ailleurs qu'en mémoire, et quitter le fil
 * oublie tout. Ce module ne dépend de rien d'autre : il voyage dans le chunk du fil.
 */
let shown: ReadonlyMap<string, number> = new Map();
let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

const replace = (next: ReadonlyMap<string, number>): void => {
  shown = next;
  arm();
  listeners.forEach((listener) => listener());
};

const prune = (): void => {
  const now = Date.now();
  const kept = new Map([...shown].filter(([, until]) => until > now));
  if (kept.size === shown.size) arm();
  else replace(kept);
};

function arm(): void {
  if (timer !== null) clearTimeout(timer);
  timer = null;
  const next = Math.min(...[...shown.values()].filter(Number.isFinite));
  if (Number.isFinite(next)) timer = setTimeout(prune, Math.max(0, next - Date.now()));
}

export function noteShownProtected(messageId: string, phase: RevealPhase): void {
  const until = phase.phase === 'revealed' ? phase.until : null;
  if (until === null ? !shown.has(messageId) : shown.get(messageId) === until) return;
  const next = new Map(shown);
  if (until === null) next.delete(messageId);
  else next.set(messageId, until);
  replace(next);
}

export function shownProtectedAt(now: number): ReadonlySet<string> {
  return new Set([...shown].filter(([, until]) => until > now).map(([id]) => id));
}

export function subscribeShownProtected(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const shownProtectedSnapshot = (): ReadonlyMap<string, number> => shown;

export function forgetShownProtected(): void {
  if (shown.size === 0) return;
  replace(new Map());
}
