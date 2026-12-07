import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';
import { ALL_PUBLICATION_KINDS, type PublicationKind } from '@/lib/map/publications';
import type { MapLayer, MapNotice } from '@/lib/map/unified-map-rules';
import { buttonNamed, createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { UnifiedMapFloatingButtons, UnifiedMapTopChrome } from './unified-map-chrome';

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

const top = (props: { readonly viewers?: number | null; readonly enabled?: ReadonlySet<PublicationKind>; readonly notices?: readonly MapNotice[]; readonly calls?: string[] } = {}) => {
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
    expect(capsule?.textContent).toContain('Visible par 3 personnes');
    await click(capsule);
    expect(calls).toEqual(['viewers']);
  });
});

describe('les puces de type', () => {
  test('trois puces nommées, chacune avec sa teinte ; allumées, elles se disent pressées', async () => {
    const node = await mount(top());
    const chips = [...node.querySelectorAll<HTMLElement>('[data-unified-map-chip]')];
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(['Posts', 'Réels', 'Stories']);
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'true', 'true']);
    expect(node.querySelectorAll('[data-unified-map-swatch]').length).toBe(3);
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

  test('chacun est un disque de verre de 44 px nommé, et dit son état courant', async () => {
    const node = await mount(buttons());
    const mode = labelled(node, 'Affichage des publications');
    const style = labelled(node, 'Fond de carte');
    const locate = labelled(node, 'Aller à ma position');
    [mode, style, locate].forEach((button) => {
      expect(button?.classList.contains('kit-btn')).toBe(true);
      expect(button?.getAttribute('style') ?? '').toMatch(/--kit-btn-d:\s*44px/);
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
