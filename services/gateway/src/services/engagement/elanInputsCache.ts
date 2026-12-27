import type { EngagementAxisFamily } from '@meeshy/shared/types/engagement';

/**
 * Durée de validité des entrées de l'élan (#5749) : trois lectures que chaque
 * geste crédité paierait sinon sur la voie chaude. La fenêtre glissante est de
 * sept JOURS et l'assise ne bouge qu'au franchissement d'un palier. Ce qui change
 * le montant d'un crédit sur-le-champ se signale : `noteFamily` et `forget`.
 */
const ELAN_CACHE_TTL_MS = 60 * 1000;

const ELAN_CACHE_MAX_ENTRIES = 10_000;

/**
 * Les entrées de l'élan, BRUTES : les seuils de badge et non leur décompte, pour
 * que le seuil « badge élevé » du barème s'applique à la lecture — un barème
 * réglé entre deux gestes ne sert pas un décompte calculé sous l'ancien.
 * `engagementScore` fixe le NIVEAU, donc le plafond de facteur (`levelCaps`) ;
 * `timezone` fixe le jour civil de l'état par conversation.
 */
export type ElanInputs = {
  readonly recentFamilies: readonly EngagementAxisFamily[];
  readonly achievementCount: number;
  readonly badgeThresholds: readonly number[];
  /** Les étincelles en POCHE, la base du niveau (#10892, `levelSparksOf`) — la frappe le fait baisser. */
  readonly engagementScore: number;
  /** Le plus haut niveau du cycle (#9377) ; `null` pour un compte antérieur au jeu. */
  readonly levelRecord: number | null;
  /** Le niveau max à vie (#10846), qui survit au prestige ; `null` avant son premier relevé. */
  readonly levelMaxLifetime: number | null;
  readonly timezone: string | null;
  /** Un e-mail ou un téléphone vérifié — ce qui ouvre les gros poids en entier. */
  readonly verified: boolean;
  /** Le crédité est un COMPTE — la clé de participant d'un invité de lien n'en est pas un (#9569). */
  readonly isAccount: boolean;
};

type Entry = { readonly inputs: ElanInputs; readonly windowDays: number; readonly expiresAt: number };

export class ElanInputsCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly maxEntries: number = ELAN_CACHE_MAX_ENTRIES) {}

  get(userId: string, windowDays: number, now: number): ElanInputs | null {
    const entry = this.entries.get(userId);
    return entry && entry.windowDays === windowDays && entry.expiresAt > now ? entry.inputs : null;
  }

  /** `now` : l'heure d'AVANT les lectures. La plus ancienne entrée cède la place quand aucune n'est périmée. */
  set(userId: string, windowDays: number, inputs: ElanInputs, now: number): void {
    this.entries.delete(userId);
    if (this.entries.size >= this.maxEntries) this.makeRoom(now);
    this.entries.set(userId, { inputs, windowDays, expiresAt: now + ELAN_CACHE_TTL_MS });
  }

  /** Un geste vient d'être crédité : sa famille compte pour le geste suivant, quel que soit le module qui le crédite. */
  noteFamily(userId: string, family: EngagementAxisFamily | null): void {
    const entry = this.entries.get(userId);
    if (!entry || family === null || entry.inputs.recentFamilies.includes(family)) return;
    this.entries.set(userId, { ...entry, inputs: { ...entry.inputs, recentFamilies: [...entry.inputs.recentFamilies, family] } });
  }

  /** Une coordonnée prouvée ou un palier gravé : le prochain crédit relit le compte. */
  forget(userId: string): void {
    this.entries.delete(userId);
  }

  private makeRoom(now: number): void {
    for (const [userId, { expiresAt }] of this.entries) {
      if (expiresAt <= now) this.entries.delete(userId);
    }
    if (this.entries.size < this.maxEntries) return;
    const [oldest] = this.entries.keys();
    if (oldest !== undefined) this.entries.delete(oldest);
  }
}

const cachesByClient = new WeakMap<object, ElanInputsCache>();

/**
 * UN cache par client Prisma (#26482), comme `engagementScaleServiceFor` : chaque
 * module construit son moteur, et relisait les mêmes trois lignes du même compte.
 */
export function elanInputsCacheFor(prisma: object): ElanInputsCache {
  const existing = cachesByClient.get(prisma);
  if (existing) return existing;
  const created = new ElanInputsCache();
  cachesByClient.set(prisma, created);
  return created;
}
