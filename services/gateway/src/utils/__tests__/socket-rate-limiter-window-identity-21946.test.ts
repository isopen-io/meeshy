/**
 * L'IDENTITÉ D'UNE FENÊTRE EST UNE SECONDE, DONC AUCUN BUDGET NE DESCEND SOUS
 * UNE SECONDE (#21946)
 *
 * `spend` rend `window`, l'identité que `giveBack` doit retrouver pour savoir
 * si son jeton appartient encore à la fenêtre vivante. Cette identité est le
 * `reset` du magasin partagé : un instant epoch en **SECONDES**
 * (`Math.ceil(resetAt / 1000)`, `RateLimiter.getRateLimitInfo`).
 *
 * La `Map` d'instance retirée par ce lot comparait des millisecondes, donc
 * n'avait pas cette contrainte. Le magasin de la grappe, lui, impose une
 * précondition de SOUNDNESS :
 *
 * > Deux fenêtres consécutives d'un même budget sont séparées par `windowMs`.
 * > Leurs `reset` ne diffèrent donc que si `windowMs >= 1000`.
 *
 * Sous une fenêtre de 500 ms, la fenêtre suivante porterait la MÊME identité
 * une fois sur deux, et `giveBack` créditerait une fenêtre qui n'a jamais
 * chargé son jeton — exactement la dette que #20795 interdit, réintroduite
 * par un budget qu'on croirait anodin.
 *
 * Le plus court des budgets vaut aujourd'hui 1 000 ms : la précondition tient,
 * **et elle tient de justesse.** C'est pourquoi elle est gelée ici plutôt que
 * laissée à la relecture — rien, dans l'écriture d'un budget neuf, ne fait
 * penser à l'identité d'une fenêtre.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

jest.mock('../logger', () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

import { SOCKET_RATE_LIMITS, type RateLimitConfig } from '../socket-rate-limiter';

/**
 * La borne vient de la GRANULARITÉ de `reset`, pas d'un goût : une seconde.
 * L'écrire ici, et non en ligne, pour que le rouge NOMME la raison.
 */
const GRANULARITE_DE_L_IDENTITE_MS = 1_000;

const budgets = Object.entries(SOCKET_RATE_LIMITS) as ReadonlyArray<readonly [string, RateLimitConfig]>;

describe('L’identité d’une fenêtre impose un plancher à tout budget (#21946)', () => {
  it('le relevé n’est pas vide — une garde négative qui ne balaie rien reste verte', () => {
    expect(budgets.length).toBeGreaterThan(40);
  });

  it('aucun budget ne descend sous la granularité de l’identité de fenêtre', () => {
    const trop_courts = budgets
      .filter(([, config]) => config.windowMs < GRANULARITE_DE_L_IDENTITE_MS)
      .map(([nom, config]) => `${nom} (${config.windowMs} ms)`);

    expect(trop_courts).toEqual([]);
  });

  it('chaque budget porte les trois champs dont le seau est construit', () => {
    const incomplets = budgets
      .filter(
        ([, config]) =>
          !Number.isFinite(config.maxRequests) ||
          config.maxRequests <= 0 ||
          !Number.isFinite(config.windowMs) ||
          typeof config.keyPrefix !== 'string' ||
          config.keyPrefix.length === 0
      )
      .map(([nom]) => nom);

    expect(incomplets).toEqual([]);
  });

  /**
   * Un seau est clé par `keyPrefix` : deux budgets qui le partagent
   * partageraient leur FENÊTRE, et le plus serré des deux imposerait son
   * plafond à l'autre en silence.
   */
  it('deux budgets ne partagent jamais un keyPrefix', () => {
    const vus = new Map<string, string[]>();
    for (const [nom, config] of budgets) {
      const prefixe = config.keyPrefix ?? 'socket';
      vus.set(prefixe, [...(vus.get(prefixe) ?? []), nom]);
    }

    const partages = [...vus.entries()]
      .filter(([, noms]) => noms.length > 1)
      .map(([prefixe, noms]) => `${prefixe} ← ${noms.join(', ')}`);

    expect(partages).toEqual([]);
  });
});

/**
 * LA TABLE N'EST PAS LA POPULATION — et c'est la leçon 261 appliquée à ce lot.
 *
 * Les quatre témoins ci-dessus balaient `SOCKET_RATE_LIMITS`, donc ils portent
 * deux affirmations : « ces budgets tiennent l'invariant » (vérifiable) et « ce
 * sont les budgets du dépôt » (**faux**). Mesuré : **huit** budgets de
 * production vivent HORS de la table, déclarés chez leur handler —
 * `socket:comment:{reaction,reaction-replay,sync}`,
 * `socket:post:{reaction,reaction-replay,room}`, `socket:e2ee:signal`,
 * `socket:e2ee:verification` — et ils passent par le MÊME `spend`, donc par la
 * même identité de fenêtre et le même cache de seaux clé par `keyPrefix`.
 *
 * Un seau étant caché par son SEUL `keyPrefix`, deux budgets qui le partagent
 * partagent leur fenêtre ET leur plafond : le premier à construire gagne, et
 * impose son `maxRequests` à l'autre **en silence**. L'unicité doit donc se
 * vérifier sur l'UNION, jamais sur la table.
 *
 * Le balayage lit les LITTÉRAUX du source : c'est ce qui est décidable
 * statiquement. Ses trois limites sont écrites plutôt que tues, parce qu'une
 * limite non dite se relit comme une couverture :
 *
 * - un budget dont `keyPrefix` n'est pas un littéral n'est pas jugé ;
 * - les motifs interdisent les accolades IMBRIQUÉES, donc un budget qui
 *   porterait un objet en champ (`message: { … }`) échapperait au relevé ;
 * - un budget composé par SPREAD (`REACTION_SYNC`, qui étale
 *   `REACTION_SYNC_BUDGET`) n'est vu que par les témoins qui parcourent la
 *   TABLE, jamais par ce balayage.
 */
