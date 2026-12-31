/**
 * UNE MIGRATION MONGODB S'EXÉCUTE, ET LE LANCEUR LA LISTE (#23683).
 *
 * Six scripts de `scripts/migrations/mongodb/` tombaient sur leur PREMIÈRE
 * instruction : `const db = db.getSiblingDB("meeshy")` ombre le global `db` sur
 * toute la portée du script, donc son propre initialiseur ne peut pas le lire —
 * zone morte temporelle, `ReferenceError` avant la moindre écriture. Le lanceur
 * a `set -e` et invoque `mongosh --file`, qui sort en 1 : le script 008, qui
 * portait le défaut ET figurait dans la liste, interrompait toute la série.
 *
 * **Un `node --check` ne voit PAS ce défaut** — la syntaxe est valide. Il faut
 * EXÉCUTER, ce que ce témoin fait contre une base simulée qui ne promet rien
 * d'autre que des appels sans effet.
 *
 * Et la seconde moitié est aussi nécessaire que la première : la liste
 * `MIGRATIONS` du lanceur s'arrêtait à 012, donc dix scripts n'étaient joignables
 * que par un `docker exec` à la main. Réparer sans inscrire laisse le script
 * injoignable ; inscrire sans réparer casse la série.
 *
 * Ce que ce témoin NE prouve pas, et qui se lit comme une garantie si on ne
 * l'écrit pas : il ne dit pas qu'une migration a TOURNÉ sur une base réelle, ni
 * qu'elle fait ce qu'elle annonce. Il dit qu'elle démarre, et qu'elle est
 * joignable. L'exécution — staging puis production après feu vert du porteur
 * (#9223) — se rend compte sur #23683.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import vm from 'node:vm';

const MIGRATIONS_DIR = join(__dirname, '../../../../../scripts/migrations/mongodb');
const RUNNER = join(MIGRATIONS_DIR, 'run_migrations.sh');

/** Un curseur mongosh : toute méthode rend un curseur, `toArray` rend le vide. */
const cursor = (): unknown =>
  new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === 'toArray') return () => [];
        if (key === 'hasNext') return () => false;
        if (key === 'next') return () => null;
        if (key === 'count' || key === 'size' || key === 'itcount') return () => 0;
        if (key === 'forEach' || key === 'map') return () => [];
        return () => cursor();
      },
    }
  );

/** Une collection : les verbes rendent un résultat NEUTRE, jamais une erreur. */
const collection = (): unknown =>
  new Proxy(
    {},
    {
      get: (_t, key) => {
        if (key === 'countDocuments' || key === 'estimatedDocumentCount' || key === 'count') return () => 0;
        if (key === 'updateMany' || key === 'updateOne') return () => ({ modifiedCount: 0, matchedCount: 0 });
        if (key === 'deleteMany' || key === 'deleteOne') return () => ({ deletedCount: 0 });
        if (key === 'insertOne') return () => ({ insertedId: 'x' });
        if (key === 'bulkWrite') return () => ({ modifiedCount: 0 });
        if (key === 'findOne') return () => null;
        if (key === 'find' || key === 'aggregate' || key === 'listIndexes') return () => cursor();
        if (key === 'getIndexes' || key === 'getIndexKeys') return () => [];
        if (key === 'createIndex') return () => 'idx';
        if (key === 'stats') return () => ({ count: 0 });
        if (key === 'drop') return () => true;
        return () => undefined;
      },
    }
  );

const database = (): unknown =>
  new Proxy(
    {
      getCollection: collection,
      getCollectionNames: () => [],
      getCollectionInfos: () => [],
      getSiblingDB: () => database(),
      runCommand: () => ({ ok: 1 }),
      adminCommand: () => ({ ok: 1, databases: [] }),
      getName: () => 'meeshy',
      version: () => '8.0.0',
    } as Record<string, unknown>,
    { get: (target, key) => (key in target ? target[key as string] : collection()) }
  );

/**
 * LES `.js` DU RÉPERTOIRE QUI NE SONT PAS DES MIGRATIONS NUMÉROTÉES.
 *
 * Ils doivent DÉMARRER comme les autres — un outil qui jette au chargement ne
 * sert à rien — mais ils n'entrent pas dans la série du lanceur : un numéro est
 * ce qui déclare un ordre et une exécution unique.
 */
