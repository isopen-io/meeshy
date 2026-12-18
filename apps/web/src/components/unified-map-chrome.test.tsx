import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ALL_PUBLICATION_KINDS, type PublicationKind } from '@/lib/map/publications';
import type { MapLayer, MapNotice } from '@/lib/map/unified-map-rules';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapFloatingButtons, UnifiedMapTopChrome } from './unified-map-chrome';
import type { MapSearchRow, UnifiedMapSearchModel } from './unified-map-search';

/**
 * **LE CHROME DE LA CARTE UNIFIÉE** (#22651, iso `topChrome`, `UnifiedMapKindChips`, `UnifiedMapNoticeStack` et
 * `UnifiedMapFloatingButtons` d'iOS) — par-dessus la carte : la capsule « qui me voit » seulement si quelqu'un me voit,
 * les puces de type (légende ET filtre, l'état dit sans la couleur), les bannières par couche, et les trois boutons
 * flottants qui disent leur état courant.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadCirclesCatalog('fr'), loadCirclesCatalog('en')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const searchOf = (calls: string[], overrides: Partial<UnifiedMapSearchModel> = {}): UnifiedMapSearchModel => ({
  open: false,
  text: '',
  searching: false,
  pending: false,
  rows: [],
  onOpen: () => calls.push('search:open'),
  onClose: () => calls.push('search:close'),
  onText: (text) => calls.push(`search:text:${text}`),
  onPick: (row) => calls.push(`search:pick:${row.kind}:${row.id}`),
  ...overrides,
});

const top = (props: { readonly viewers?: number | null; readonly enabled?: ReadonlySet<PublicationKind>; readonly notices?: readonly MapNotice[]; readonly calls?: string[]; readonly search?: Partial<UnifiedMapSearchModel> } = {}) => {
  const calls = props.calls ?? [];
  return (
    <UnifiedMapTopChrome
      language="fr"
      back={<a href="/discover" data-test-back="">Retour</a>}
      viewers={props.viewers ?? null}
      onViewers={() => calls.push('viewers')}
      enabledKinds={props.enabled ?? ALL_PUBLICATION_KINDS}
      onToggleKind={(kind) => calls.push(`toggle:${kind}`)}
      notices={props.notices ?? []}
      onRetry={(layer: MapLayer) => calls.push(`retry:${layer}`)}
      {...(props.search === undefined ? {} : { search: searchOf(calls, props.search) })}
    />
  );
};

describe('le haut de la carte', () => {
  test('le retour de l’écran se pose en tête', async () => {
    const node = await mount(top());
    expect(node.querySelector('[data-test-back]')).not.toBeNull();
  });

  test('personne ne me voit : aucune capsule, aucune phrase « personne » (#21420)', async () => {
    const node = await mount(top());
    expect(node.querySelector('[data-unified-map-viewers]')).toBeNull();
    expect(node.textContent ?? '').not.toContain('ersonne');
  });

  test('trois personnes me voient : la capsule le dit, et la toucher ouvre le partage', async () => {
    const calls: string[] = [];
    const node = await mount(top({ viewers: 3, calls }));
    const capsule = node.querySelector<HTMLElement>('[data-unified-map-viewers]');
    expect(capsule?.textContent?.trim()).toBe('3');
    expect(capsule?.querySelector('svg')).not.toBeNull();
    expect(capsule?.getAttribute('aria-label')).toBe('Visible par 3 personnes');
    await click(capsule);
    expect(calls).toEqual(['viewers']);
  });
});

describe('les puces de type', () => {
  test('quatre puces nommées, humeurs comprises (#24047), chacune avec sa teinte ; allumées, elles se disent pressées', async () => {
    const node = await mount(top());
    const chips = [...node.querySelectorAll<HTMLElement>('[data-unified-map-chip]')];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(['Posts', 'Réels', 'Stories', 'Humeurs']);
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true', 'true']);
    expect(node.querySelectorAll('[data-unified-map-swatch]').length).toBe(4);
  });

  test('un type éteint se dit non pressé : l’état ne tient jamais à la seule couleur', async () => {
    const node = await mount(top({ enabled: new Set(['POST', 'STORY'] as const) }));
    expect(node.querySelector('[data-unified-map-chip="REEL"]')?.getAttribute('aria-pressed')).toBe('false');
  });

  test('toucher une puce bascule son type', async () => {
    const calls: string[] = [];
    const node = await mount(top({ calls }));
    await click(node.querySelector<HTMLElement>('[data-unified-map-chip="REEL"]'));
    expect(calls).toEqual(['toggle:REEL']);
  });
});

describe('trouver sur la carte (#24047)', () => {
  const rows: readonly MapSearchRow[] = [
    { kind: 'person', id: 'u1', name: 'Amina Diallo', avatar: undefined, presence: 'online', ring: null },
    { kind: 'publication', id: 'p1', type: 'STATUS', caption: 'Café au bord du canal' },
  ];

  test('au repos : une loupe nommée de 44 px, aucun champ, aucun mot de plus', async () => {
    const calls: string[] = [];
    const bare = (await mount(top())).textContent;
    unmountAll();
    const node = await mount(top({ calls, search: {} }));
    const loupe = node.querySelector<HTMLElement>('[data-unified-map-search-open]');
    expect(loupe?.getAttribute('aria-label')).toBe('Chercher sur la carte');
    expect(loupe?.className).toContain('size-11');
    expect(node.querySelector('[data-unified-map-search-input]')).toBeNull();
    expect(node.textContent).toBe(bare ?? '');
    await click(loupe);
    expect(calls).toEqual(['search:open']);
  });

  test('ouvert : un champ unique, nommé, qui a le focus ; la loupe a cédé sa place', async () => {
    const node = await mount(top({ search: { open: true } }));
    const input = node.querySelector<HTMLInputElement>('[data-unified-map-search-input]');
    expect(input?.getAttribute('aria-label')).toBe('Chercher sur la carte');
    expect(input?.getAttribute('maxlength')).toBe('80');
    expect(document.activeElement).toBe(input);
    expect(node.querySelector('[data-unified-map-search-open]')).toBeNull();
    expect(node.querySelectorAll('input').length).toBe(1);
  });

  test('Échap referme, comme la croix', async () => {
    const calls: string[] = [];
    const node = await mount(top({ calls, search: { open: true, text: 'ami' } }));
    const input = node.querySelector<HTMLInputElement>('[data-unified-map-search-input]');
    await act(async () => {
      input?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    await click(node.querySelector<HTMLElement>('[data-unified-map-search-close]'));
    expect(calls).toEqual(['search:close', 'search:close']);
    expect(node.querySelector('[data-unified-map-search-close]')?.getAttribute('aria-label')).toBe('Fermer la recherche');
  });

  test('les résultats se lisent par signaux : un visage et un nom, une icône de type et ses premiers mots', async () => {
    const calls: string[] = [];
    const node = await mount(top({ calls, search: { open: true, text: 'a', searching: true, rows } }));
    const found = [...node.querySelectorAll<HTMLElement>('[data-unified-map-search-row]')];
    expect(found.map((row) => row.querySelector('[data-unified-map-search-label]')?.textContent)).toEqual(['Amina Diallo', 'Café au bord du canal']);
    expect(found[0]?.querySelector('[data-avatar], img, [aria-hidden="true"]')).not.toBeNull();
    expect(found[1]?.getAttribute('aria-label')).toBe('Humeur, Café au bord du canal');
    expect(found[1]?.querySelector('[data-unified-map-search-kind="STATUS"] svg')).not.toBeNull();
    await click(found[1] ?? null);
    await click(found[0] ?? null);
    expect(calls).toEqual(['search:pick:publication:p1', 'search:pick:person:u1']);
  });

  test('rien ne correspond : une ligne, pas davantage', async () => {
    const node = await mount(top({ search: { open: true, text: 'zzz', searching: true } }));
    expect(node.querySelector('[data-unified-map-search-results]')?.textContent).toBe('Rien ne correspond');
  });

  test('tant que la passerelle n’a pas répondu, le vide ne se dit pas', async () => {
    const node = await mount(top({ search: { open: true, text: 'zzz', searching: true, pending: true } }));
    expect(node.textContent ?? '').not.toContain('Rien ne correspond');
  });

  test('champ ouvert mais vide : aucune liste', async () => {
    const node = await mount(top({ search: { open: true } }));
    expect(node.querySelector('[data-unified-map-search-results]')).toBeNull();
  });
});

describe('les bannières par couche', () => {
  test('rien à dire, aucune bannière', async () => {
    const node = await mount(top());
    expect(node.querySelector('[data-unified-map-notice]')).toBeNull();
  });

  test('hors ligne : les positions affichées peuvent être dépassées', async () => {
    const node = await mount(top({ notices: [{ kind: 'offline' }] }));
    expect(node.querySelector('[data-unified-map-notice="offline"]')?.textContent).toContain('Hors ligne : les positions affichées peuvent être dépassées.');
  });

  test('une couche en échec se nomme, et Réessayer relance CETTE couche', async () => {
    const calls: string[] = [];
    const node = await mount(top({ notices: [{ kind: 'layerFailed', layer: 'publications' }], calls }));
    const banner = node.querySelector<HTMLElement>('[data-unified-map-notice="failed-publications"]');
    expect(banner?.textContent).toContain('Les publications proches n’ont pas pu être chargées.');
    await click(buttonNamed(banner ?? node, 'Réessayer'));
    expect(calls).toEqual(['retry:publications']);
  });

  test('ma position refusée : la carte marche sans elle, et le dit', async () => {
    const node = await mount(top({ notices: [{ kind: 'locationRefused' }] }));
    expect(node.querySelector('[data-unified-map-notice="locationRefused"]')?.textContent).toContain('Position non autorisée · la carte marche sans elle');
  });
});

const labelled = (node: ParentNode, label: string): HTMLButtonElement | null => node.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);

describe('les trois boutons flottants', () => {
  const buttons = (props: { readonly refused?: boolean; readonly calls?: string[] } = {}) => {
    const calls = props.calls ?? [];
    return (
      <UnifiedMapFloatingButtons
        language="fr"
        mode="density"
        style="standard"
        locationRefused={props.refused ?? false}
        onCycleMode={() => calls.push('mode')}
        onCycleStyle={() => calls.push('style')}
        onLocate={() => calls.push('locate')}
      />
    );
  };

  test('chacun est un disque de verre dessiné à 36 px (cible de 44) nommé, et dit son état courant', async () => {
    const node = await mount(buttons());
    const mode = labelled(node, 'Affichage des publications');
    const style = labelled(node, 'Fond de carte');
    const locate = labelled(node, 'Aller à ma position');
    [mode, style, locate].forEach((button) => {
      expect(button?.classList.contains('kit-btn')).toBe(true);
      expect(button?.getAttribute('style') ?? '').toMatch(/--kit-btn-d:\s*36px; --kit-btn-glyph: 18px; --kit-btn-slack: 4px/);
    });
    expect(mode?.getAttribute('aria-description')).toBe('Densité');
    expect(style?.getAttribute('aria-description')).toBe('Plan');
  });

  test('chaque bouton fait son geste', async () => {
    const calls: string[] = [];
    const node = await mount(buttons({ calls }));
    await click(labelled(node, 'Affichage des publications'));
    await click(labelled(node, 'Fond de carte'));
    await click(labelled(node, 'Aller à ma position'));
    expect(calls).toEqual(['mode', 'style', 'locate']);
  });

  test('ma position refusée : le bouton le dit', async () => {
    const node = await mount(buttons({ refused: true }));
    expect(labelled(node, 'Ma position, accès non autorisé')).not.toBeNull();
  });
});
