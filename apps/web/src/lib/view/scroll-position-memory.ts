/**
 * LA MÉMOIRE DES POSITIONS DE DÉFILEMENT, BORNÉE (#6282) — l'unique politique
 * du dépôt : au-delà du plafond, l'adresse la moins récemment lue ou écrite
 * sort. Chaque consommateur (scrollport, routeur, écrans du jeu) tient SA
 * mémoire, aucun ne réécrit la règle.
 */
export const SCROLL_POSITION_CAPACITY = 40;

export type ScrollPositionMemory = {
  readonly get: (key: string) => number | undefined;
  readonly set: (key: string, top: number) => void;
};

export function createScrollPositionMemory(capacity: number = SCROLL_POSITION_CAPACITY): ScrollPositionMemory {
  const positions = new Map<string, number>();

  const set = (key: string, top: number): void => {
    positions.delete(key);
    positions.set(key, top);
    const oldest = positions.keys().next().value;
    if (positions.size > capacity && oldest !== undefined) positions.delete(oldest);
  };

  return {
    get: (key) => {
      const top = positions.get(key);
      if (top !== undefined) set(key, top);
      return top;
    },
    set,
  };
}
