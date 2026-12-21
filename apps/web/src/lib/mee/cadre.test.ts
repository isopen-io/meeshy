import { describe, expect, test } from 'bun:test';

import { MEE_CADRE, framedScene } from './cadre';
import { MEE_STICKERS } from './catalog';
import { PRIMS } from './motion';
import { renderMeeSticker } from './render';

const band = '<g data-mee-band><rect x="14" y="158" width="172" height="34" rx="17"/><text x="100" y="181">Paris</text></g>';

describe('le cadre d’un sticker de Mee (#24022)', () => {
  test('un dessin recadré passe sous sa mise à l’échelle, autour du centre de la scène', () => {
    expect(framedScene('<circle r="4"/>', { k: 0.8, dx: 0, dy: 0 })).toBe('<g data-cadre="" transform="translate(100 100) scale(0.8) translate(-100 -100)"><circle r="4"/></g>');
  });

  test('le bandeau d’un Instant reste hors de la mise à l’échelle : iOS le redessine à sa place', () => {
    const framed = framedScene(`<circle r="4"/>${band}<path d="M0 0"/>`, { k: 0.9, dx: 0.02, dy: -0.01 });
    expect(framed).toBe(`<g data-cadre="" transform="translate(104.32 97.84) scale(0.9) translate(-100 -100)"><circle r="4"/><path d="M0 0"/></g>${band}`);
  });

  test('sans cadre, la scène est rendue telle quelle', () => {
    expect(framedScene('<circle r="4"/>', undefined)).toBe('<circle r="4"/>');
  });

  test('le cadre de chaque sticker nommé existe au catalogue, et ne fait que réduire', () => {
    const ids = new Set(MEE_STICKERS.map((sticker) => sticker.id));
    Object.entries(MEE_CADRE).forEach(([id, fit]) => {
      expect(ids.has(id)).toBe(true);
      expect(fit.k).toBeGreaterThan(0.5);
      expect(fit.k).toBeLessThanOrEqual(1);
    });
  });

  test('le rendu d’un sticker recadré porte son cadre', () => {
    const [id] = Object.keys(MEE_CADRE);
    const sticker = MEE_STICKERS.find((candidate) => candidate.id === id);
    expect(sticker).toBeDefined();
    if (sticker !== undefined) expect(renderMeeSticker(sticker)).toContain('data-cadre=""');
  });

  test('une traversée reste dans la scène : elle entre et sort en fondu, à moins de 50 px du centre', () => {
    ['dash', 'tow'].forEach((name) => {
      const { kf } = PRIMS[name as keyof typeof PRIMS];
      const shifts = [...kf.matchAll(/translateX\((-?\d+)px\)/g)].map((match) => Math.abs(Number(match[1])));
      expect(Math.max(...shifts)).toBeLessThan(50);
      expect(kf).toContain('opacity:0');
    });
  });
});
