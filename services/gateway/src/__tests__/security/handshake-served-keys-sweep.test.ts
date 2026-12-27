/**
 * Balayage des LECTEURS du handshake d'une socket (#23701).
 *
 * `scrubHandshakeCredentials` (`socketio/utils/handshake-credentials.ts`) retire
 * du handshake tout ce qu'aucun lecteur ne consomme, parce que l'adaptateur
 * Redis publie le handshake ENTIER à chaque lecture de grappe. Il le fait par
 * une liste BLANCHE, et une liste blanche est une affirmation sur les LECTEURS :
 * « ces clés sont les seules que quelqu'un lit ». C'est cette affirmation que ce
 * cliquet tient.
 *
 * Il la tient dans le seul sens qui compte. Une liste blanche trop LARGE se voit
 * — une créance repasse, et le témoin de la charge publiée tombe. Une liste
 * blanche trop ÉTROITE ne se voit pas : le lecteur reçoit `undefined`, et un
 * `undefined` ne lève pas. `readClientCapabilities` rend l'ensemble VIDE, donc
 * la passerelle cesse d'émettre `call:frame-selected` aux clients qui savent le
 * tenir — sans une ligne de journal. **C'est un vert qui ne pose aucune
 * question**, et c'est la raison d'être de ce fichier.
 *
 * Chaque site déclare DEUX choses, et la seconde est celle qui décide :
 *
 *  - les CLÉS qu'il consomme ;
 *  - QUAND il lit — `pendant-auth` (ses clés peuvent être n'importe quoi : le
 *    retrait a lieu en sortant de la porte) ou `apres-auth` (ses clés doivent
 *    être servies, sans quoi il lira `undefined`).
 *
 * CE QU'IL NE VOIT PAS, écrit pour qu'il ne se relise pas comme une garde
 * complète :
 *
 *  - **`packages/shared` est hors portée, et pour une raison vérifiable** : rien
 *    n'y touche un handshake. `readClientSessionAuth`, `readClientCapabilities`
 *    et leurs voisines prennent `auth: unknown` en PARAMÈTRE — les clés qu'elles
 *    lisent sont portées par la déclaration du site de la passerelle qui leur
 *    passe l'objet. Mesuré : les seules occurrences de « handshake » sous
 *    `packages/shared` sont des doc-comments.
 *  - **Un site dont la clé n'est pas un littéral** (une variable, un paramètre)
 *    n'a pas de clé à extraire : le balayage ne confronte alors que la
 *    déclaration, et ne peut pas dire qu'elle est complète. Aucun site du dépôt
 *    n'est dans ce cas aujourd'hui ; la colonne existe pour que le lot suivant
 *    voie la limite.
 *  - Il juge le site d'APPEL, jamais la fonction appelée : un lecteur partagé
 *    qui gagnerait une clé ailleurs ne le ferait pas tomber.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import {
  HANDSHAKE_AUTH_SERVED_KEYS,
  HANDSHAKE_HEADERS_SERVED_KEYS,
  HANDSHAKE_QUERY_SERVED_KEYS,
} from '../../socketio/utils/handshake-credentials';

const SRC_ROOT = join(__dirname, '..', '..');

type Field = 'auth' | 'headers' | 'query';

/** `*` = l'objet ENTIER est passé à un lecteur : la clé vit chez l'appelé. */
type ExtractedKey = string;

type Reader = {
  /** Les clés que ce site consomme, directement ou par le lecteur qu'il appelle. */
  readonly cles: readonly string[];
  /**
   * `pendant-auth` — lu DANS la porte d'authentification, donc avant le retrait.
   * `apres-auth` — lu après, ou sur une socket DISTANTE : ses clés doivent être servies.
   */
  readonly quand: 'pendant-auth' | 'apres-auth';
  /** Ce que le site fait de ces clés — en clair, pour le lot suivant. */
  readonly role: string;
};

const SERVED: Readonly<Record<Field, readonly string[]>> = {
  auth: HANDSHAKE_AUTH_SERVED_KEYS,
  headers: HANDSHAKE_HEADERS_SERVED_KEYS,
  query: HANDSHAKE_QUERY_SERVED_KEYS,
};

