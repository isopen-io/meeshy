/**
 * La forme qu'admet le canal des points (#24660) est celle que la VRAIE
 * libsignal produit : deux cents points scellés par Sender Key après remplissage
 * au palier passent tous, et un point scellé SANS remplissage est refusé — la
 * taille ne doit pas dire quels champs il porte. Processus à part
 * (`libsignal-sender-key-point.mjs`), comme les autres bancs libsignal.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { execFileSync } from 'child_process';
import { join } from 'path';
import { isSealedLiveLocationPoint } from '@meeshy/shared/types/e2ee-live-location-relay';

type Report = { readonly padded: readonly string[]; readonly unpadded: string };

const report = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'libsignal-sender-key-point.mjs')]).toString()) as Report;

describe('libsignal — un point de position scellé par Sender Key (#24660)', () => {
  it('admet chacun des deux cents points remplis au palier puis scellés', () => {
    expect(report.padded).toHaveLength(200);
    expect(report.padded.filter((body) => !isSealedLiveLocationPoint(body))).toEqual([]);
  });

  it('refuse un point scellé sans remplissage, dont la taille trahirait les champs', () => {
    expect(isSealedLiveLocationPoint(report.unpadded)).toBe(false);
  });
});