const HORS_LANCEUR: Readonly<Record<string, string>> = {
  'verify_attachments.js':
    "Un VÉRIFICATEUR, pas une migration : il compte et n'écrit rien. Le lanceur fait sa propre vérification en fin de série, par un `--eval` en ligne.",
  'media_processing_sweep_indexes_11264.js':
    "Un BALAYAGE d'index (#11264) qu'on lance quand on en a besoin, pas une reprise de données à passer une fois dans l'ordre.",
  'report_priority_queue_index_14506.js':
    "Un BALAYAGE d'index (#14506) qu'on lance quand on en a besoin, pas une reprise de données à passer une fois dans l'ordre.",
};

const scripts = (): readonly string[] =>
  readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.js'))
    .sort();

/** Les migrations NUMÉROTÉES — celles que le lanceur doit porter, dans l'ordre. */
const numbered = (): readonly string[] => scripts().filter((name) => /^\d{3}_/.test(name));

const runnerList = (): readonly string[] => {
  const shell = readFileSync(RUNNER, 'utf8');
  const block = /MIGRATIONS=\(([\s\S]*?)\)/.exec(shell);
  return block === null ? [] : [...block[1]!.matchAll(/"([^"]+\.js)"/g)].map((m) => m[1]!);
};

const startsWithoutThrowing = (name: string): string | null => {
  try {
    vm.runInNewContext(
      readFileSync(join(MIGRATIONS_DIR, name), 'utf8'),
      {
        db: database(),
        print: () => undefined,
        printjson: () => undefined,
        console: { log: () => undefined, error: () => undefined, warn: () => undefined },
        ObjectId: function ObjectId() {},
        UUID: function UUID() {},
        ISODate: (value: string) => new Date(value),
        quit: () => undefined,
        sleep: () => undefined,
        process: { env: {} },
      },
      { timeout: 10_000 }
    );
    return null;
  } catch (error) {
    return `${(error as Error).constructor.name} — ${String((error as Error).message).slice(0, 120)}`;
  }
};

describe('une migration MongoDB s’exécute, et le lanceur la liste (#23683)', () => {
  it('le relevé voit bien des scripts — sinon une mesure vide passerait au vert', () => {
    expect(numbered().length).toBeGreaterThan(15);
    expect(runnerList().length).toBeGreaterThan(15);
  });

  it('chaque script DÉMARRE contre une base simulée — `node --check` ne le verrait pas', () => {
    const broken = scripts()
      .map((name) => ({ name, cause: startsWithoutThrowing(name) }))
      .filter(({ cause }) => cause !== null)
      .map(({ name, cause }) => `${name} : ${cause}`);
    expect(broken).toEqual([]);
  });

  it('aucun script n’OMBRE le global `db` — c’est la forme exacte du défaut', () => {
    const shadowing = scripts().filter((name) =>
      /^\s*(?:const|let)\s+db\s*=/m.test(readFileSync(join(MIGRATIONS_DIR, name), 'utf8'))
    );
    expect(shadowing).toEqual([]);
  });

  it('chaque migration NUMÉROTÉE figure dans la liste du lanceur — un script injoignable ne répare rien', () => {
    const listed = new Set(runnerList());
    expect(numbered().filter((name) => !listed.has(name))).toEqual([]);
  });

  it('un `.js` hors de la série dit POURQUOI il n’y est pas', () => {
    const unexplained = scripts().filter((name) => !/^\d{3}_/.test(name) && !(name in HORS_LANCEUR));
    expect(unexplained).toEqual([]);
  });

  it('chaque raison vise un fichier qui existe encore', () => {
    const present = new Set(scripts());
    expect(Object.keys(HORS_LANCEUR).filter((name) => !present.has(name))).toEqual([]);
  });

  it('la liste du lanceur ne nomme que des scripts qui existent', () => {
    const present = new Set(scripts());
    expect(runnerList().filter((name) => !present.has(name))).toEqual([]);
  });

  it('la liste du lanceur est dans l’ORDRE des numéros — une reprise se passe dans l’ordre', () => {
    const numbers = runnerList().map((name) => name.slice(0, 3));
    expect(numbers).toEqual([...numbers].sort());
  });
});
