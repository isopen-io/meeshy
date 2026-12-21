/**
 * Balayage de l'INVARIANT qui rend `isConversationClosed` complète (#23469).
 *
 * `isConversationClosed` (`services/messaging/conversationWriteAdmission.ts`)
 * est la loi d'admission en écriture d'une conversation. Elle rend
 * `isActive === false || closedAt != null` et **ne nomme pas `deletedAt`** —
 * et pourtant elle refuse bien toute conversation OBSOLÈTE (#14643), parce
 * qu'aucune ligne ne porte `deletedAt` sans porter aussi les deux autres.
 *
 * La loi est donc complète par un invariant d'ÉCRITURE, tenu par deux
 * disciplines de site que rien n'oblige un site futur à reprendre. L'état
 * interdit est `{ deletedAt ≠ null, isActive: true, closedAt: null }`, et on y
 * arrive par DEUX chemins, pas un :
 *
 *  - ÉCRITURE — poser `deletedAt` sans poser `isActive: false` ni `closedAt` ;
 *  - RÉOUVERTURE — remettre `isActive` vrai ou `closedAt` à `null` sur une
 *    ligne qui porte DÉJÀ `deletedAt`.
 *
 * La seconde moitié n'était pas dans l'énoncé de l'issue. Elle est tenue, et
 * testée par ailleurs (`admin-conversation-settings-sovereign.test.ts`, le
 * `409 CONVERSATION_OBSOLETE`) ; ce cliquet ne la retest pas — il garde que le
 * site qui PEUT rouvrir porte toujours la déclaration de refus, et qu'aucun
 * autre site ne gagne ce pouvoir en silence.
 *
 * Le jour où la porte s'ouvre, elle s'ouvre pour TOUS les appelants de
 * `isConversationClosed` à la fois : l'admission d'écriture de chaque transport
 * de message, et la garde d'entrée des déclarations de capture (#23402, #23406)
 * — dont le `select` ne lit, précisément, que `isActive` et `closedAt`.
 *
 * CE QU'IL NE VOIT PAS, écrit pour qu'il ne se relise pas comme une garde
 * complète : une écriture dont le `data` n'est pas un littéral et dont la
 * résolution change **sans que son fichier bouge** — le composeur partagé
 * gagnant une colonne ailleurs. Le balayage juge le SITE D'APPEL, pas la
 * fonction appelée ; la colonne `indecidable` rend cette limite visible au lot
 * suivant, et c'est tout ce qu'elle peut faire. Mesuré le 2026-12-12 : aucune
 * écriture de `Conversation` par `$runCommandRaw` n'existe (les trois de
 * `obsoleteConversation.ts` portent sur `Notification`), et ni `services/agent`
 * ni `scripts/` n'écrivent `Conversation` du tout.
 *
 * `delete` et `deleteMany` sont hors du discriminant, et c'est un choix : une
 * ligne RETIRÉE ne peut pas porter l'état interdit. `worldSeedOperations.ts`
 * en porte un (mode purge) — il efface la conversation entière, il ne la laisse
 * pas dans un état intermédiaire.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

const SRC_ROOT = join(__dirname, '..', '..');

const WRITE = /\.conversation\.(create|createMany|update|updateMany|upsert)\(/g;
const TERMINAL_COLUMN = /\b(isActive|closedAt|deletedAt)\s*:/;

/** L'unique producteur du refus d'obsolescence : sa présence DÉCLARE la garde. */
const OBSOLESCENCE_REFUSAL = /CONVERSATION_OBSOLETE/;

type Role =
  /** Pose `deletedAt` : son `data` doit poser les trois colonnes ensemble. */
  | { readonly kind: 'obsolescence' }
  /** Peut rendre `isActive` vrai ou `closedAt` nul sur une ligne EXISTANTE. */
  | { readonly kind: 'rouvre'; readonly why: string }
  /** Ne fait que FERMER : hors d'atteinte de l'état interdit. */
  | { readonly kind: 'ferme' }
  /** Une ligne NEUVE n'a pas de `deletedAt` à contredire. */
  | { readonly kind: 'naissance' }
  /** `data` non littéral : le balayage ne juge pas, la résolution est écrite. */
  | { readonly kind: 'indecidable'; readonly resolution: string };

/**
 * Clé = `fichier#rang-de-l-écriture-dans-le-fichier`. Stable à l'édition, et
 * PAS à l'élargissement du discriminant : un lot qui touche `TERMINAL_COLUMN`
 * reclasse l'inventaire entier au lieu de l'étendre.
 */
