import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { FRIENDS_QUERY_PREFIX, friendRequestsQueryKey } from '@/lib/api/friend-requests';
import { appQueryClient } from '@/lib/api/query-client';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { FriendsDoor } from './friends-door';
import { LIST_HEADER_DOORS, ListHeader } from './list-header';
import { StoryRail } from './story-rail';
import { PINNED_BAND_HEIGHT } from '@/lib/lens/pinned-rail';
import { HIDDEN_CHROME_EASE_OUT_MS } from '@/lib/reading-mode/metrics';
import type { StoryTrayGroup } from '@/lib/view/story-tray';

/**
 * `ListHeader` — la rangée d'en-tête ne cède rien, la bande épinglée a sa
 * rangée sous elle (#24573, qui retourne #6103). Voir le doc-comment du module
 * et celui de `PinnedRailBand` pour le miroir iOS (`PinnedStoryTrailBand`).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(() => {
  if (root !== undefined) {
    const r = root;
    act(() => {
      r.unmount();
    });
  }
  container?.remove();
  root = undefined;
  container = undefined;
  /* La porte des amis remplit le cache partagé : ce fichier rend ce qu'il a chargé (#24583). */
  appQueryClient.clear();
});

/**
 * LE CORPUS DU RAIL EST DÉSORMAIS CELUI DES STORIES (fusion #6080 ↔ #6103,
 * 2026-09-12) — ces témoins mesuraient la même géographie sur un corpus de
 * CONVERSATIONS ; seule la nature des tuiles a changé, pas ce qu'ils affirment.
 * L'identité de la tuile focalisable est passée de `data-conversation` à
 * `data-story-author`, pour la même raison et au même endroit.
 */
const group = (authorId: string, displayName: string): StoryTrayGroup => ({
  authorId,
  author: { id: authorId, displayName } as StoryTrayGroup['author'],
  stories: [],
  latestAt: 0,
  hasUnseen: true,
  isMine: false,
  entryStoryId: `st-${authorId}`,
});

const GROUPS: readonly StoryTrayGroup[] = [group('c-1', 'Amina Diallo')];

function mount(pinned: boolean): HTMLDivElement {
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  act(() => {
    r.render(
      <ListHeader
        pinned={pinned}
        railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
        conversations={[]}
        viewerId="u-viewer"
      />,
    );
  });
  return c;
}

function rerender(el: HTMLDivElement, pinned: boolean): void {
  void el;
  act(() => {
    root!.render(
      <ListHeader
        pinned={pinned}
        railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
        conversations={[]}
        viewerId="u-viewer"
      />,
    );
  });
}

const DOORS = 'header > a, header > button';

