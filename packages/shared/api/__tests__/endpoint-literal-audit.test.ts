import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  canonicalSwiftLiteral,
  endpointLiteralsIn,
  unmatchedEndpointLiterals,
  type EndpointLiteralSite,
} from '../endpoint-literal-audit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../../..');
const MANIFEST = resolve(REPO_ROOT, 'services/gateway/route-manifest.json');
const CLIENT_ROOTS = [
  resolve(REPO_ROOT, 'packages/MeeshySDK/Sources'),
  resolve(REPO_ROOT, 'apps/ios/Meeshy'),
];
const API_PREFIX = '/api/v1';
const WEB_PUBLIC = resolve(REPO_ROOT, 'apps/web/public');

function servedPaths(): readonly string[] {
  const parsed = JSON.parse(readFileSync(MANIFEST, 'utf8')) as {
    routes: readonly { path: string }[];
  };
  return parsed.routes.map((route) => route.path);
}

/** Ce que l'hôte web publie tel quel : chaque fichier de `apps/web/public`, servi depuis la racine. */
function webStaticFiles(): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(`/${relative(WEB_PUBLIC, full).split(sep).join('/')}`);
    }
  };
  walk(WEB_PUBLIC);
  return out;
}

function swiftFiles(root: string): readonly string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.swift')) out.push(full);
    }
  };
  walk(root);
  return out;
}

describe('canonicalisation — ce que la comparaison doit tolérer', () => {
  it("réduit une interpolation Swift à un segment variable", () => {
    expect(canonicalSwiftLiteral('/conversations/\\(id)/messages')).toBe('/conversations/*/messages');
  });

  it('retire la chaîne de requête, qui ne fait pas partie du chemin', () => {
    expect(canonicalSwiftLiteral('/links?offset=\\(o)&limit=\\(l)')).toBe('/links');
  });
});

describe("l'appariement dénonce ce qui n'est pas servi, et RIEN d'autre", () => {
  const served = ['/api/v1/auth/reset-password', '/api/v1/conversations/:id/messages'];

  it('un chemin servi, écrit en suffixe, passe', () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/auth/reset-password' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1')).toEqual([]);
  });

  it("un chemin que le serveur ne sert pas est DÉNONCÉ — le défaut de #4588", () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'AuthService.swift', line: 42, literal: '/auth/password-reset/reset' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1')).toHaveLength(1);
  });

  it('un paramètre interpolé apparie le `:param` du manifeste', () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/conversations/\\(conversationId)/messages' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1')).toEqual([]);
  });

  /**
   * Le serveur sert une route par CATÉGORIE (`/me/preferences/audio`, `…/video`)
   * et non un `:param`. Le client, lui, interpole une énumération. L'audit ne
   * connaît pas les valeurs qu'elle prend : il ne peut donc que ne pas accuser
   * à tort — c'est la limite assumée, et c'est la migration #4282 qui la ferme,
   * pas une liste d'exemptions.
   */
  it("un segment interpolé apparie une route à segment LITTÉRAL de même forme", () => {
    const catégories = ['/api/v1/me/preferences/audio', '/api/v1/me/preferences/video'];
    const sites: EndpointLiteralSite[] = [
      { file: 'PreferenceService.swift', line: 127, literal: '/me/preferences/\\(category.rawValue)' },
    ];
    expect(unmatchedEndpointLiterals(sites, catégories, '/api/v1')).toEqual([]);
  });

  /**
   * Le joker FINAL d'une route Fastify (`/attachments/file/*`) sert tout le
   * reste du chemin, sur autant de segments qu'il en faut : un fichier rangé
   * sous `vitrine/televerses/…` est servi. Un `:param`, lui, ne vaut qu'UN
   * segment (témoin précédent).
   */
  it('le joker final d’une route sert tout le reste du chemin, et seulement sous son préfixe', () => {
    const servi = ['/api/v1/attachments/file/*'];
    expect(
      unmatchedEndpointLiterals([{ file: 'X.swift', line: 1, literal: '/api/v1/attachments/file/vitrine/televerses' }], servi, '/api/v1')
    ).toEqual([]);
    expect(
      unmatchedEndpointLiterals([{ file: 'X.swift', line: 1, literal: '/api/v1/attachments/other/vitrine' }], servi, '/api/v1')
    ).toHaveLength(1);
    expect(
      unmatchedEndpointLiterals([{ file: 'X.swift', line: 1, literal: '/api/v1/attachments/file' }], servi, '/api/v1')
    ).toHaveLength(1);
  });

  /**
   * `MediaCacheIdentity` CHERCHE `/attachments/signed/` dans une adresse que le
   * serveur a rendue : un littéral fini par `/` désigne un DÉBUT de route.
   */
  it('un littéral fini par « / » désigne le début, à l’identique, d’une route plus longue', () => {
    const servi = ['/api/v1/attachments/signed/:token/*', '/api/v1/users/:id/avatar'];
    const relevés = (literal: string) => unmatchedEndpointLiterals([{ file: 'X.swift', line: 1, literal }], servi, '/api/v1');
    expect(relevés('/attachments/signed/')).toEqual([]);
    expect(relevés('/attachments/signed')).toHaveLength(1);
    expect(relevés('/attachments/signee/')).toHaveLength(1);
    expect(relevés('/users/inconnu/')).toHaveLength(1);
    expect(relevés('/users/\\(id)/')).toEqual([]);
  });

  it("mais un segment interpolé ne fabrique pas une route d'une AUTRE forme", () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/me/preferences/\\(a)/\\(b)' },
    ];
    expect(
      unmatchedEndpointLiterals(sites, ['/api/v1/me/preferences/audio'], '/api/v1')
    ).toHaveLength(1);
  });
});