const SITES: Readonly<Record<string, Role>> = {
  'services/conversations/obsoleteConversation.ts#1': { kind: 'obsolescence' },

  'routes/admin/conversation-settings-sovereign.ts#1': {
    kind: 'rouvre',
    why: "le seul site du dépôt qui puisse poser `isActive: true` ou `closedAt: null` sur une ligne existante (bascule souveraine d'un administrateur) ; il refuse en 409 quand `deletedAt` est posé",
  },

  'routes/conversations/core-lifecycle.ts#2': { kind: 'ferme' },
  'routes/conversations/delete-for-me.ts#1': { kind: 'ferme' },
  'routes/conversations/leave.ts#1': { kind: 'ferme' },
  'services/world/worldSeedOperations.ts#1': { kind: 'ferme' },

  'services/InitService.ts#1': { kind: 'naissance' },
  'services/InitService.ts#2': { kind: 'naissance' },
  'services/InitService.ts#3': { kind: 'naissance' },
  'services/world/worldConversation.ts#2': { kind: 'naissance' },

  'routes/conversations/core-lifecycle.ts#1': {
    kind: 'indecidable',
    resolution:
      "`data: updateData`, rendu par `composeConversationUpdate` (`services/conversations/conversation-metadata-update.ts`) : huit champs de métadonnées (titre, description, avatar, bannière, rôle d'écriture, canal d'annonce, mode lent, traduction auto) et aucune des trois colonnes",
  },
  'services/conversations/encryptionRegime.ts#1': {
    kind: 'indecidable',
    resolution:
      '`data: switchData(change)`, fonction du MÊME fichier : cinq à six colonnes de chiffrement (`encryptionMode`, `encryptionProtocol`, `encryptionEnabledAt`, `encryptionEnabledBy`, `serverEncryptionKeyId`, `encryptionEpoch`) et aucune des trois colonnes',
  },
  'services/world/worldConversation.ts#1': {
    kind: 'indecidable',
    resolution:
      "`data: missing`, rendu par `missingWorldBranding` (`services/world/worldBranding.ts`) : `avatar` et `banner` seulement, et seulement ceux qui MANQUENT à la conversation du monde",
  },
};

function productionFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : productionFiles(path);
    return name.endsWith('.ts') && !name.endsWith('.test.ts') && !name.endsWith('.d.ts') ? [path] : [];
  });
}

/** Le texte entre `open` et son `close` APPARIÉ, bornes incluses ; `null` si non apparié. */
function balanced(source: string, from: number, open: string, close: string): string | null {
  let depth = 0;
  for (let i = from; i < source.length; i += 1) {
    if (source[i] === open) depth += 1;
    else if (source[i] === close) {
      depth -= 1;
      if (depth === 0) return source.slice(from, i + 1);
    }
  }
  return null;
}

type Site = { readonly key: string; readonly verb: string; readonly data: string | null };

/**
 * Le `data` d'une écriture, OU `null` quand il n'est pas un objet littéral posé
 * sur place. Un `data` absent (un `create` sans `data` n'existe pas, mais un
 * `upsert` porte `create`/`update`) compte comme non littéral : on ne devine
 * pas.
 */
function literalData(argument: string): string | null {
  const at = argument.search(/\bdata\s*:/);
  if (at < 0) return null;
  const brace = argument.indexOf('{', at);
  const afterColon = argument.indexOf(':', at) + 1;
  if (brace < 0 || brace > afterColon + 5) return null;
  return balanced(argument, brace, '{', '}');
}

function sitesOf(path: string): readonly Site[] {
  const source = readFileSync(path, 'utf8');
  const file = relative(SRC_ROOT, path).split('\\').join('/');
  const found: Site[] = [];
  WRITE.lastIndex = 0;
  for (let match = WRITE.exec(source); match !== null; match = WRITE.exec(source)) {
    const paren = source.indexOf('(', match.index + match[0].length - 1);
    const argument = balanced(source, paren, '(', ')');
    if (argument === null) continue;
    const data = literalData(argument);
    if (data !== null && !TERMINAL_COLUMN.test(data)) continue;
    found.push({ key: `${file}#${found.length + 1}`, verb: match[1], data });
  }
  return found;
}

/**
 * Trié par le MÊME ordre que `Object.keys(SITES).sort()` — l'ordre des unités
 * de code, pas `localeCompare`, qui range `InitService` ailleurs et ferait
 * rougir l'égalité d'inventaire sur un dépôt parfaitement conforme.
 */
const sites: readonly Site[] = productionFiles(SRC_ROOT)
  .flatMap(sitesOf)
  .map((site) => site)
  .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));

const source = (key: string): string => readFileSync(join(SRC_ROOT, key.split('#')[0]), 'utf8');
const flat = (data: string): string => data.replace(/\s+/g, ' ');

