import { arrivedIn } from './send-run-files';
import type { SendRunSnapshot } from './send-sheet-run';

export type SendProgress = {
  readonly snapshot?: SendRunSnapshot;
  /** Monte à chaque progrès : entre deux onglets, l'instantané le plus avancé gagne (#8682). */
  readonly revision?: number;
};

export const revisionOf = ({ revision }: SendProgress): number => revision ?? 0;

/**
 * **LE PLUS AVANCÉ DES DEUX, ET LES ANNULATIONS DES DEUX** (#8682, #26814) — un
 * fichier s'annule depuis n'importe quel onglet, pendant qu'un autre joue
 * l'envoi : son geste ne remplace pas ce qui est déjà parti, et n'est pas
 * perdu non plus. Un fichier déjà monté, lui, ne s'annule plus. Rend `held`
 * lui-même quand `next` n'apprend rien.
 */
export function further<T extends SendProgress>(held: T, next: SendProgress): T | SendProgress {
  const nextLeads = next.snapshot !== undefined && (held.snapshot === undefined || revisionOf(next) > revisionOf(held));
  const [ahead, behind] = nextLeads ? [next, held] : [held, next];
  const { snapshot } = ahead;
  if (snapshot === undefined) return held;
  const known = snapshot.withdrawn ?? [];
  const gone = arrivedIn(snapshot);
  const learned = (behind.snapshot?.withdrawn ?? []).filter((index) => !known.includes(index) && !gone.includes(index));
  if (learned.length === 0) return ahead;
  return { ...ahead, snapshot: { ...snapshot, withdrawn: [...known, ...learned].sort((a, b) => a - b) } };
}