/** Un site = `chemin relatif` + `champ` lu. */
const READERS: Readonly<Record<string, Reader>> = {
  'socketio/utils/socket-helpers.ts#auth': {
    cles: ['token', 'authToken', 'sessionToken'],
    quand: 'pendant-auth',
    role: 'extrait le JWT et le jeton de session — les créances mêmes que le retrait efface ensuite',
  },
  'socketio/utils/socket-helpers.ts#headers': {
    cles: ['authorization', 'x-session-token'],
    quand: 'pendant-auth',
    role: 'les mêmes créances, dans leur forme en-tête',
  },
  'socketio/handlers/AuthHandler.ts#auth': {
    cles: ['client'],
    quand: 'pendant-auth',
    role: 'relevé de session (`readClientSessionAuth`) écrit sur la ligne `UserSession`',
  },
  'middleware/app-version-floor.ts#auth': {
    cles: ['client'],
    quand: 'pendant-auth',
    role: 'plancher de version — refuse le handshake sous le plancher natif',
  },
  'socketio/call-live-frame-events.ts#auth': {
    cles: ['capabilities'],
    quand: 'apres-auth',
    role: 'lit les capacités sur le RÉSULTAT d’un `fetchSockets()`, donc sur une socket DISTANTE — c’est le site qui interdit de vider `auth` en bloc',
  },
  'socketio/utils/attested-address.ts#headers': {
    cles: ['x-forwarded-for'],
    quand: 'apres-auth',
    role: 'adresse attestée — l’authentification MANUELLE y limite son débit, APRÈS la porte automatique',
  },
  'socketio/call-device-signature.ts#headers': {
    cles: ['user-agent', 'x-meeshy-platform'],
    quand: 'apres-auth',
    role: 'signature d’appareil d’un appel repris, lue aussi sur les sockets DISTANTES d’un `fetchSockets()` (#26712)',
  },
  'socketio/utils/handshake-credentials.ts#auth': {
    cles: [...HANDSHAKE_AUTH_SERVED_KEYS],
    quand: 'apres-auth',
    role: 'le retrait lui-même : c’est ce site qui ÉCRIT la liste blanche de `auth`',
  },
  'socketio/utils/handshake-credentials.ts#headers': {
    cles: [...HANDSHAKE_HEADERS_SERVED_KEYS],
    quand: 'apres-auth',
    role: 'le retrait lui-même : la liste blanche des en-têtes : adresse attestée et signature d’appareil, aucune créance',
  },
  'socketio/utils/handshake-credentials.ts#query': {
    cles: [...HANDSHAKE_QUERY_SERVED_KEYS],
    quand: 'apres-auth',
    role: 'le retrait lui-même : `query` n’a aucun lecteur dans le dépôt, donc il part en entier',
  },
};

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');

const productionFiles = (dir: string): readonly string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return entry === '__tests__' ? [] : productionFiles(full);
    return entry.endsWith('.ts') && !entry.endsWith('.test.ts') ? [full] : [];
  });

const HANDSHAKE_FIELD = /handshake\s*\??\s*\.\s*(auth|headers|query)\b([\s\S]{0,40})/g;

/** Ce qui suit immédiatement le champ dit la clé lue — ou `*` pour l'objet entier. */
const keyAfterField = (tail: string): ExtractedKey => {
  const member = /^\s*\??\s*\.\s*([A-Za-z_$][\w$]*)/.exec(tail);
  if (member !== null) return member[1];
  const indexed = /^\s*\??\s*\.?\s*\[\s*'([^']+)'\s*\]/.exec(tail);
  if (indexed !== null) return indexed[1];
  return '*';
};

type Site = { readonly site: string; readonly field: Field; readonly keys: ReadonlySet<ExtractedKey> };

const sweep = (): readonly Site[] => {
  const perSite = new Map<string, { field: Field; keys: Set<ExtractedKey> }>();
  for (const file of productionFiles(SRC_ROOT)) {
    const source = stripComments(readFileSync(file, 'utf8'));
    for (const match of source.matchAll(HANDSHAKE_FIELD)) {
      const field = match[1] as Field;
      const site = `${relative(SRC_ROOT, file).split('\\').join('/')}#${field}`;
      const entry = perSite.get(site) ?? { field, keys: new Set<ExtractedKey>() };
      entry.keys.add(keyAfterField(match[2]));
      perSite.set(site, entry);
    }
  }
  return [...perSite].map(([site, { field, keys }]) => ({ site, field, keys }));
};

describe('les lecteurs du handshake sont déclarés, et la liste blanche les sert (#23701)', () => {
  const sites = sweep();

  it('le balayage voit un corpus SUBSTANTIEL — sans quoi tout le reste est vide de sens', () => {
    expect(sites.length).toBeGreaterThanOrEqual(6);
  });

  it('aucun lecteur non déclaré : un site neuf se déclare, il ne s’ajoute pas en silence', () => {
    const undeclared = sites.map(({ site }) => site).filter((site) => READERS[site] === undefined);

    expect(undeclared).toEqual([]);
  });

  it('aucune déclaration ORPHELINE : un lecteur retiré sort de l’inventaire', () => {
    const seen = new Set(sites.map(({ site }) => site));
    const orphans = Object.keys(READERS).filter((site) => !seen.has(site));

    expect(orphans).toEqual([]);
  });

  it('un site qui lit APRÈS l’authentification ne lit que des clés SERVIES — sinon il lira `undefined`', () => {
    const starved = Object.entries(READERS)
      .filter(([, reader]) => reader.quand === 'apres-auth')
      .flatMap(([site, reader]) => {
        const field = site.split('#')[1] as Field;
        return reader.cles
          .filter((key) => !SERVED[field].includes(key))
          .map((key) => `${site} lit « ${key} », que la liste blanche ne sert pas`);
      });

    expect(starved).toEqual([]);
  });

  it('chaque clé LITTÉRALE lue par un site figure dans sa déclaration', () => {
    const undeclared = sites.flatMap(({ site, keys }) => {
      const reader = READERS[site];
      if (reader === undefined) return [];
      return [...keys]
        .filter((key) => key !== '*' && !reader.cles.includes(key))
        .map((key) => `${site} lit « ${key} » sans le déclarer`);
    });

    expect(undeclared).toEqual([]);
  });

  it('chaque déclaration dit son RÔLE — un inventaire muet se relit comme une autorisation', () => {
    const mute = Object.entries(READERS)
      .filter(([, reader]) => reader.role.trim().length < 20)
      .map(([site]) => site);

    expect(mute).toEqual([]);
  });
});
