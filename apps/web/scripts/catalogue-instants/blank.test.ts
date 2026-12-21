import { describe, expect, test } from 'bun:test';

import { blankSvg, pathDigest } from './blank';

const INK = 'M10 20L10 20Q12 22 14 20Z';
const KEEP = 'M50 60L50 60Q52 62 54 60Z';
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">',
  '<style>.kd-card{animation:kd-wg 2s infinite}</style>',
  '<g class="kd-card"><rect width="10" height="10"/>',
  `<g fill="#fff" stroke="#fff" stroke-width="8"><path d="${INK}"/></g>`,
  `<path d="${INK}" fill="#1c1941"/>`,
  `<path d="${KEEP}" fill="#1c1941"/>`,
  '</g></svg>',
].join('');

describe('le dessin sans sa donnée', () => {
  test('il retire la ligne de la donnée ET son halo, et garde le reste', () => {
    const blank = blankSvg(svg, { freeze: [], lines: [{ pd: pathDigest(INK) }] });
    expect(blank).not.toContain(INK);
    expect(blank).toContain(KEEP);
    expect(blank).toContain('<rect width="10" height="10"/>');
  });

  test('il retire aussi les aiguilles d’un cadran, que le client repeint à l’heure (#23606)', () => {
    const blank = blankSvg(svg, { freeze: [], lines: [], clock: { hands: [{ pd: pathDigest(KEEP) }] } });
    expect(blank).not.toContain(KEEP);
    expect(blank).toContain(INK);
  });

  test('il retire les segments allumés d’un afficheur, et ignore les positions éteintes reconstituées (#23630)', () => {
    const blank = blankSvg(svg, { freeze: [], lines: [], display: { digits: [[{ pd: pathDigest(KEEP) }, { pd: null }]] } });
    expect(blank).not.toContain(KEEP);
    expect(blank).toContain(INK);
  });

  test('il retire les pièces graduées d’un dessin à jauge, que le client repeint à la valeur (#23532)', () => {
    const graduated = svg.replace('<rect width="10" height="10"/>', '<rect data-f="0" x="1" y="2" width="3" height="4"/><circle data-f="1" cx="5" cy="5" r="2"/><path data-f="2" d="M0 0L5 5"/>');
    const gauge = { slot: 'ligne.1', reading: 'pourcentage', min: 0, max: 100, floor: 0, ceil: 1, pieces: [] } as const;
    const blank = blankSvg(graduated, { freeze: [], lines: [], gauge });
    expect(blank).not.toContain('data-f');
    expect(blank).toContain(INK);
    expect(blankSvg(graduated, { freeze: [], lines: [] })).toContain('data-f="2"');
  });

  test('il fige les supports animés de la donnée, sans toucher aux autres animations', () => {
    const blank = blankSvg(svg, { freeze: ['kd-card'], lines: [{ pd: pathDigest(INK) }] });
    expect(blank).toContain('<style>.kd-card{animation:none!important}</style></svg>');
    expect(blank.indexOf('.kd-card{animation:kd-wg')).toBeGreaterThan(-1);
  });

  test('un tracé RÉUTILISÉ (`<use href>`) reste, vidé : ses renvois tiennent', () => {
    const reused = `<svg><defs><path id="kh-p0" d="${INK}"/></defs><use href="#kh-p0"/></svg>`;
    expect(blankSvg(reused, { freeze: [], lines: [{ pd: pathDigest(INK) }] })).toBe('<svg><defs><path id="kh-p0" d=""/></defs><use href="#kh-p0"/></svg>');
  });

  test('sans donnée relevée, le dessin reste tel quel', () => {
    expect(blankSvg(svg, { freeze: [], lines: [] })).toBe(svg);
  });
});
