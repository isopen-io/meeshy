import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { stubPrototype } from '@/test-support/prototype-patch';

import { LiveAnnouncement } from './live-announcement';

/**
 * **L'ISSUE D'UN GESTE SE VOIT** (revue #7083, défaut majeur 3).
 *
 * Le défaut mesuré tenait dans une classe : `/discover` peignait sa pastille
 * dès que la région portait un texte, `/u/` la laissait en `sr-only`
 * INCONDITIONNELLEMENT — mêmes clés, même hook, deux produits. Ces témoins
 * gardent la loi partagée, pour que la prochaine surface qui la copie
 * n'invente pas une troisième variante.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let mounted: { readonly container: HTMLDivElement; readonly root: Root } | null = null;

afterEach(() => {
  act(() => mounted?.root.unmount());
  mounted?.container.remove();
  mounted = null;
});

function render(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { container, root };
  act(() => root.render(node));
  return container;
}

describe('LiveAnnouncement — la même loi sur les deux surfaces', () => {
  test('au repos elle reste `sr-only` : jamais une bande vide au bas de l’écran', () => {
    const el = render(<LiveAnnouncement text="" tone="neutral" marker="profile" />);
    const region = el.querySelector('[data-profile-announce]');
    expect(region?.getAttribute('class')).toBe('sr-only');
    expect(region?.getAttribute('data-announce-tone')).toBeNull();
  });

  test('dès qu’elle porte un texte, elle QUITTE `sr-only` — c’était le défaut de `/u/`', () => {
    const el = render(<LiveAnnouncement text="Demande envoyée" tone="neutral" marker="profile" />);
    const region = el.querySelector('[data-profile-announce]');
    expect(region?.getAttribute('class')).not.toBe('sr-only');
    expect(region?.getAttribute('class') ?? '').toContain('rounded-chip');
    expect(region?.textContent).toBe('Demande envoyée');
  });

  test('un ÉCHEC ne se lit pas comme une réussite : encre d’erreur et ton déclaré', () => {
    const el = render(<LiveAnnouncement text="Impossible de bloquer" tone="error" marker="profile" />);
    const region = el.querySelector<HTMLElement>('[data-profile-announce]');
    expect(region?.getAttribute('data-announce-tone')).toBe('error');
    expect(region?.style.backgroundColor).toBe('var(--color-error)');
  });

  /**
   * **L'ENCRE TIENT AA DANS LES DEUX SCHÉMAS** (revue-correction #6149,
   * défaut majeur 1, issue #7859) — `#fff` codé en dur ne tenait que 2,77:1
   * sur `--color-error` en sombre (`--color-danger` `#f87171`) ; le calcul
   * complet, depuis les jetons réels, vit dans
   * `live-announcement-contrast.test.ts`. Ce témoin-ci garde seulement que le
   * composant ne recopie plus jamais `#fff` — un jeton par schéma
   * (`--color-on-status`), jamais une constante.
   */
  test('l’encre d’erreur suit un jeton PAR SCHÉMA, jamais `#fff` recopié', () => {
    const el = render(<LiveAnnouncement text="Impossible de bloquer" tone="error" marker="profile" />);
    const region = el.querySelector<HTMLElement>('[data-profile-announce]');
    expect(region?.style.color).toBe('var(--color-on-status)');
    expect(region?.style.color).not.toBe('#fff');
  });

  test('les deux surfaces gardent leur point d’accroche de gate', () => {
    const profil = render(<LiveAnnouncement text="Bonjour" tone="neutral" marker="profile" />);
    expect(profil.querySelector('[data-profile-announce]')).not.toBeNull();
    act(() => mounted?.root.unmount());
    mounted?.container.remove();
    mounted = null;
    const decouvrir = render(<LiveAnnouncement text="Bonjour" tone="neutral" marker="discover" />);
    expect(decouvrir.querySelector('[data-discover-announce]')).not.toBeNull();
  });

  test('elle ANNONCE, elle ne prend aucun geste — le « Réessayer » reste le bouton d’action lui-même', () => {
    const el = render(<LiveAnnouncement text="Impossible de bloquer" tone="error" marker="profile" />);
    expect(el.querySelector('[data-profile-announce]')?.getAttribute('class') ?? '').toContain('pointer-events-none');
    expect(el.querySelector('[data-profile-announce] button')).toBeNull();
  });
});