describe("un client lit aussi des FICHIERS que l'hôte web publie", () => {
  const served = ['/api/v1/auth/login'];
  const published = ['/stickers/catalogue/films.json', '/stickers/catalogue/core.json', '/stickers/catalogue/fr.json'];

  it('un fichier publié désigne quelque chose, sans être une route de la passerelle', () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'StickerFilmIndex.swift', line: 75, literal: '/stickers/catalogue/films.json' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1')).toHaveLength(1);
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1', published)).toEqual([]);
  });

  it("un fichier que l'hôte ne publie pas reste DÉNONCÉ", () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/stickers/catalogue/films-v2.json' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1', published)).toHaveLength(1);
  });

  it('un nom de fichier interpolé apparie un fichier publié de même forme, et seulement de même forme', () => {
    const json: EndpointLiteralSite[] = [
      { file: 'StickerCatalogueStore.swift', line: 94, literal: '/stickers/catalogue/\\(name).json' },
    ];
    const lottie: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/stickers/catalogue/\\(name).lottie' },
    ];
    expect(unmatchedEndpointLiterals(json, served, '/api/v1', published)).toEqual([]);
    expect(unmatchedEndpointLiterals(lottie, served, '/api/v1', published)).toHaveLength(1);
  });

  it("un fichier publié ne se cherche jamais sous le préfixe de l'API", () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/api/v1/stickers/catalogue/films.json' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1', published)).toHaveLength(1);
  });

  it("un dossier publié n'est pas un fichier : le chemin doit désigner le fichier en entier", () => {
    const sites: EndpointLiteralSite[] = [
      { file: 'X.swift', line: 1, literal: '/stickers/catalogue' },
    ];
    expect(unmatchedEndpointLiterals(sites, served, '/api/v1', published)).toHaveLength(1);
  });
});

describe("le détecteur distingue un chemin d'API d'un chemin de FICHIER", () => {
  /**
   * Toute route du manifeste commence par un segment en minuscules ; les
   * segments de conteneur iOS (`/Data/Application/`, `/Library/`, `/Users/`,
   * `/Documents/`) commencent par une majuscule. Règle générale, pas une liste.
   */
  it('un fragment de chemin du système de fichiers iOS n\u2019est pas un littéral d\u2019endpoint', () => {
    const source = 'let marker = "/Data/Application/"\nlet lib = "/Library/Caches/stories"\n';
    expect(endpointLiteralsIn('StoryPublishQueue.swift', source)).toEqual([]);
  });

  it('un vrai chemin d\u2019API inconnu reste relevé, puis dénoncé', () => {
    const sites = endpointLiteralsIn('X.swift', 'let p = "/data/application/"\n');
    expect(sites).toHaveLength(1);
    expect(unmatchedEndpointLiterals(sites, ['/api/v1/auth/login'], '/api/v1')).toHaveLength(1);
  });

  it('aucune route du manifeste ne commence par une majuscule : la règle ne masque rien de réel', () => {
    const masquées = servedPaths().filter((path) => /^\/(?:api\/v1\/)?[A-Z]/.test(path));
    expect(masquées).toEqual([]);
  });
});

describe('AUDIT — aucun chemin écrit à la main ne rend 404', () => {
  /**
   * Le témoin qui aurait trouvé #4588 le jour où il a été écrit. Il balaie les
   * DEUX clients iOS (SDK et app) et compare chaque littéral au manifeste du
   * serveur assemblé.
   *
   * Il ne demande pas que les chemins soient TYPÉS — c'est le travail de la
   * migration #4282, et il tomberait sur chaque fichier non encore migré. Il
   * demande seulement qu'un chemin écrit à la main DÉSIGNE quelque chose.
   */
  it('chaque littéral correspond à une route servie', () => {
    const files = CLIENT_ROOTS.flatMap((root) => swiftFiles(root));
    const sites = files.flatMap((file) =>
      endpointLiteralsIn(file.slice(REPO_ROOT.length + 1), readFileSync(file, 'utf8'))
    );

    // Le fusible porte sur les FICHIERS LUS, jamais sur le nombre de littéraux.
    //
    // Première écriture : `expect(sites.length).toBeGreaterThan(50)`. Elle a
    // tenu une heure — le temps que la migration #4282 fasse tomber le compte
    // de 135 à 21, et le fusible a rougi sur le PROGRÈS. Un fusible calé sur une
    // grandeur que le travail existe pour réduire finit par interdire le
    // travail, et il le fait au moment le plus déroutant : quand tout va bien.
    //
    // Ce que le fusible doit prouver est qu'on a LU quelque chose. Le compte de
    // littéraux, lui, a le droit d'atteindre zéro : c'est la fin de la
    // migration, pas une panne de l'audit.
    expect(files.length).toBeGreaterThan(200);

    // Même fusible pour la seconde source : on a LU le dossier que l'hôte web publie.
    const published = webStaticFiles();
    expect(published.length).toBeGreaterThan(20);

    const unmatched = unmatchedEndpointLiterals(sites, servedPaths(), API_PREFIX, published);
    const report = unmatched
      .map((site) => `  ${site.file}:${site.line}  ${site.literal}`)
      .join('\n');
    expect(
      unmatched,
      `Chemins qui ne correspondent à AUCUNE route du serveur ni à AUCUN fichier publié par l'hôte web — ils rendront 404 :\n${report}\n` +
        `Régénérer le manifeste si le serveur a changé : cd services/gateway && npm run route-manifest:generate`
    ).toEqual([]);
  });
});
