/**
 * Les deux moitiés de la loi des genres de média partagé disent la MÊME chose
 * (#19285, lot #19200).
 *
 * `sharedMediaKindOf` classe EN MÉMOIRE et retombe sur `'file'`
 * (`found ?? 'file'`) : tout ce qui n'est ni image, ni vidéo, ni audio est un
 * fichier. C'est la loi, et elle est écrite là.
 *
 * `kindFilter('file')` est sa jumelle en REQUÊTE. Écrite pour Prisma, elle a divergé deux fois : une négation y écarte
 * un document sans type (#19285), et la branche ajoutée pour lui faisait planter chaque demande (#25225). Écrite en
 * langage Mongo depuis #26473, sa négation garde ce document, comme la mémoire.
 *
 * @jest-environment node
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { matchesRawFilter } from '../../../__tests__/helpers/raw-aggregate';
import { kindFilter, sharedMediaKindOf, SHARED_ATTACHMENT_KINDS } from '../sharedMedia';

const PIECES = [
  { label: 'image', doc: { mimeType: 'image/png' } },
  { label: 'vidéo', doc: { mimeType: 'video/mp4' } },
  { label: 'audio', doc: { mimeType: 'audio/mpeg' } },
  { label: 'PDF', doc: { mimeType: 'application/pdf' } },
  { label: 'type vide', doc: { mimeType: '' } },
  { label: 'casse étrangère', doc: { mimeType: 'IMAGE/PNG' } },
  { label: 'préfixe au milieu', doc: { mimeType: 'text/image/png' } },
] as const;

describe('les deux moitiés de la loi des genres s’accordent (#19285)', () => {
  it.each(PIECES)('$label : la requête du genre élu par la mémoire apparie la pièce', ({ doc }) => {
    const kind = sharedMediaKindOf(doc.mimeType);
    expect(matchesRawFilter(doc, kindFilter(kind))).toBe(true);
  });

  it.each(PIECES)('$label : aucun AUTRE genre ne l’apparie — les quatre sont disjoints', ({ doc }) => {
    const kind = sharedMediaKindOf(doc.mimeType);
    const autres = SHARED_ATTACHMENT_KINDS.filter((k) => k !== kind).filter((k) => matchesRawFilter(doc, kindFilter(k)));
    expect(autres).toEqual([]);
  });

  /**
   * LE TÉMOIN DU DÉFAUT DE #25225. `MessageAttachment.mimeType` est un `String`
   * OBLIGATOIRE (le schéma le dit, ci-dessous), et Prisma refuse `isSet` sur un
   * scalaire obligatoire : « Unknown argument `isSet` ». La clause de #19285,
   * écrite pour un `String?` qu'il n'est pas, faisait donc PLANTER chaque demande
   * de l'onglet « Fichiers » (mesuré au staging le 2026-12-20) : la fiche
   * retombait sur la première page, « Fichiers · 4 » au-dessus de deux lignes.
   */
  it('le schéma déclare mimeType obligatoire : aucune clause de genre ne lui demande isSet', () => {
    const schema = readFileSync(join(__dirname, '../../../../../../packages/shared/prisma/schema.prisma'), 'utf8');
    const model = schema.slice(schema.indexOf('model MessageAttachment {'));
    const line = model.slice(0, model.indexOf('\n}')).split('\n').find((l) => /^\s*mimeType\s/.test(l)) ?? '';

    expect(line).toMatch(/^\s*mimeType\s+String(\s|$)/);
    SHARED_ATTACHMENT_KINDS.forEach((kind) => expect(JSON.stringify(kindFilter(kind))).not.toContain('isSet'));
  });

  it('une pièce sans type est un fichier, et rien d’autre', () => {
    expect(SHARED_ATTACHMENT_KINDS.filter((kind) => matchesRawFilter({}, kindFilter(kind)))).toEqual(['file']);
  });

  it('sans genre demandé, la clause n’exclut rien', () => {
    expect(matchesRawFilter({}, kindFilter(undefined))).toBe(true);
    expect(matchesRawFilter({ mimeType: 'image/png' }, kindFilter(undefined))).toBe(true);
  });
});