describe('ListHeader — la rangée d’en-tête ne cède rien, la bande a sa rangée (#24573)', () => {
  test('non épinglé : le titre est visible, aucune bande dans le document', () => {
    const el = mount(false);
    const h1 = el.querySelector('h1');
    expect(h1).not.toBeNull();
    expect(h1?.getAttribute('aria-hidden')).toBeNull();
    expect(el.querySelector('[data-rail="pinned"]')).toBeNull();
    expect(el.querySelector('[data-pinned-band]')).toBeNull();
  });

  test('épinglé : le titre RESTE lisible et annoncé, la bande se pose dans SA rangée, hors du créneau du titre', () => {
    const el = mount(true);
    const h1 = el.querySelector('h1') as HTMLElement;
    expect(h1.textContent).toBe('Chats');
    expect(h1.getAttribute('aria-hidden')).toBeNull();
    expect(h1.closest('[inert]')).toBeNull();
    expect(h1.style.opacity).toBe('');
    const bande = el.querySelector('[data-rail="pinned"]');
    expect(bande).not.toBeNull();
    // La bande ne vit PLUS dans le créneau du titre : elle a sa rangée, enfant
    // direct de l'en-tête, posée sous lui sans rien pousser.
    expect(h1.parentElement?.contains(bande)).toBe(false);
    const rangee = bande?.closest('[data-pinned-band]') as HTMLElement | null;
    expect(rangee?.parentElement?.tagName).toBe('HEADER');
    expect(rangee?.style.height).toBe(`${PINNED_BAND_HEIGHT}px`);
    const classes = rangee?.className.split(' ') ?? [];
    ['absolute', 'inset-x-0', 'top-full'].forEach((classe) => expect(classes).toContain(classe));
    expect((el.querySelector('header') as HTMLElement).className.split(' ')).toContain('relative');
  });

  test('épinglé ou non, les quatre portes restent dans l’arbre, ni inertes ni masquées', () => {
    for (const pinned of [false, true]) {
      const el = mount(pinned);
      const doors = [...el.querySelectorAll(DOORS)];
      expect(doors).toHaveLength(LIST_HEADER_DOORS);
      doors.forEach((door) => {
        expect(door.closest('[inert]')).toBeNull();
        expect(door.closest('[aria-hidden="true"]')).toBeNull();
      });
      act(() => {
        root!.unmount();
      });
      container?.remove();
    }
    mount(false);
  });

  test('la bande suit les portes dans le document : le clavier lit la rangée d’en-tête, puis la bande', () => {
    const el = mount(true);
    const doors = [...el.querySelectorAll(DOORS)];
    const tuile = el.querySelector('[data-rail="pinned"] a[data-story-author]') as HTMLElement;
    const apres = (a: Element, b: Element): boolean => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(doors.every((door) => apres(door, tuile))).toBe(true);
  });

  test('la bande pleine largeur ne garde aucun dégagement de fin : elle ne passe plus sous les portes', () => {
    const el = mount(true);
    const rail = el.querySelector('[data-rail="pinned"]') as HTMLElement;
    expect(rail.style.paddingInline).toBe('16px');
    expect(rail.style.paddingInlineEnd).toBe('');
  });

  test('aucune porte Ma Légende dans l’en-tête : l’échelle flottante la porte déjà', () => {
    for (const pinned of [false, true]) {
      const el = mount(pinned);
      expect(el.querySelector('a[aria-label^="Ma Légende"]')).toBeNull();
      expect(el.querySelector('a[href="/progression"]')).toBeNull();
      act(() => {
        root!.unmount();
      });
      container?.remove();
    }
    mount(false);
  });

  test('la bascule true → false retire la bande, après son fondu de sortie (#18327)', async () => {
    const el = mount(true);
    expect(el.querySelector('[data-rail="pinned"]')).not.toBeNull();
    rerender(el, false);
    const sortante = el.querySelector('[data-rail="pinned"]')?.closest('[data-layer-motion]');
    expect(sortante?.hasAttribute('data-leaving')).toBe(true);
    expect(sortante?.hasAttribute('inert')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, HIDDEN_CHROME_EASE_OUT_MS + 30));
    });
    expect(el.querySelector('[data-rail="pinned"]')).toBeNull();
  });
});

describe('ListHeader — les deux boutons d’en-tête (#5652, réaccordés #6080)', () => {
  test('« Créer un lien de partage » et « Nouvelle conversation » sont rendus', () => {
    const el = mount(false);
    expect(el.querySelector('button[aria-label="Créer un lien de partage"]')).not.toBeNull();
    expect(el.querySelector('a[aria-label="Nouvelle conversation"]')).not.toBeNull();
  });

  test('« Créer un lien de partage » ouvre la feuille de choix', () => {
    const el = mount(false);
    const bouton = el.querySelector('button[aria-label="Créer un lien de partage"]') as HTMLButtonElement;
    act(() => {
      bouton.click();
    });
    expect(el.querySelector('dialog')).not.toBeNull();
  });
});

