/**
 * #23639 — LE FAIT « LES MENTIONS N'ONT PAS PU ÊTRE ÉTABLIES » A UN MOT À LUI.
 *
 * Trois états, deux formes de fil, et c'est la POLARITÉ qui compte : un
 * marqueur posé à l'envers dirait à l'auteur que sa mention a échoué chaque
 * fois qu'elle réussit, et se tairait exactement quand elle échoue.
 */
import { describe, it, expect } from '@jest/globals';
import {
  mentionsResolved,
  mentionsResolutionField,
  mentionsUnresolved,
} from '../mentionsResolutionField';

describe('#23639 — les deux formes de fil', () => {
  it('« je n’ai pas pu calculer » pose le marqueur', () => {
    expect(mentionsUnresolved()).toEqual({ mentionsUnresolved: true });
  });

  it('« j’ai calculé » ne pose RIEN — pas même un faux explicite', () => {
    expect(mentionsResolved()).toEqual({});
    expect(Object.prototype.hasOwnProperty.call(mentionsResolved(), 'mentionsUnresolved')).toBe(false);
  });
});

describe('#23639 — le champ se DÉRIVE du verdict, il ne se recopie pas', () => {
  it('un verdict ÉTABLI ne dit rien à l’auteur : `validatedMentions` fait foi', () => {
    expect(mentionsResolutionField({ reconciled: true })).toEqual({});
  });

  it('un verdict NON ÉTABLI le dit', () => {
    expect(mentionsResolutionField({ reconciled: false })).toEqual({ mentionsUnresolved: true });
  });

  it('la polarité : les deux verdicts ne rendent JAMAIS le même champ', () => {
    expect(mentionsResolutionField({ reconciled: true })).not.toEqual(
      mentionsResolutionField({ reconciled: false }),
    );
  });
});

describe('#23639 — le champ survit à la sérialisation du fil, et son absence reste une absence', () => {
  it('le marqueur traverse `JSON.stringify` tel quel', () => {
    const wire = JSON.parse(JSON.stringify({ messageId: 'm1', ...mentionsResolutionField({ reconciled: false }) }));
    expect(wire).toEqual({ messageId: 'm1', mentionsUnresolved: true });
  });

  it('un verdict établi laisse l’accusé EXACTEMENT comme avant ce lot — rétrocompatibilité des clients livrés', () => {
    const wire = JSON.parse(JSON.stringify({ messageId: 'm1', ...mentionsResolutionField({ reconciled: true }) }));
    expect(wire).toEqual({ messageId: 'm1' });
  });
});
