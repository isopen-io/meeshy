import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { BURN_LAYER_OVERHANG, EphemeralBurnLayer } from './layer';
import type { BurnEnv } from './runner';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const envOf = (o: { readonly gl: boolean }) => {
  const stats = { disposed: 0, frames: 0 };
  const env: BurnEnv = {
    reducedMotion: false,
    createRenderer: () => (o.gl ? { render: () => void (stats.frames += 1), dispose: () => void (stats.disposed += 1) } : null),
    raf: () => 1,
    cancelRaf: () => undefined,
    observeVisibility: () => () => undefined,
    observeWind: () => null,
    lastWind: () => null,
  };
  return { stats, createEnv: () => env };
};

describe('EphemeralBurnLayer — le canvas posé sur la rangée qui brûle', () => {
  test('WebGL2 : la rangée DOM se cache (data-burn-gpu) et le canvas déborde pour laisser sortir flammes et étincelles', async () => {
    const h = envOf({ gl: true });
    const host = await mounter.mount(<EphemeralBurnLayer isMine createEnv={h.createEnv} />);
    expect(host.hasAttribute('data-burn-gpu')).toBe(true);
    const canvas = host.querySelector('canvas');
    expect(canvas?.getAttribute('aria-hidden')).toBe('true');
    expect(canvas?.classList.contains('ephemeral-burn-layer')).toBe(true);
    expect(canvas?.hidden).toBe(false);
    expect(canvas?.style.left).toBe('0px');
    expect(canvas?.style.top).toBe('-48px');
    mounter.unmountAll();
    expect(h.stats.disposed).toBe(1);
    expect(host.hasAttribute('data-burn-gpu')).toBe(false);
  });

  test('le canvas ne déborde la rangée que vers le HAUT : la rangée occupe toute la largeur du fil, et un débord latéral ouvrirait un défilement horizontal pendant la combustion', async () => {
    const h = envOf({ gl: true });
    const host = await mounter.mount(<EphemeralBurnLayer isMine createEnv={h.createEnv} />);
    const canvas = host.querySelector('canvas');
    expect(canvas?.style.left).toBe('0px');
    expect(canvas?.style.right === '' || canvas?.style.right === '0px').toBe(true);
    expect(BURN_LAYER_OVERHANG).toEqual({ left: 0, top: 48, right: 0, bottom: 0 });
  });

  test('sans WebGL2 : le canvas reste caché et la rangée garde le repli CSS', async () => {
    const h = envOf({ gl: false });
    const host = await mounter.mount(<EphemeralBurnLayer isMine={false} createEnv={h.createEnv} />);
    expect(host.hasAttribute('data-burn-gpu')).toBe(false);
    expect(host.querySelector('canvas')?.hidden).toBe(true);
  });

  test('l’environnement du navigateur de happy-dom n’a pas WebGL2 : repli CSS, sans erreur', async () => {
    const host = await mounter.mount(<EphemeralBurnLayer isMine />);
    expect(host.hasAttribute('data-burn-gpu')).toBe(false);
  });
});

describe('la feuille cède la place au canvas', () => {
  const css = readFileSync(new URL('../../../styles/thread-protection.css', import.meta.url).pathname, 'utf8');

  test('sous data-burn-gpu, le contenu DOM est caché et les pseudo-flammes CSS se taisent', () => {
    expect(css).toMatch(/\.ephemeral-destroying\[data-burn-gpu\] > :not\(\.ephemeral-burn-layer\) \{[^}]*visibility: hidden;/);
    expect(css).toMatch(/\.ephemeral-destroying\[data-burn-gpu\]::before,\s*\.ephemeral-destroying\[data-burn-gpu\]::after \{[^}]*content: none;/);
  });

  test('le canvas échappe au masque et à l’animation du repli', () => {
    expect(css).toMatch(/\.ephemeral-destroying > \.ephemeral-burn-layer \{[^}]*mask-image: none;[^}]*animation: none;/);
  });
});

describe('le fil monte la couche sur la rangée en destruction', () => {
  test('thread-modes.tsx pose EphemeralBurnLayer sur le nœud de rangée qui brûle', () => {
    const source = readFileSync(new URL('../../../routes/thread-modes.tsx', import.meta.url).pathname, 'utf8');
    expect(source).toContain("rowPhase === 'destroying' ? <Suspense fallback={null}><EphemeralBurnLayer");
  });

  test('le moteur reste HORS du morceau du fil : chargé à la demande, préchargé dès qu’une rangée a une échéance', () => {
    const source = readFileSync(new URL('../../../routes/thread-modes.tsx', import.meta.url).pathname, 'utf8');
    expect(source).not.toMatch(/^import [^;]*from '@\/lib\/view\/ephemeral-burn\/layer';/m);
    expect(source).toContain("import('@/lib/view/ephemeral-burn/layer')");
    expect(source).toContain("if (rowDeadline !== null) void preloadBurnLayer();");
    expect(source).toContain("import('@/lib/view/ephemeral-burn/layer').catch(");
    expect(source).toContain('m?.EphemeralBurnLayer ?? NoBurnLayer');
  });

  test('la première peinture ne lit que la DURÉE de la loi : le vent et le front restent au moteur', () => {
    const destruction = readFileSync(new URL('../ephemeral-destruction.ts', import.meta.url).pathname, 'utf8');
    expect(destruction).toContain("from '@meeshy/shared/utils/ephemeral-burn-duration'");
    expect(destruction).not.toContain("from '@meeshy/shared/utils/ephemeral-burn'");
  });
});
