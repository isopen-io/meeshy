import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * LE REGISTRE DES TRAITEMENTS DES CERCLES EXISTE (#14411, écart E14).
 *
 * L'AIPD des cercles (§ 9) propose des fiches à reporter dans le registre du
 * responsable ; le critère de fin est `docs/conformite/registre.md`, une ligne
 * par traitement des §§ 3.2 à 3.6 (T1 à T7). Le témoin lit le fichier tel
 * quel : aucune identité de DPO ni durée « proposée » ne doit y être
 * présentée comme décidée.
 */
const ROOT = join(import.meta.dirname, '../../../..');
const REGISTRY_PATH = join(ROOT, 'docs/conformite/registre.md');

type RegistryRow = {
  readonly id: string;
  readonly cells: readonly string[];
  readonly line: string;
};

/**
 * Ne retient que les lignes de données du tableau (`| T1. … | …`) et refuse
 * un identifiant répété : une seconde ligne T1 n'est pas une seconde
 * occurrence tolérée, c'est un registre ambigu.
 */
function parseRows(content: string): RegistryRow[] {
  const seen = new Set<string>();
  const rows: RegistryRow[] = [];
  for (const line of content.split('\n')) {
    const match = /^\|\s*(T\d+)\./.exec(line);
    if (!match) {
      continue;
    }
    const id = match[1] ?? '';
    if (seen.has(id)) {
      throw new Error(`doublon d'identifiant ${id} dans le registre des traitements`);
    }
    seen.add(id);
    rows.push({ id, cells: line.split('|').slice(1, -1).map((cell) => cell.trim()), line });
  }
  return rows;
}

function registry(): string {
  return readFileSync(REGISTRY_PATH, 'utf8');
}

function rowById(rows: readonly RegistryRow[], id: string): RegistryRow {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) {
    throw new Error(`ligne ${id} absente du registre des traitements`);
  }
  return row;
}

describe('le registre des traitements — fichier et en-tête (#14411)', () => {
  test('le fichier docs/conformite/registre.md existe', () => {
    expect(existsSync(REGISTRY_PATH)).toBe(true);
  });

  test('l’en-tête nomme le responsable, son adresse et son contact confidentialité', () => {
    const content = registry();
    expect(content).toContain('Meeshy Inc.');
    expect(content).toContain('12 Rue de la Paix');
    expect(content).toContain('75002 Paris');
    expect(content).toContain('privacy@meeshy.me');
  });

  test('l’en-tête porte une ligne DPO explicite, marquée « à confirmer »', () => {
    const dpoLine = registry().split('\n').find((line) => /DPO/i.test(line)) ?? '';
    expect(dpoLine).not.toBe('');
    expect(dpoLine).toMatch(/à confirmer/i);
  });

  test('l’en-tête borne la portée à T1–T7 et annonce T8–T12 hors périmètre', () => {
    const content = registry();
    expect(content).toMatch(/T1\s*(?:–|-|à)\s*T7/);
    expect(content).toMatch(/T8\s*(?:–|-|à)\s*T12/);
    expect(content).toMatch(/hors périmètre/i);
  });

  test('l’en-tête renvoie à l’AIPD des cercles', () => {
    expect(registry()).toMatch(/AIPD/);
  });
});

describe('le registre des traitements — une ligne par traitement des §§ 3.2 à 3.6', () => {
  test('exactement sept lignes, T1 à T7, sans ligne T8 à T12', () => {
    const rows = parseRows(registry());
    expect(rows).toHaveLength(7);
    expect(rows.map((row) => row.id)).toEqual(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7']);
    expect(rows.some((row) => /^T(?:8|9|10|11|12)$/.test(row.id))).toBe(false);
  });

  test('chaque ligne porte 10 cellules non vides, aucune case vide', () => {
    for (const row of parseRows(registry())) {
      expect(row.cells).toHaveLength(10);
      expect(row.cells.every((cell) => cell.length > 0)).toBe(true);
    }
  });

  test('chaque ligne s’ouvre par son identifiant', () => {
    for (const row of parseRows(registry())) {
      expect(row.cells[0]).toMatch(new RegExp(`^${row.id}\\.`));
    }
  });
});

describe('le registre des traitements — valeurs ancrées dans l’AIPD', () => {
  test('T1 garde la durée du code : 120 j', () => {
    expect(rowById(parseRows(registry()), 'T1').line).toContain('120 j');
  });

  test('T5 garde la durée du code : 900 s', () => {
    expect(rowById(parseRows(registry()), 'T5').line).toContain('900 s');
  });

  test('T6 dit que les fragments ne sont pas stockés', () => {
    const line = rowById(parseRows(registry()), 'T6').line;
    expect(line).toMatch(/fragments/i);
    expect(line).toMatch(/aucun stockage|sans stockage/i);
  });

  test('T7 nomme Apple et Google comme destinataires de l’acheminement', () => {
    const line = rowById(parseRows(registry()), 'T7').line;
    expect(line).toContain('Apple');
    expect(line).toContain('Google');
  });
});

describe('le registre des traitements — rien de proposé n’y est présenté comme décidé', () => {
  test('T2 garde les transitions « sans borne », marquées à fixer', () => {
    const line = rowById(parseRows(registry()), 'T2').line;
    expect(line).toMatch(/sans borne/i);
    expect(line).toMatch(/à fixer/i);
  });

  test('T4 garde la preuve « J9 », marquée à fixer', () => {
    const line = rowById(parseRows(registry()), 'T4').line;
    expect(line).toContain('J9');
    expect(line).toMatch(/à fixer/i);
  });

  test('T6 garde la copie vocale « #14465 », marquée à fixer', () => {
    const line = rowById(parseRows(registry()), 'T6').line;
    expect(line).toContain('#14465');
    expect(line).toMatch(/à fixer/i);
  });

  test('T7 garde la trace « #14420 », marquée à fixer', () => {
    const line = rowById(parseRows(registry()), 'T7').line;
    expect(line).toContain('#14420');
    expect(line).toMatch(/à fixer/i);
  });
});

describe('le registre des traitements — la garde refuse les doublons', () => {
  test('le parseur accepte des identifiants distincts', () => {
    const rows = parseRows('| T1. Comptage | a | b |\n| T2. Connaissance | a | b |');
    expect(rows.map((row) => row.id)).toEqual(['T1', 'T2']);
  });

  test('le parseur refuse un doublon d’identifiant', () => {
    const duplicated = '| T1. Comptage | a | b |\n| T1. Comptage bis | a | b |';
    expect(() => parseRows(duplicated)).toThrow(/doublon.*T1|T1.*doublon/i);
  });
});
