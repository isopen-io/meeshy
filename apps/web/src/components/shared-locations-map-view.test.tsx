import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { SharedLocation } from '@/lib/api/shared-locations';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { metersToPixels } from '@/lib/map/slippy';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { SharedLocationsMapView, type SharedLocationPerson } from './shared-locations-map-view';

/**
 * **LA CARTE DES POSITIONS PARTAGÉES, SA VUE (#16984)** — pose ce que le serveur a servi,
 * rien de plus : une épingle avec l'avatar de la personne, le cercle de flou AU RAYON
 * SERVI, une liste qui dit la même chose pour qui n'a pas la carte, et la phrase qui dit
 * que le web ne partage pas la position (spec cercles § 1.5), sans rien simuler.
 */

beforeAll(async () => {
  ensureHappyDomRegistered();
  await Promise.all([loadCirclesCatalog('fr'), loadCirclesCatalog('en')]);
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const SIZE = { width: 400, height: 600 };
const VIEW = { center: { latitude: 48.85, longitude: 2.35 }, zoom: 12, ...SIZE };

const location = (overrides: Partial<SharedLocation> = {}): SharedLocation => ({
  userId: 'u-ada',
  latitude: 48.85,
  longitude: 2.35,
  precision: 'neighborhood',
  radiusMeters: 800,
  updatedAt: '2026-11-08T10:00:00.000Z',
  expiresAt: '2026-11-08T11:30:00.000Z',
  ...overrides,
});

const people = (id: string): SharedLocationPerson => ({
  name: id === 'u-ada' ? 'Ada Lovelace' : null,
  initials: id === 'u-ada' ? 'AL' : '?',
  avatar: undefined,
  presence: id === 'u-ada' ? 'online' : undefined,
});

const render = (props: Partial<Parameters<typeof SharedLocationsMapView>[0]> = {}) =>
  renderToStaticMarkup(
    <SharedLocationsMapView
      language="fr"
      locations={[location()]}
      view={VIEW}
      personOf={people}
      formatTime={(iso) => (iso.endsWith('11:30:00.000Z') ? '11:30' : '12:00')}
      status="ready"
      onZoom={() => undefined}
      onPan={() => undefined}
      {...props}
    />,
  );

describe('la carte', () => {
  test('pose des tuiles OpenStreetMap décoratives et crédite le fournisseur', () => {
    const html = render();
    expect(html).toContain('https://tile.openstreetmap.org/12/');
    expect(html).toContain('© contributeurs OpenStreetMap');
    expect(html).toContain('role="application"');
    expect(html).toContain('aria-label="Carte des positions partagées avec vous"');
  });

  test('une épingle par partage, nommée pour le lecteur d’écran avec la précision et le terme', () => {
    const html = render();
    expect(html).toContain('data-shared-location-pin="u-ada"');
    expect(html).toContain('aria-label="Ada Lovelace · à un quartier près · jusqu’à 11:30"');
  });

  test('le cercle de flou prend le rayon SERVI, converti en pixels à ce zoom', () => {
    const expected = Math.round(metersToPixels(800, 48.85, 12) * 2);
    const html = render();
    expect(html).toContain(`data-blur-diameter="${expected}"`);
  });

  test('une position exacte (rayon trop petit pour se voir) ne dessine pas de cercle', () => {
    const html = render({ locations: [location({ precision: 'exact', radiusMeters: 10 })] });
    expect(html).not.toContain('data-blur-diameter');
    expect(html).toContain('position exacte');
  });

  test('hors de l’emprise, l’épingle n’est pas posée — mais la liste la garde', () => {
    const far = location({ userId: 'u-loin', latitude: -33.9, longitude: 151.2 });
    const html = render({ locations: [far] });
    expect(html).not.toContain('data-shared-location-pin="u-loin"');
    expect(html).toContain('data-shared-location-row="u-loin"');
  });

  test('l’anneau de présence n’existe que si la présence est servie', () => {
    const html = render({ locations: [location(), location({ userId: 'u-inconnu', latitude: 48.851 })] });
    expect(html.match(/data-presence="online"/g)?.length).toBe(1);
    expect(html).toContain('Quelqu’un');
  });
});

describe('des personnes posées au même point (#19883)', () => {
  const pinAt = (html: string, id: string): { x: number; y: number } => {
    const match = new RegExp(`data-shared-location-pin="${id}"[^>]*style="left:(-?[\\d.]+)px;top:(-?[\\d.]+)px`).exec(html);
    return { x: Number(match?.[1]), y: Number(match?.[2]) };
  };
  const sameCity = [
    location({ userId: 'u-a', circle: 'FRIEND', precision: 'city', radiusMeters: 5000 }),
    location({ userId: 'u-b', circle: 'CLOSE', precision: 'city', radiusMeters: 5000 }),
    location({ userId: 'u-c', circle: 'BLOOD', precision: 'city', radiusMeters: 5000 }),
    location({ userId: 'u-d', circle: 'FRIEND', precision: 'city', radiusMeters: 5000 }),
  ];

  test('quatre positions au même point : quatre épingles distinctes, qui ne se recouvrent pas', () => {
    const html = render({ locations: sameCity });
    const pins = ['u-a', 'u-b', 'u-c', 'u-d'].map((id) => pinAt(html, id));
    pins.forEach((p) => expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true));
    pins.forEach((p, i) => pins.slice(i + 1).forEach((q) => expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThanOrEqual(56)));
  });

  test('chaque épingle de l’éventail porte le cercle de SA personne', () => {
    const html = render({ locations: sameCity });
    const circleOf = (id: string): string | undefined =>
      new RegExp(`data-shared-location-pin="${id}"[\\s\\S]*?data-shared-location-circle="([A-Z]+)"`).exec(html)?.[1];
    expect(['u-a', 'u-b', 'u-c', 'u-d'].map(circleOf)).toEqual(['FRIEND', 'CLOSE', 'BLOOD', 'FRIEND']);
  });

  test('le flou reste centré sur la position SERVIE : l’éventail ne déplace que les épingles', () => {
    const html = render({ locations: sameCity });
    const blurs = [...html.matchAll(/data-blur-diameter="(\d+)"[^>]*style="left:(-?[\d.]+)px;top:(-?[\d.]+)px/g)].map((m) => `${m[2]},${m[3]}`);
    expect(blurs).toHaveLength(4);
    expect(new Set(blurs).size).toBe(1);
  });

  test('une personne seule garde sa place exacte', () => {
    const html = render({ locations: [location()] });
    expect(pinAt(html, 'u-ada')).toEqual({ x: 200 - 28, y: 300 - 28 });
  });
});

describe('le cercle d’où vient la personne (#17013)', () => {
  test('le marqueur porte l’icône et la couleur du cercle SERVI, et le lecteur d’écran le dit', () => {
    const html = render({ locations: [location({ circle: 'CLOSE' })] });
    expect(html).toContain('data-shared-location-circle="CLOSE"');
    expect(html).toContain('🔥');
    expect(html).toContain('--kit-pin-tint:var(--color-warning)');
    expect(html).toContain('aria-label="Ada Lovelace · Proche · à un quartier près · jusqu’à 11:30"');
  });

  test('trois cercles, trois marqueurs qui se distinguent à l’œil et à l’oreille', () => {
    const html = render({
      locations: [
        location({ userId: 'u-a', circle: 'FRIEND' }),
        location({ userId: 'u-b', circle: 'CLOSE', latitude: 48.851 }),
        location({ userId: 'u-c', circle: 'BLOOD', latitude: 48.852 }),
      ],
    });
    expect(html).toContain('🤝');
    expect(html).toContain('🔥');
    expect(html).toContain('🩸');
    expect(html).toContain('--kit-pin-tint:var(--color-success)');
    expect(html).toContain('--kit-pin-tint:var(--color-error)');
    expect(html).toContain('Quelqu’un · Ami ·');
    expect(html).toContain('Quelqu’un · Sang ·');
  });

  test('sans cercle servi (serveur antérieur), le marqueur reste neutre et ne devine rien', () => {
    const html = render();
    expect(html).not.toContain('data-shared-location-circle');
    expect(html).not.toContain('--kit-pin-tint');
    expect(html).toContain('aria-label="Ada Lovelace · à un quartier près · jusqu’à 11:30"');
  });

  test('la langue de l’interface nomme le cercle', () => {
    expect(render({ language: 'en', locations: [location({ circle: 'BLOOD' })] })).toContain('Ada Lovelace · Blood ·');
  });

  test('la liste dit aussi le cercle', () => {
    const html = render({ locations: [location({ circle: 'FRIEND' })] });
    expect(html).toMatch(/data-shared-location-row="u-ada"[^>]*>Ada Lovelace · Ami · à un quartier près/);
  });
});

describe('la liste alternative', () => {
  test('dit la même chose que les épingles, pour qui n’a pas la carte', () => {
    const html = render();
    expect(html).toContain('Liste des positions');
    expect(html).toContain('data-shared-location-row="u-ada"');
    expect(html).toContain('Ada Lovelace · à un quartier près · jusqu’à 11:30');
  });
});

describe('les états', () => {
  test('sans partage : la carte reste, et rien ne dit « personne » (#21420)', () => {
    const html = render({ locations: [] });
    expect(html).not.toContain('Personne ne partage');
    expect(html).not.toContain('data-shared-locations-list');
    expect(html).toContain('https://tile.openstreetmap.org/');
  });

  test('le web émet sa position (#21624) : la carte ne prétend plus le contraire, et ne simule aucun bouton', () => {
    const html = render();
    expect(html).not.toContain('ne partage pas votre position');
    expect(html).not.toContain('data-share-my-location');
  });

  test('deux boutons de zoom nommés, disques de verre du kit de 44 px, groupés au bord de fin', () => {
    const host = document.createElement('div');
    host.innerHTML = render();
    const zoom = ['Agrandir la carte', 'Éloigner la carte'].map((label) => host.querySelector<HTMLElement>(`button[aria-label="${label}"]`));
    for (const button of zoom) {
      expect(button?.classList.contains('kit-btn')).toBe(true);
      expect(button?.getAttribute('style') ?? '').toContain('--kit-btn-d:44px');
      const corner = button?.closest('[data-glass-group]')?.parentElement?.className ?? '';
      expect(corner).toContain('end-2');
      expect(corner).not.toContain('right-2');
    }
  });

  test('la langue de l’interface change les mots, pas la carte', () => {
    const html = render({ language: 'en' });
    expect(html).toContain('Map of the locations shared with you');
    expect(html).toContain('Zoom in');
  });
});

describe('la carte plein écran (#22651)', () => {
  test('la carte couvre toute la scène, et le chrome se pose PAR-DESSUS elle', () => {
    const host = document.createElement('div');
    host.innerHTML = render({ top: <div data-test-top="" />, side: <div data-test-side="" /> });
    const scene = host.querySelector('[data-shared-locations]');
    expect(scene?.getAttribute('style') ?? '').toContain('height:600px');
    expect(host.querySelector('[role="application"]')?.className).toContain('inset-0');
    expect(scene?.querySelector('[data-test-top]')).not.toBeNull();
    expect(scene?.querySelector('[data-test-side]')?.closest('[role="application"]')).toBeNull();
  });

  test('le fond satellite pose l’imagerie Esri et la crédite', () => {
    const html = render({ mapStyle: 'satellite' });
    expect(html).toContain('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/12/');
    expect(html).toContain('© Esri, Maxar');
    expect(html).not.toContain('tile.openstreetmap.org');
  });

  test('côté publications, les épingles d’amis s’atténuent sans disparaître (#22640)', () => {
    const html = render({ peopleOpacity: 0.55 });
    expect(html).toMatch(/data-shared-location-pin="u-ada"[^>]*data-pin-opacity="0.55"/);
    expect(render()).toMatch(/data-shared-location-pin="u-ada"[^>]*data-pin-opacity="1"/);
  });
});