describe('ListHeader — « Chats », la carte et les amis (#21315)', () => {
  test('le titre est « Chats »', () => {
    expect(mount(false).querySelector('h1')?.textContent).toBe('Chats');
  });

  test('quatre portes de 44, dans l’ordre d’iOS : carte, amis, partage, nouvelle conversation', () => {
    const el = mount(false);
    const doors = [...el.querySelectorAll('header > a, header > button')];
    expect(doors.map((door) => (door.hasAttribute('data-friends-door') ? 'Amis' : door.getAttribute('aria-label')))).toEqual([
      'Carte des amis',
      'Amis',
      'Créer un lien de partage',
      'Nouvelle conversation',
    ]);
    expect(doors).toHaveLength(LIST_HEADER_DOORS);
    doors.forEach((door) => {
      const box = (door.hasAttribute('data-list-share') ? door.getAttribute('style') ?? '' : '').replace(/\s/g, '');
      expect(door.className.includes('size-11') || (box.includes('--kit-btn-d:40px') && box.includes('--kit-btn-slack:2px') && door.className.includes('mx-0.5'))).toBe(true);
    });
  });

  test('la carte mène aux positions partagées, les amis à la vue Amis', () => {
    const el = mount(false);
    expect(el.querySelector('a[data-list-map]')?.getAttribute('href')).toBe('/positions');
    expect(el.querySelector('a[data-friends-door]')?.getAttribute('href')).toBe('/discover');
  });
});

describe('ListHeader — les portes sont du verre du kit (#21704)', () => {
  test('carte, amis, partage et nouvelle conversation rendent un disque de verre du kit, aucun disque teinté à la main', () => {
    const el = mount(false);
    const doors = [...el.querySelectorAll('header > a, header > button')];
    expect(doors).toHaveLength(4);
    doors.forEach((door) => {
      expect(door.matches('.kit-btn') || door.querySelector('.kit-btn') !== null).toBe(true);
      expect(door.outerHTML).not.toContain('var(--color-ios-brand) 14%');
    });
  });

  test('les quatre disques prennent le ton carte du kit, lisible sur le fond uni de la liste (#21704)', () => {
    const el = mount(false);
    const doors = [...el.querySelectorAll('header > a, header > button')];
    doors.forEach((door) => {
      const disc = door.matches('[data-glass-tone]') ? door : door.querySelector('[data-glass-tone]');
      expect(disc?.getAttribute('data-glass-tint')).toBe('card');
    });
  });

  test('la pastille des demandes des amis passe par le badge du disque', () => {
    const el = mount(false);
    const door = el.querySelector('a[data-friends-door]') as HTMLElement;
    expect(door.querySelector('.kit-btn')).not.toBeNull();
  });
});

describe('ListHeader — le lien de partage montre son résultat (#21704)', () => {
  test('aucune région sr-only privée : l’issue part sur la pastille visible de l’écran', () => {
    const el = mount(false);
    expect(el.querySelector('header [role="status"]')).toBeNull();
  });
});

