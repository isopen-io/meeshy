#!/usr/bin/env node
// LES CLIQUETS TRANSVERSES : ceux qu'un diff peut casser quel que soit son sujet (#23775).
//
// ─── POURQUOI UNE COMMANDE ───────────────────────────────────────────────────
//
// Deux régressions du même run, le 2026-12-13, ont rendu `dev` ROUGE sur des
// cliquets que les gates du lot ne contenaient pas : `gateway-file-size-budget`
// (#4426, `AuthHandler.ts` à 1 005 lignes) et `tsc-never-loaded-tests-ratchet`
// (#6160, quatre `TS2741` sur des doubles). Le second est le plus instructif —
// `tsconfig.json` EXCLUT les tests, donc le `tsc --noEmit` joué à chaque lot ne
// lisait AUCUN des fichiers fautifs.
//
// Le premier remède écrit fut « jouer les trois cliquets de budget ». C'était
// une LISTE CHOISIE À LA MAIN, donc du même genre que l'erreur qu'elle
// corrigeait, et c'est un balayage qui a trouvé la seconde régression.
//
// Le dépôt a déjà tranché deux fois que ce qui est écrit comme COMMANDE se joue
// et que ce qui est écrit en PROSE se joue une fois sur deux : `dev-verte.mjs`
// (#21661) et `lot-libre.mjs` (#22200), dont la raison d'être est une collision
// mesurée, causée par une asymétrie de forme entre deux étapes du même relevé.
//
// ─── COMMENT UN CLIQUET TRANSVERSE SE RECONNAÎT ──────────────────────────────
//
// Pas par son NOM. La convention (`sweep|guard|ratchet|budget`) marche
// aujourd'hui et rate celui que quelqu'un nommera autrement — un faux négatif
// silencieux, c'est-à-dire la forme qui coûte.
//
// Il se reconnaît à ce qu'il **INVENTORIE** : il parcourt l'arborescence,
// interroge `git ls-files` ou lance un compilateur, et son verdict porte sur ce
// qu'il a TROUVÉ, pas sur une unité qu'il exerce. C'est vrai des deux qui sont
// tombés, et de tous ceux que l'inventaire ci-dessous nomme.
//
// **La dérivation suit les imports d'un cran**, et ce n'est pas un raffinement :
// `detached-promise-catch-sweep` et `route-manifest-ratchet` délèguent LEUR
// parcours à un helper et n'en portent aucune trace. C'est la leçon
// `tasks/lessons/une-loi-portee-par-un-helper-devient-illisible-au-balayage-qui-la-garde.md`,
// appliquée au balayage qui garde les balayages.
//
// ─── COMPLÉMENTAIRE DE `voie-parite.mjs`, ET NON SON DOUBLE ──────────────────
//
// La voie de parité relève les tests qui lisent HORS de leur zone ; celui-ci
// relève ceux qui INVENTORIENT la leur. Un test qui parcourt `src/` lit chez
// lui, donc la voie de parité ne le voit pas — et c'est exactement par là que
// les deux régressions sont passées.
//
// ─── L'HEURISTIQUE PREND LARGE, EXPRÈS ───────────────────────────────────────
//
// Même arbitrage que la voie de parité : un test pris en trop coûte quelques
// secondes, un test oublié laisse passer un rouge de CI.
//
// Usage :
//   node scripts/ci/gates-transverses.mjs --liste gateway   # les chemins, un par ligne
//   node scripts/ci/gates-transverses.mjs gateway           # les JOUE : 0 vert · 1 rouge · 2 lecture impossible
//   node scripts/ci/gates-transverses.mjs --self-test

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const RACINE = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/**
 * CE QUI INVENTORIE. `readFileSync` n'y est PAS : lire UN fichier n'est pas
 * inventorier, et l'y mettre ferait passer l'heuristique de 4 % à un tiers du
 * corpus, donc cesser de trier.
 */