describe('LiveAnnouncement — la pastille confirme le geste par un rebond et part en fondu (#21704)', () => {
  test('elle entre par la classe de rebond et reste montée le temps de sa sortie, sans retomber sèche', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { container, root };
    act(() => root.render(<LiveAnnouncement text="Épinglée" tone="neutral" marker="conversationRows" />));
    const region = () => container.querySelector('[data-conversation-rows-announce]');
    expect(region()?.getAttribute('class') ?? '').toContain('live-announce');
    expect(region()?.hasAttribute('data-leaving')).toBe(false);
    act(() => root.render(<LiveAnnouncement text="" tone="neutral" marker="conversationRows" />));
    expect(region()?.hasAttribute('data-leaving')).toBe(true);
    expect(region()?.textContent).toBe('Épinglée');
    expect(region()?.getAttribute('class')).not.toBe('sr-only');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
    });
    expect(region()?.getAttribute('class')).toBe('sr-only');
    expect(region()?.textContent).toBe('');
  });
});

describe('LiveAnnouncement — posée au-dessus d’une barre flottante (#21806)', () => {
  test('`bottomOffset` élève la pastille au-dessus de la barre et la passe devant elle', () => {
    const el = render(<LiveAnnouncement text="Lien copié" tone="neutral" marker="profile" bottomOffset="calc(env(safe-area-inset-bottom, 0px) + 96px)" />);
    const region = el.querySelector('[data-profile-announce]') as HTMLElement;
    expect(region.style.bottom).toContain('96px');
    expect(region.getAttribute('class') ?? '').toContain('z-20');
  });

  test('sans `bottomOffset`, elle reste à 20 px du bord sûr, devant le contenu', () => {
    const el = render(<LiveAnnouncement text="Lien copié" tone="neutral" marker="profile" />);
    const region = el.querySelector('[data-profile-announce]') as HTMLElement;
    expect(region.style.bottom).toContain('20px');
    expect(region.getAttribute('class') ?? '').toContain('z-20');
  });
});

/** Sous un `<dialog>` modal, la page est inerte et recouverte : une annonce restée dans l'écran ne se lit ni ne s'entend. happy-dom
 * ne connaît ni `dialog:modal` ni l'API Popover, on les lui prête ; que la pastille se PEIGNE au-dessus se vérifie au navigateur. */
describe('LiveAnnouncement — une fiche modale ouverte au-dessus de l’écran', () => {
  const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

  test('la région rejoint la fiche avant de parler, y dit le refus, et revient à l’écran quand elle se ferme', async () => {
    const query = document.querySelectorAll;
    document.querySelectorAll = ((selector: string) => query.call(document, selector === 'dialog:modal' ? 'dialog[open]' : selector)) as Document['querySelectorAll'];
    const restorePopover = stubPrototype(HTMLElement.prototype, 'showPopover', () => undefined);
    const sheet = document.createElement('dialog');
    document.body.appendChild(sheet);
    const regions = () => [...query.call(document, '[data-profile-announce]')];
    try {
      const say = (text: string) => <LiveAnnouncement text={text} tone="error" marker="profile" />;
      const screen = render(say(''));
      expect(screen.contains(regions()[0] ?? null)).toBe(true);

      sheet.setAttribute('open', '');
      await flush();
      expect(regions()).toHaveLength(1);
      expect(sheet.contains(regions()[0] ?? null)).toBe(true);
      expect(regions()[0]?.textContent).toBe('');

      act(() => mounted?.root.render(say('Hors ligne')));
      expect(regions()).toHaveLength(1);
      expect(sheet.contains(regions()[0] ?? null)).toBe(true);
      expect(regions()[0]?.textContent).toBe('Hors ligne');

      sheet.removeAttribute('open');
      await flush();
      expect(regions()).toHaveLength(1);
      expect(screen.contains(regions()[0] ?? null)).toBe(true);
    } finally {
      sheet.remove();
      restorePopover();
      document.querySelectorAll = query;
    }
  });

  test('une annonce posée DANS la fiche y reste, sans déménager', async () => {
    const query = document.querySelectorAll;
    document.querySelectorAll = ((selector: string) => query.call(document, selector === 'dialog:modal' ? 'dialog[open]' : selector)) as Document['querySelectorAll'];
    const restorePopover = stubPrototype(HTMLElement.prototype, 'showPopover', () => undefined);
    try {
      const host = render(
        <dialog open>
          <div data-own-place>
            <LiveAnnouncement text="Copié" tone="neutral" marker="profile" />
          </div>
        </dialog>,
      );
      await flush();
      expect(host.querySelector('[data-own-place] > [data-profile-announce]')?.textContent).toBe('Copié');
    } finally {
      restorePopover();
      document.querySelectorAll = query;
    }
  });
});