describe("l'invariant d'obsolescence d'une conversation est tenu par chacune de ses écritures (#23469)", () => {
  it('le balayage voit bien les écritures connues (un balayage vide resterait vert)', () => {
    const keys = sites.map((site) => site.key);
    expect(keys).toContain('services/conversations/obsoleteConversation.ts#1');
    expect(keys).toContain('routes/admin/conversation-settings-sovereign.ts#1');
    expect(sites.length).toBeGreaterThanOrEqual(13);
  });

  it("l'inventaire est exact : une écriture nouvelle doit répondre « et celle-là, tient-elle l'invariant ? »", () => {
    expect(sites.map((site) => site.key)).toEqual(Object.keys(SITES).sort());
  });

  it('une écriture qui pose `deletedAt` pose `isActive: false` et `closedAt` dans le MÊME `data`', () => {
    const lonely = Object.entries(SITES).flatMap(([key, role]) => {
      if (role.kind !== 'obsolescence') return [];
      const data = sites.find((site) => site.key === key)?.data;
      if (data === undefined || data === null) return [key];
      const text = flat(data);
      const poses =
        /\bdeletedAt\s*:/.test(text) && /\bisActive\s*:\s*false\b/.test(text) && /\bclosedAt\s*:\s*(?!null\b)/.test(text);
      return poses ? [] : [key];
    });
    expect(lonely).toEqual([]);
  });

  it("l'écrivain de `deletedAt` reste UNIQUE : un second ferait de l'invariant une coïncidence", () => {
    const writers = sites.filter((site) => site.data !== null && /\bdeletedAt\s*:/.test(site.data));
    expect(writers.map((site) => site.key)).toEqual(['services/conversations/obsoleteConversation.ts#1']);
  });

  it('un site qui peut ROUVRIR porte la déclaration de refus de son fichier', () => {
    const unguarded = Object.entries(SITES).flatMap(([key, role]) =>
      role.kind === 'rouvre' && !OBSOLESCENCE_REFUSAL.test(source(key)) ? [key] : [],
    );
    expect(unguarded).toEqual([]);
  });

  it("un site `ferme` ne fait que fermer, et un site `naissance` est bien une création : l'inventaire ne mentit pas sur le rôle", () => {
    const misfiled = Object.entries(SITES).flatMap(([key, role]) => {
      const site = sites.find((candidate) => candidate.key === key);
      if (site === undefined) return [key];
      if (role.kind === 'ferme') {
        if (site.data === null) return [key];
        const text = flat(site.data);
        return /\bisActive\s*:\s*false\b/.test(text) && !/\bdeletedAt\s*:/.test(text) && !/\bclosedAt\s*:\s*null\b/.test(text)
          ? []
          : [key];
      }
      if (role.kind === 'naissance') {
        const born = site.verb === 'create' || site.verb === 'createMany';
        return born && site.data !== null && !/\bdeletedAt\s*:/.test(flat(site.data)) ? [] : [key];
      }
      return [];
    });
    expect(misfiled).toEqual([]);
  });

  /**
   * L'implication ne va QUE dans un sens, et c'est le sens utile. `indecidable`
   * exige un `data` non littéral — sinon la colonne sert d'échappatoire à un
   * site que le balayage savait juger. Les trois rôles qui se prononcent sur le
   * CONTENU du `data` exigent l'inverse : un littéral, sans quoi leur verdict
   * ne porte sur rien.
   *
   * `rouvre` est hors des deux, délibérément : le site souverain compose son
   * `data` par un spread local, donc il est non littéral, et sa garde n'est pas
   * dans son `data` mais dans le refus qui le précède — ce que le témoin
   * ci-dessus vérifie, et sa résolution est écrite dans `why`.
   */
  it("`indecidable` exige un `data` non littéral, et un rôle qui juge le `data` exige un littéral", () => {
    const wrong = Object.entries(SITES).flatMap(([key, role]) => {
      const site = sites.find((candidate) => candidate.key === key);
      if (site === undefined) return [key];
      if (role.kind === 'indecidable') return site.data === null ? [] : [key];
      if (role.kind === 'rouvre') return [];
      return site.data === null ? [key] : [];
    });
    expect(wrong).toEqual([]);
  });

  it('une résolution écrite à la main dit ce qu’elle a résolu, et une réouverture dit pourquoi elle peut rouvrir', () => {
    const silent = Object.entries(SITES).flatMap(([key, role]) => {
      if (role.kind === 'indecidable') return role.resolution.length >= 80 ? [] : [key];
      if (role.kind === 'rouvre') return role.why.length >= 60 ? [] : [key];
      return [];
    });
    expect(silent).toEqual([]);
  });
});