const INVENTORIE = /readdirSync|globSync|fast-glob|\bwalk\(|ls-files|execFileSync|execSync|spawnSync|Bun\.file|import\.meta\.glob|new Glob\(/;

/**
 * LA PORTÉE, et c'est une limite DÉCLARÉE.
 *
 * La passerelle d'abord : c'est là que vivent les deux cliquets tombés et là
 * qu'une session de ce dépôt écrit le plus. `packages/shared` et `apps/web`
 * restent dehors — ils ont chacun leur lanceur (`bun test` pour le web), et
 * leur dérivation est à MESURER plutôt qu'à recopier, un test du web pouvant
 * inventorier par `Bun.file` ou `import.meta.glob`. Chiffré et suivi : #23778.
 *
 * Et une zone n'est PAS close sur elle-même : `shared-file-size-budget` vit
 * dans les tests de la passerelle et mesure `packages/shared`. Balayer une zone
 * ne garantit donc pas les cliquets qui la mesurent depuis ailleurs.
 *
 * ─── TROIS ZONES, TROIS LANCEURS (#23778) ───────────────────────────────────
 *
 * La passerelle est en jest, `packages/shared` en vitest, `apps/web` en
 * `bun test`. Le code de sortie reste le contrat ; seule la commande change.
 *
 * **La dérivation, elle, est la MÊME, et c'est mesuré plutôt que supposé** :
 * `INVENTORIE` rend 18 / 502 pour `shared` et 44 / 1 591 pour `web`, soit 3,6 %
 * et 2,8 % — l'heuristique trie dans les trois zones. Les signaux propres à bun
 * et à vite (`Bun.file`, `import.meta.glob`, `new Glob(`) ont été ajoutés au
 * discriminant : ils rendent UN cliquet de plus au web, et aucun ailleurs.
 *
 * ─── IL Y A DEUX FAMILLES DE CLIQUET TRANSVERSE, ET LE DÉPÔT A DÉJÀ
 *     L'INSTRUMENT DE L'AUTRE ─────────────────────────────────────────────────
 *
 * Trois cliquets manifestement transverses ne sont PAS dérivés ici, et la raison
 * n'est pas un trou : ils ne lisent pas leur zone, ils lisent AILLEURS.
 *
 * | cliquet | ce qu'il lit |
 * |---|---|
 * | `shared/__tests__/ci/redis-server-installed-where-the-gateway-suite-runs` | le workflow de CI |
 * | `web/src/lib/game/ios-catalog-parity` | les catalogues d'iOS |
 * | `web/scripts/brand-assets` | les actifs de marque |
 *
 * C'est exactement ce que `voie-parite.mjs` (#12558) relève, et il le fait
 * mieux : sa seconde regex nomme les racines hors zone, zone par zone.
 *
 * > **Un cliquet transverse l'est de DEUX façons : parce qu'il inventorie sa
 * > zone, ou parce qu'il lit hors d'elle.** Les deux instruments sont
 * > complémentaires et aucun ne subsume l'autre ; les composer ici doublerait
 * > la voie de parité, qui est déjà le PREMIER job de la CI. La commande le dit
 * > en finissant, plutôt que de le faire à la place de l'autre.
 */
export const ZONES = {
  gateway: {
    repertoire: 'services/gateway',
    fichiers: ['src/*.test.ts', 'src/**/*.test.ts'],
    lanceur: (chemins) => ['npx', ['jest', '--silent', '-w', '2', '--runTestsByPath', ...chemins]],
  },
  shared: {
    repertoire: 'packages/shared',
    fichiers: ['__tests__/*.test.ts', '__tests__/**/*.test.ts', 'utils/**/*.test.ts', 'types/**/*.test.ts'],
    lanceur: (chemins) => ['npx', ['vitest', 'run', ...chemins]],
  },
  web: {
    repertoire: 'apps/web',
    fichiers: [
      'src/*.test.ts',
      'src/*.test.tsx',
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'scripts/*.test.ts',
      'scripts/**/*.test.ts',
    ],
    lanceur: (chemins) => ['bun', ['test', ...chemins]],
  },
};

/** Les imports RELATIFS d'un test, résolus en fichiers du dépôt — un cran, pas plus. */
const importsLocaux = (repertoire, fichier, texte) => {
  const base = dirname(join(RACINE, repertoire, fichier));
  return [...texte.matchAll(/from\s+['"`](\.[^'"`]*)['"`]/g)]
    .map(([, chemin]) => resolve(base, chemin))
    .flatMap((abs) => ['.ts', '/index.ts', ''].map((suffixe) => `${abs}${suffixe}`))
    .filter((candidat) => candidat.endsWith('.ts') && existsSync(candidat));
};

/**
 * Ce test inventorie-t-il, lui-même ou par un helper qu'il importe ?
 *
 * Le second cran s'arrête là : suivre les imports du helper ferait remonter
 * jusqu'aux modules de production, dont beaucoup lisent le disque pour de bonnes
 * raisons, et l'heuristique cesserait de trier.
 */
export const inventorie = (repertoire, fichier, lire = (p) => readFileSync(p, 'utf8')) => {
  const texte = lire(join(RACINE, repertoire, fichier));
  if (INVENTORIE.test(texte)) return true;
  return importsLocaux(repertoire, fichier, texte).some((helper) => {
    try {
      return INVENTORIE.test(lire(helper));
    } catch {
      return false;
    }
  });
};

const suitesDe = (zone) =>
  [
    ...new Set(
      execFileSync('git', ['ls-files', '--', ...ZONES[zone].fichiers], {
        cwd: join(RACINE, ZONES[zone].repertoire),
        encoding: 'utf8',
      })
        .split('\n')
        .filter(Boolean)
    ),
  ];

/**
 * CE QUE LA DÉRIVATION NE PEUT PAS VOIR, déclaré avec sa raison — et c'est une
 * limite de FOND, pas un trou à boucher : **un inventaire n'est pas toujours un
 * inventaire de FICHIERS.**
 *
 * `route-manifest-ratchet` compare le manifeste commité à celui que
 * `buildRouteManifest` produit en MONTANT le serveur : son corpus est la table
 * des ROUTES, en mémoire. Aucune profondeur de suivi d'imports ne l'attraperait
 * — ni `index.ts` ni `collect.ts` ne portent le moindre signal de parcours
 * (mesuré), parce qu'il n'y en a pas à porter.
 *
 * L'auto-test tient cette liste honnête dans les DEUX sens : chaque entrée doit
 * exister, et chaque entrée doit rester NON dérivable — le jour où la
 * dérivation la voit, l'entrée est orpheline et doit sortir, sans quoi une
 * liste à la main repousse en silence, ce que ce lot existe pour empêcher.
 */
const DECLARES = {
  shared: [],
  web: [],
  gateway: [
    {
      fichier: 'src/__tests__/security/route-manifest-ratchet.test.ts',
      raison: 'inventorie la table des ROUTES du serveur ASSEMBLÉ, pas des fichiers : aucun signal de parcours à lire',
    },
  ],
};

export const gatesTransverses = (zone) =>
  [
    ...new Set([
      ...suitesDe(zone).filter((fichier) => inventorie(ZONES[zone].repertoire, fichier)),
      ...DECLARES[zone].map(({ fichier }) => fichier),
    ]),
  ].sort();

/** Les seuls DÉRIVÉS, sans les déclarés — ce que l'auto-test interroge. */
const derives = (zone) =>
  new Set(suitesDe(zone).filter((fichier) => inventorie(ZONES[zone].repertoire, fichier)));

/**
 * L'INVENTAIRE MESURÉ, et son rôle : les deux premières lignes sont les cliquets
 * qui sont TOMBÉS le 2026-12-13. Si la dérivation cesse de les voir, ce lot
 * n'aurait pas évité ce qu'il existe pour éviter.
 *
 * Les quatre suivantes sont là parce qu'elles délèguent leur parcours à un
 * helper : elles gardent le second cran honnête.
 */
const INVENTAIRE = {
  /** Mesuré le 2026-12-13 : des cliquets de parité et de contrat, qui inventorient tous. */
  shared: [
    '__tests__/ci/ios-gates-ci-parity.test.ts',
    '__tests__/ci/socket-event-name-gate.test.ts',
    '__tests__/esm-relative-imports.test.ts',
  ],
  /**
   * Idem côté web — dont `gate-ci-parity`, qui lit les workflows ET inventorie.
   *
   * `admin-catalog-loading` est là pour une raison précise : c'est le SEUL
   * cliquet du dépôt que les signaux propres à bun et vite attrapent et que la
   * regex d'origine ratait. Sans lui dans l'inventaire, retirer ces signaux ne
   * ferait tomber aucun témoin, et l'ajout serait une décoration.
   */
  web: [
    'src/gate-ci-parity.test.ts',
    'src/routes/admin-catalog-loading.test.ts',
    'scripts/check-capacitor-config.test.ts',
    'scripts/lib/press-ratchet.test.ts',
  ],
  gateway: [
    'src/__tests__/gateway-file-size-budget.test.ts',
    'src/__tests__/tsc-never-loaded-tests-ratchet.test.ts',
    'src/__tests__/detached-promise-catch-sweep.test.ts',
    'src/__tests__/security/route-manifest-ratchet.test.ts',
    'src/__tests__/gateway-test-file-size-budget.test.ts',
    'src/__tests__/shared-file-size-budget.test.ts',
    'src/__tests__/security/handshake-served-keys-sweep.test.ts',
    'src/__tests__/journal-one-file-per-entry-guard.test.ts',
    'src/__tests__/lessons-numbering-single-key-guard.test.ts',
  ],
};

const autoTest = () => {
  for (const zone of Object.keys(ZONES)) {
    const gates = new Set(gatesTransverses(zone));
    const manquants = INVENTAIRE[zone].filter((f) => !gates.has(f));
    assert.deepEqual(manquants, [], `${zone} : cliquets transverses absents du balayage — ${manquants.join(', ')}`);

    // L'ORDRE DE CES TROIS BLOCS EST UNE PROPRIÉTÉ, pas une mise en page. Le plus
    // GLOBAL rougit d'abord : une dérivation qui prend tout rend aussi dérivable
    // chaque entrée déclarée, donc le contrôle d'orphelin la masquerait en
    // reprochant un détail là où l'instrument entier a cessé de trier.
    const total = suitesDe(zone).length;
    assert.ok(gates.size > 0, `${zone} : le balayage ne rend RIEN — une mesure vide passerait au vert`);
    assert.ok(
      gates.size < total / 4,
      `${zone} : ${gates.size} suites sur ${total} dans le balayage — l'heuristique a cessé de trier`
    );

    // La liste déclarée, tenue honnête dans les deux sens.
    const derivees = derives(zone);
    for (const { fichier, raison } of DECLARES[zone]) {
      assert.ok(
        existsSync(join(RACINE, ZONES[zone].repertoire, fichier)),
        `${zone} : déclaré ABSENT du disque — ${fichier}`
      );
      assert.ok(
        !derivees.has(fichier),
        `${zone} : déclaré ORPHELIN — la dérivation voit désormais ${fichier}, retirer son entrée`
      );
      assert.ok(raison.length > 30, `${zone} : déclaré SANS RAISON lisible — ${fichier}`);
    }
  }

  // La dérivation, dans les deux sens, sur des textes et non sur le dépôt.
  const faux = (p) => {
    throw new Error(`lecture imprévue : ${p}`);
  };
  assert.equal(
    inventorie('services/gateway', 'x.test.ts', () => "const f = readdirSync(SRC);"),
    true,
    'un parcours direct doit être vu'
  );
  assert.equal(
    inventorie('services/gateway', 'x.test.ts', () => "const t = readFileSync(UN_FICHIER, 'utf8');"),
    false,
    'lire UN fichier n’est pas inventorier'
  );
  assert.equal(
    inventorie('services/gateway', 'x.test.ts', () => "expect(service.faire()).toBe(1);"),
    false,
    'un test d’unité n’inventorie pas'
  );
  void faux;

  for (const zone of Object.keys(ZONES)) {
    console.log(
      `gates-transverses : auto-test VERT — ${zone} : ${gatesTransverses(zone).length} cliquets ` +
        `(${derives(zone).size} dérivés + ${DECLARES[zone].length} déclaré(s)) sur ${suitesDe(zone).length} suites`
    );
  }
};

/**
 * LES BINAIRES QUE LA CI INSTALLE ET QU'UN CONTENEUR DE SESSION N'A PAS.
 *
 * Sept suites de la passerelle rougissent sans eux, et **sept de ce balayage en
 * dépendent** (la famille `ExifStrip`, `avif-variants`, `stickerAssetGate`) :
 * un verdict rendu ici sans le dire serait ROUGE EN PERMANENCE hors CI, et un
 * verdict toujours rouge n'apprend pas à regarder — il apprend à ignorer. C'est
 * le symétrique exact du reproche que le dépôt fait à une suite SAUTÉE : « une
 * suite sautée est verte, donc son silence ne prouve rien » (#21126).
 *
 * La dépendance n'est PAS dérivable du contenu, et c'est mesuré : sur les trois
 * suites qui tombent, UNE SEULE nomme son binaire — les deux autres l'atteignent
 * par le module de production qu'elles exercent. D'où une SONDE, qui est le
 * discriminant que le `CLAUDE.md` racine prescrit déjà.
 *
 * Ce que la sonde ne fait PAS, et c'est sa limite écrite : elle ne décide pas
 * QUELLES suites sont tombées pour cette raison. Elle dit que l'environnement
 * est incomplet, donc que le verdict ne peut pas être complet — code 3, le même
 * que « aucun verdict » de `dev-verte.mjs`.
 */
/** Les zones que `voie-parite.mjs` connaît — mesuré dans ses `SUITES`. */
const PARITE_CONNAIT = new Set(['web', 'gateway']);

const BINAIRES = ['heif-convert', 'avifenc', 'jpegtran', 'ffmpeg', 'redis-server'];

const binairesAbsents = () =>
  BINAIRES.filter((b) => spawnSync('command', ['-v', b], { shell: true, encoding: 'utf8' }).status !== 0);

const jouer = (zone) => {
  const gates = gatesTransverses(zone);
  if (gates.length === 0) {
    console.error(`${zone} : le balayage ne rend AUCUN cliquet — lecture impossible, pas un verdict vert.`);
    return 2;
  }
  console.log(`${zone} : ${gates.length} cliquets transverses, sur ${suitesDe(zone).length} suites.`);
  const [commandeDeZone, argumentsDeZone] = ZONES[zone].lanceur(gates);
  const r = spawnSync(commandeDeZone, argumentsDeZone, {
    cwd: join(RACINE, ZONES[zone].repertoire),
    encoding: 'utf8',
    stdio: 'inherit',
  });
  if (r.error) {
    console.error(`${zone} : jest n'a pas pu être lancé — ${r.error.message}`);
    return 2;
  }

  // L'AUTRE famille, nommée plutôt que doublée : un cliquet transverse l'est
  // aussi quand il lit HORS de sa zone, et c'est `voie-parite.mjs` qui le relève.
  //
  // **Elle ne connaît que `web` et `gateway`** (mesuré dans ses `SUITES`), et le
  // dire est plus utile que de renvoyer vers une zone qu'elle ignore : pour
  // `shared`, cette seconde famille n'a AUCUN instrument, ce qui est en soi le
  // renseignement — trois cliquets manifestement transverses y échappent aux
  // deux outils, dont `redis-server-installed-where-the-gateway-suite-runs`.
  console.log(
    PARITE_CONNAIT.has(zone)
      ? `\n(l'autre famille — les cliquets qui lisent HORS de leur zone — se joue par : node scripts/ci/voie-parite.mjs --liste ${zone})`
      : `\n(l'autre famille — les cliquets qui lisent HORS de leur zone — n'a PAS d'instrument pour « ${zone} » : voie-parite.mjs ne connaît que web et gateway.)`
  );

  const absents = binairesAbsents();
  if (absents.length === 0) return r.status === 0 ? 0 : 1;

  if (r.status === 0) {
    console.log(`(binaires absents : ${absents.join(', ')} — aucun rouge, donc sans conséquence ici.)`);
    return 0;
  }
  console.error(
    `\n${zone} : VERDICT PARTIEL — ${absents.join(', ')} manque(nt) à cet environnement.\n` +
      `La CI les installe ; sept suites de ce balayage en dépendent (famille ExifStrip, avif-variants,\n` +
      `stickerAssetGate). Comparer les rouges ci-dessus à la famille documentée par le CLAUDE.md racine\n` +
      `(§ « UN ARTEFACT PÉRIMÉ… », tableau des binaires) : ce qui n'y figure PAS est à vous.`
  );
  return 3;
};

const [commande, argument] = process.argv.slice(2);
if (commande === '--self-test') {
  autoTest();
} else if (commande === '--liste') {
  if (!ZONES[argument]) {
    console.error(`zone inconnue : ${argument} — connues : ${Object.keys(ZONES).join(', ')}`);
    process.exit(2);
  }
  console.log(gatesTransverses(argument).join('\n'));
} else {
  const zone = commande ?? 'gateway';
  if (!ZONES[zone]) {
    console.error(`zone inconnue : ${zone} — connues : ${Object.keys(ZONES).join(', ')}`);
    process.exit(2);
  }
  process.exit(jouer(zone));
}
