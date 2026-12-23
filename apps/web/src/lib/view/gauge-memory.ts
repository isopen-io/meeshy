/**
 * LA MÉMOIRE DES JAUGES DU JEU, BORNÉE (#25516) — une jauge rejoue son
 * remplissage depuis sa valeur précédente (#9563). Les clés naissent par
 * mission, saison et archive, et les missions changent chaque jour : sans
 * borne, la table grossissait tant que l'onglet restait ouvert. Elle garde les
 * `GAUGE_MEMORY_LIMIT` jauges vues le plus récemment (ordre d'insertion d'une
 * `Map`, une clé relue ou réécrite repasse en tête) ; une jauge oubliée
 * remonte de zéro, comme à sa première ouverture.
 */
export const GAUGE_MEMORY_LIMIT = 64;

export type GaugeMemory = {
  readonly recall: (key: string) => number | undefined;
  readonly remember: (key: string, value: number) => void;
  readonly size: () => number;
};

export function createGaugeMemory(limit: number = GAUGE_MEMORY_LIMIT): GaugeMemory {
  const values = new Map<string, number>();
  const touch = (key: string, value: number) => {
    values.delete(key);
    values.set(key, value);
  };
  return {
    recall: (key) => {
      const value = values.get(key);
      if (value !== undefined) touch(key, value);
      return value;
    },
    remember: (key, value) => {
      touch(key, value);
      const oldest = values.size > limit ? values.keys().next().value : undefined;
      if (oldest !== undefined) values.delete(oldest);
    },
    size: () => values.size,
  };
}
