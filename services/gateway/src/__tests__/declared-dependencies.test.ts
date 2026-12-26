/**
 * Une dépendance de production déclarée est importée quelque part (#26462).
 *
 * Un paquet que rien n'importe s'installe, se surveille et se met à jour pour du code jamais exécuté. La liste ne
 * peut que rétrécir : un paquet retiré de package.json, ou enfin importé, s'en retire.
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const GATEWAY = path.resolve(__dirname, '../..');

/** Sans aucun import : leur retrait attend une réécriture des deux lockfiles par le bun et le pnpm épinglés. */
const AWAITING_REMOVAL: readonly string[] = [
  '@fastify/static',
  '@fastify/websocket',
  '@grpc/grpc-js',
  '@grpc/proto-loader',
  'dompurify',
  'nice-grpc',
  'pino-pretty',
  'protobufjs',
];

const sources = (directory: string): readonly string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(file);
    return /\.(ts|js|cjs|mjs)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [file] : [];
  });

const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire(?:\.resolve)?\s*\(\s*)['"`]((?:@[\w.-]+\/)?\w[\w.-]*)/g;

export const packagesNamedIn = (text: string): readonly string[] =>
  [...text.matchAll(SPECIFIER)].map(([, name]) => name!);

describe('les dépendances déclarées servent', () => {
  const declared = Object.keys(
    (JSON.parse(readFileSync(path.join(GATEWAY, 'package.json'), 'utf8')) as { dependencies: Record<string, string> })
      .dependencies,
  );
  const files = ['src', 'scripts'].flatMap((root) => sources(path.join(GATEWAY, root)));
  const imported = new Set(files.flatMap((file) => packagesNamedIn(readFileSync(file, 'utf8'))));

  it('le relevé lit toutes les formes d’import, et la passerelle entière', () => {
    expect(files.length).toBeGreaterThan(2_000);
    expect(
      packagesNamedIn(
        `import a from 'un'; import 'deux'; export * from "@portee/trois/sous-chemin"; await import('quatre'); require('cinq/x'); require.resolve(\`six\`); import b from './local';`,
      ),
    ).toEqual(['un', 'deux', '@portee/trois', 'quatre', 'cinq', 'six']);
  });

  it('chacune est importée par src ou scripts', () => {
    expect(declared.filter((name) => !imported.has(name) && !AWAITING_REMOVAL.includes(name))).toEqual([]);
  });

  it('une dépendance retirée, ou enfin importée, quitte la liste d’attente', () => {
    expect(AWAITING_REMOVAL.filter((name) => !declared.includes(name) || imported.has(name))).toEqual([]);
  });
});
