/** @jest-environment node */
/**
 * UNE SEULE PORTE VERS LES COPIES GARDÉES (#26336).
 *
 * Une lecture directe de `SealedMessageCopy` rendrait un bloc qu'elle ne sait
 * pas ouvrir, ou l'ouvrirait sans les contrôles de `messageVault`. Une écriture
 * directe y poserait du clair, ou effacerait une ligne en laissant ses fichiers.
 *
 * Le balayage couvre les deux services qui tiennent un client Prisma. Il cherche
 * le délégué ET le nom de la collection, par où passent les commandes brutes.
 */
import { readFileSync } from 'fs';
import { join, relative, resolve } from 'path';
import { isHandWrittenSource, walk } from '../helpers/file-size-sweep';

const GATEWAY = resolve(__dirname, '..', '..');
const SERVICES = resolve(GATEWAY, '..', '..');
const ROOTS = [GATEWAY, join(SERVICES, 'agent', 'src')];

const DOOR = 'gateway/src/services/evidence/messageVault.ts';
const COPIES = /\bsealedMessageCopy\b(?!\s*:)|\bSealedMessageCopy\b/;

/** Nomme la table sans en lire ni en écrire une ligne. */
const NAMES_IT_ONLY: Readonly<Record<string, string>> = {
  'gateway/src/migrations/named/sealed-message-copy-indexes.ts': 'pose les index de la collection',
};

const filesNaming = (pattern: RegExp): readonly string[] =>
  ROOTS.flatMap((root) => walk(root, isHandWrittenSource))
    .filter((path) => pattern.test(readFileSync(path, 'utf8')))
    .map((path) => relative(SERVICES, path))
    .sort();

describe('les copies gardées n’ont qu’une porte', () => {
  it('aucun autre module que le coffre ne nomme la table', () => {
    expect(filesNaming(COPIES)).toEqual([...Object.keys(NAMES_IT_ONLY), DOOR].sort());
  });

  it.each([
    ['le délégué', 'await prisma.sealedMessageCopy.findMany({})', true],
    ['le délégué par crochets', "await prisma['sealedMessageCopy'].deleteMany({})", true],
    ['la collection brute', "await prisma.$runCommandRaw({ find: 'SealedMessageCopy' })", true],
    ['un verdict de l’inventaire de purge', "sealedMessageCopy: erasedBy('…')", false],
  ])('le motif juge %s', (_nom, source, seen) => {
    expect(COPIES.test(source)).toBe(seen);
  });

  it('le dossier du coffre n’est nommé que par le module qui le tient', () => {
    expect(filesNaming(/['"`/]\.evidence\b/)).toEqual(['gateway/src/services/evidence/evidenceFiles.ts']);
  });
});
