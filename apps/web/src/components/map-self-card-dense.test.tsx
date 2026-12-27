import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import type { SelfViewer } from '@/lib/shared-locations/share-candidates';

import { MapSelfCard } from './map-self-card';

beforeAll(async () => {
  await Promise.all([loadCirclesCatalog('fr'), loadInterfaceCatalog('fr')]);
});

const UNTIL = Date.parse('2026-12-15T12:00:00Z');
const viewer = (userId: string, overrides: Partial<SelfViewer> = {}): SelfViewer => ({ userId, name: userId === 'u1' ? 'Amina' : 'Léo', avatar: undefined, precision: 'exact', until: UNTIL, circle: 'CLOSE', ...overrides });

const card = (viewers: readonly SelfViewer[]) =>
  renderToStaticMarkup(
    <MapSelfCard
      language="fr"
      viewers={viewers}
      faceOf={() => ({ avatar: undefined, presence: undefined, mood: undefined, ring: null })}
      located
      sharesBattery={false}
      fixedPoint={false}
      onViewer={() => undefined}
      onManage={() => undefined}
      onStopAll={() => undefined}
      onEnableLocation={() => undefined}
      onSettings={() => undefined}
      onClose={() => undefined}
    />,
  );

describe('ma fiche ne répète rien (#24074)', () => {
  test('sous le titre : (œil) N et l’échéance ; la précision n’y est plus, « Ce que je montre » la porte', () => {
    const html = card([viewer('u1'), viewer('u2')]);
    const shown = /data-map-self-status-shown=""[^>]*>(.*?)<\/span>/.exec(html)?.[1] ?? '';
    expect(shown.replace(/<svg.*?<\/svg>/, '')).toMatch(/^2 · jusqu’à \d\d:\d\d$/);
    expect(shown).not.toContain('position exacte');
    expect(/data-map-self-shown=""[^>]*>(.*?)<\/div>/.exec(html)?.[1]).toContain('Position exacte');
  });

  test('une rangée « qui me voit » n’écrit plus le cercle à côté de l’avatar ; le lecteur d’écran le dit', () => {
    const html = card([viewer('u1')]);
    const row = /<div data-map-self-viewer="u1".*?<\/div><\/div>/.exec(html)?.[0] ?? html;
    expect(row).toContain('data-map-self-viewer-circle="CLOSE"');
    expect(row).not.toContain('kit-badge');
    expect(row).toMatch(/aria-label="[^"]*Proche[^"]*"/);
  });

  test('les rangées sont compactes : 52 px autour d’un avatar de 36', () => {
    const html = card([viewer('u1')]);
    expect(html).toMatch(/width:\s*36px/);
    expect(html).not.toMatch(/width:\s*40px/);
  });
});

describe('les boutons de ma fiche sont ceux du kit (#26591)', () => {
  test('réglages et fermeture : deux disques de verre de 36 ; gérer et tout arrêter : une rangée K32 dense', () => {
    const html = card([viewer('u1')]);
    expect(html.match(/class="kit-btn[^"]*"/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(html).toMatch(/data-map-self-settings=""/);
    expect(html).toMatch(/data-kit-action-grid=""/);
    expect(html).toMatch(/data-kit-action=""[^>]*data-size="36"[^>]*data-map-self-manage=""/);
    expect(html).toMatch(/data-kit-action=""[^>]*data-size="36"[^>]*data-map-self-stop-all=""/);
    expect(html).not.toMatch(/rounded-card px-3 text-body font-bold/);
  });
});