describe('l’invariant tient sur TOUS les budgets, pas sur la seule table (#21946)', () => {
  const racine = join(__dirname, '..', '..');

  const sourcesDeProduction = (): readonly string[] => {
    const trouves: string[] = [];
    const descendre = (dossier: string): void => {
      for (const entree of readdirSync(dossier, { withFileTypes: true })) {
        const chemin = join(dossier, entree.name);
        if (entree.isDirectory()) {
          if (entree.name === 'node_modules' || entree.name === '__tests__') continue;
          descendre(chemin);
          continue;
        }
        if (!entree.name.endsWith('.ts') || entree.name.endsWith('.test.ts')) continue;
        trouves.push(chemin);
      }
    };
    descendre(racine);
    return trouves;
  };

  type BudgetReleve = { readonly keyPrefix: string; readonly windowMs: number | null; readonly fichier: string };

  const relever = (): readonly BudgetReleve[] => {
    const motifs = [
      /\{[^{}]*maxRequests\s*:[^{}]*keyPrefix\s*:\s*'([^']+)'[^{}]*\}/g,
      /\{[^{}]*keyPrefix\s*:\s*'([^']+)'[^{}]*maxRequests\s*:[^{}]*\}/g,
    ];
    // UNE LISTE DÉDOUBLONNÉE PAR POSITION — et ce commentaire porte DEUX
    // versions du même défaut, parce qu'il a été commis deux fois.
    //
    // 1. Le premier jet dédoublonnait par `keyPrefix` seul, c'est-à-dire **par
    //    la clé dont ce balayage teste l'unicité** : une collision ÉCRASAIT
    //    l'entrée qui devait la révéler.
    // 2. Le second a dédoublonné par `fichier + keyPrefix` — ce qui a fermé la
    //    collision ENTRE fichiers et laissé grande ouverte celle d'un MÊME
    //    fichier. Mesuré par l'audit adversarial du lot : un second budget
    //    `socket:post:room` ajouté dans `PostReactionHandler.ts`, donc un
    //    plafond de 1 imposé en silence à la salle de post, laissait **8 témoins
    //    sur 8 VERTS**.
    //
    // La propriété reste la même à chaque fois : *un instrument qui NORMALISE
    // ce qu'il mesure ne le mesure plus* — et la corriger à un niveau ne la
    // corrige pas au niveau du dessous.
    //
    // La POSITION est le seul dédoublonnage neutre : il ne sert qu'à ne pas
    // compter deux fois le littéral qu'un second motif rattraperait, et il ne
    // peut pas confondre deux littéraux distincts.
    const releves: BudgetReleve[] = [];
    const vus = new Set<string>();
    for (const fichier of sourcesDeProduction()) {
      const source = readFileSync(fichier, 'utf-8');
      for (const motif of motifs) {
        motif.lastIndex = 0;
        let trouve: RegExpExecArray | null;
        while ((trouve = motif.exec(source)) !== null) {
          const site = `${fichier}::${trouve.index}`;
          if (vus.has(site)) continue;
          vus.add(site);
          const fenetre = /windowMs\s*:\s*([0-9_]+)/.exec(trouve[0]);
          releves.push({
            keyPrefix: trouve[1],
            windowMs: fenetre ? Number(fenetre[1].replace(/_/g, '')) : null,
            fichier,
          });
        }
      }
    }
    return releves;
  };

  it('le balayage trouve au moins les budgets de la table — sinon il ne balaie rien', () => {
    const releves = relever();
    expect(releves.length).toBeGreaterThanOrEqual(budgets.length);
  });

  it('il trouve bien des budgets DÉCLARÉS HORS de la table', () => {
    const horsTable = relever().filter((b) => !b.fichier.endsWith('socket-rate-limiter.ts'));

    // Si ce compte tombe à zéro, c'est que le balayage a cessé de voir les
    // handlers — pas que les budgets ont déménagé.
    expect(horsTable.length).toBeGreaterThan(0);
  });

  it('aucun budget du dépôt ne descend sous la granularité de l’identité de fenêtre', () => {
    const trop_courts = relever()
      .filter((b) => b.windowMs !== null && b.windowMs < GRANULARITE_DE_L_IDENTITE_MS)
      .map((b) => `${b.keyPrefix} (${b.windowMs} ms, ${b.fichier})`);

    expect(trop_courts).toEqual([]);
  });

  it('aucun keyPrefix n’est déclaré deux fois dans le dépôt', () => {
    const parPrefixe = new Map<string, string[]>();
    for (const budget of relever()) {
      parPrefixe.set(budget.keyPrefix, [...(parPrefixe.get(budget.keyPrefix) ?? []), budget.fichier]);
    }

    const collisions = [...parPrefixe.entries()]
      .filter(([, fichiers]) => fichiers.length > 1)
      .map(([prefixe, fichiers]) => `${prefixe} ← ${fichiers.join(', ')}`);

    expect(collisions).toEqual([]);
  });
});