describe('ListHeader — le focus passe à la tuile jumelle du grand rail', () => {
  function mountWithGrandRail(pinned: boolean): HTMLDivElement {
    const c = document.createElement('div');
    document.body.appendChild(c);
    const r = createRoot(c);
    container = c;
    root = r;
    act(() => {
      r.render(
        <div>
          <ListHeader
            pinned={pinned}
            railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
            conversations={[]}
            viewerId="u-viewer"
          />
          <StoryRail variant="grande" groups={GROUPS} loading={false} language="fr" />
        </div>,
      );
    });
    return c;
  }

  test('un focus dans la bande, puis un retrait de la bande, retrouve la tuile du grand rail', () => {
    const el = mountWithGrandRail(true);
    const pinnedTile = el.querySelector('[data-rail="pinned"] a[data-story-author="c-1"]') as HTMLElement;
    act(() => {
      pinnedTile.focus();
    });
    expect(document.activeElement).toBe(pinnedTile);

    act(() => {
      root!.render(
        <div>
          <ListHeader
            pinned={false}
            railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
            conversations={[]}
            viewerId="u-viewer"
          />
          <StoryRail variant="grande" groups={GROUPS} loading={false} language="fr" />
        </div>,
      );
    });

    const grandeTile = el.querySelector('[data-rail="grande"] a[data-story-author="c-1"]');
    expect(document.activeElement).toBe(grandeTile);
  });

  /**
   * LE REPORT DE FOCUS NE REPREND QUE CE QUE LE DÉMONTAGE A ORPHELINÉ
   * (revue #6103). Mémoriser la dernière tuile focalisée SUFFIT à savoir où
   * REMETTRE le focus, jamais à savoir S'IL FAUT le remettre : un utilisateur
   * qui parcourt la bande au clavier, puis va écrire dans la barre de
   * recherche, puis fait remonter la liste, se voyait ARRACHER le curseur du
   * champ pour le poser sur une tuile du grand rail — la bande n'avait plus
   * le focus depuis longtemps. Le seul fait qui autorise la reprise est que
   * le retrait ait laissé le focus SUR `<body>`.
   */
  test('un focus PARTI ailleurs avant le retrait n’est jamais arraché', () => {
    const el = mountWithGrandRail(true);
    const pinnedTile = el.querySelector('[data-rail="pinned"] a[data-story-author="c-1"]') as HTMLElement;
    act(() => {
      pinnedTile.focus();
    });
    const ailleurs = document.createElement('input');
    document.body.appendChild(ailleurs);
    act(() => {
      ailleurs.focus();
    });
    // Identité comparée en BOOLÉEN : `toBe` sur un nœud sérialise tout
    // l'arbre React quand il rougit, et le témoin s'étrangle avant de dire
    // ce qu'il a trouvé.
    expect(document.activeElement === ailleurs).toBe(true);

    act(() => {
      root!.render(
        <div>
          <ListHeader
            pinned={false}
            railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
            conversations={[]}
            viewerId="u-viewer"
          />
          <StoryRail variant="grande" groups={GROUPS} loading={false} language="fr" />
        </div>,
      );
    });

    expect((document.activeElement as HTMLElement | null)?.tagName).toBe('INPUT');
    expect(document.activeElement === ailleurs).toBe(true);
    ailleurs.remove();
  });

  test('sans focus préalable dans la bande, le retrait ne déplace rien', () => {
    const el = mountWithGrandRail(true);
    (document.activeElement as HTMLElement | null)?.blur?.();
    const before = document.activeElement;

    act(() => {
      root!.render(
        <div>
          <ListHeader
            pinned={false}
            railProps={{ groups: GROUPS, loading: false, language: 'fr' }}
            conversations={[]}
            viewerId="u-viewer"
          />
          <StoryRail variant="grande" groups={GROUPS} loading={false} language="fr" />
        </div>,
      );
    });

    expect(document.activeElement).toBe(before);
    void el;
  });
});

/**
 * L’ÉTAT CHARGÉ PAR LA PORTE NE SURVIT PAS AU FICHIER QUI LE CHARGE (#24583) —
 * `ListHeader` monte `FriendsDoor`, dont les crochets remplissent le cache
 * partagé sous le préfixe `friends` (panier `received`, liens de relation).
 * Le premier témoin ci-dessous charge cet état ; le second, qui court juste
 * après et dont le seul nettoyage entre les deux est l'`afterEach` du fichier,
 * doit hériter d’un cache vide : c’est le fichier pollueur qui le rend, pas
 * le fichier victime (`feed.test.tsx`) qui doit se défendre.
 */
describe('ListHeader — le cache friends ne survit pas au témoin (#24583)', () => {
  const friendsQueries = () => appQueryClient.getQueryCache().findAll({ queryKey: [...FRIENDS_QUERY_PREFIX] });

  async function attendre(condition: () => boolean): Promise<void> {
    for (let i = 0; i < 100 && !condition(); i += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
  }

  test('le montage charge le panier received des fixtures dans le cache partagé', async () => {
    mount(false);
    await attendre(() => appQueryClient.getQueryData(friendRequestsQueryKey('received')) !== undefined);
    expect(appQueryClient.getQueryData(friendRequestsQueryKey('received'))).not.toBeUndefined();
    expect(friendsQueries().length).toBeGreaterThan(0);
  });

  test('le témoin suivant hérite d’un cache friends vide, et la porte se nomme « Amis »', () => {
    expect(friendsQueries()).toHaveLength(0);
    const html = renderToStaticMarkup(<FriendsDoor language="fr" plain />);
    const anchor = html.match(/<a [^>]*data-friends-door[^>]*>/)?.[0] ?? '';
    expect(anchor).toContain('aria-label="Amis"');
  });
});
