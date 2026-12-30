import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { FLOATING_BUTTON, FLOATING_SIDE } from '@/lib/view/floating-corridor';
import { StoryRail } from './story-rail';
import { RAIL_TILE_COMPACT, RAIL_TILE_GRANDE } from './rail-tile';
import type { StoryTrayGroup } from '@/lib/view/story-tray';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

/**
 * `StoryRail` — UN rail, DEUX géographies (#6103), sur le corpus des STORIES
 * (#6080). Voir le doc-comment du module pour le pourquoi
 * (`StoryTrayView.swift`, `ConversationListView.swift:1659-1671`).
 *
 * **CE FICHIER EST LE PORTAGE DE `conversation-rail.test.tsx`** (fusion du
 * 2026-09-12). Les quatorze témoins de dev mesuraient cette géographie sur un
 * corpus de conversations ; ils la mesurent ici sur un corpus de stories. Ce
 * qui a changé est nommé au cas par cas ci-dessous — jamais silencieusement,
 * parce qu'un témoin qu'on adapte sans le dire est un témoin qu'on affaiblit.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('en');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

/**
 * Démonte la racine montée, s'il y en a une. Appelé par `afterEach` ET par
 * `mount` : un témoin qui monte deux fois (une boucle sur les variantes)
 * laissait sinon la PREMIÈRE racine vivante après la fin du fichier — et depuis
 * que chaque avatar écoute la carte de présence (#10956), son abonnement au
 * `presenceStore` global repeignait une racine orpheline dans le fichier
 * suivant, après le retrait de happy-dom (`window.event` indéfini).
 */
function unmountCurrent(): void {
  if (root !== undefined) {
    const r = root;
    act(() => {
      r.unmount();
    });
  }
  container?.remove();
  root = undefined;
  container = undefined;
}

afterEach(unmountCurrent);

/**
 * `stories` porte désormais UNE story par défaut (#5817) — un
 * `StoryTrayGroup` réel n'est JAMAIS construit vide (`groupStoriesByAuthor`
 * ne pousse un groupe qu'à partir d'au moins une story), et la tuile a
 * maintenant besoin d'un id de story RÉEL pour composer son lien
 * (`group.entryStoryId`, posé par `groupStoriesByAuthor`,
 * `lib/view/story-tray.ts`).
 */
const group = (authorId: string, displayName: string): StoryTrayGroup => ({
  authorId,
  author: { id: authorId, displayName } as StoryTrayGroup['author'],
  stories: [{ id: `st-${authorId}`, isViewedByMe: false } as StoryTrayGroup['stories'][number]],
  latestAt: 0,
  hasUnseen: true,
  isMine: false,
  entryStoryId: `st-${authorId}`,
});

function mount(props: {
  readonly variant: 'grande' | 'pinned';
  readonly groups: readonly StoryTrayGroup[];
  readonly loading?: boolean;
  readonly inert?: boolean;
  readonly language?: InterfaceLanguage;
}): HTMLDivElement {
  unmountCurrent();
  const c = document.createElement('div');
  document.body.appendChild(c);
  const r = createRoot(c);
  container = c;
  root = r;
  act(() => {
    r.render(
      <StoryRail
        variant={props.variant}
        groups={props.groups}
        loading={props.loading ?? false}
        language={props.language ?? 'fr'}
        {...(props.inert === undefined ? {} : { inert: props.inert })}
      />,
    );
  });
  return c;
}

describe('StoryRail — la grande en flux, la compacte épinglée', () => {
  test('`grande` rend un `ul[data-rail="grande"]`, tuiles GRANDES, libellés visibles', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    const ul = el.querySelector('ul[data-rail="grande"]');
    expect(ul).not.toBeNull();
    expect(ul?.querySelector(`[data-rail-tile="${RAIL_TILE_GRANDE}"]`)).not.toBeNull();
    expect(el.textContent).toContain('Amina Diallo');
  });

  /**
   * **LE LIBELLÉ DU GROUPE DU LECTEUR SUIT LA LANGUE D'INTERFACE** (#6550) —
   * `storyAuthorLabel()` est partagée par ce rail et `routes/stories.tsx` ; ce
   * témoin couvre le site d'appel du rail, rendu en `en`, comme le demande le
   * critère de fin de #6550.
   */
  test('la tuile du lecteur suit la langue d\'interface — jamais « Votre story » figé (#6550)', () => {
    const mienne: StoryTrayGroup = { ...group('u-moi', 'peu importe'), isMine: true };
    const el = mount({ variant: 'grande', groups: [mienne], language: 'en' });
    expect(el.textContent).toContain('Your story');
    expect(el.textContent).not.toContain('Votre story');
  });

  /**
   * L'`aria-label` a CHANGÉ DE TEXTE, pas de rôle : « Accès rapide aux
   * conversations » disait vrai du corpus d'avant et mentirait sur celui-ci.
   * Ce que le témoin garde est l'invariant — la bande NOMME sa région tant
   * qu'elle est atteignable (c'est le grand rail qui perd son nom sous `inert`,
   * jamais elle).
   */
  test('`pinned` rend un `ul[data-rail="pinned"]`, tuiles COMPACTES, aucun libellé — aria-label conservé', () => {
    const el = mount({ variant: 'pinned', groups: [group('u-amina', 'Amina Diallo')] });
    const ul = el.querySelector('ul[data-rail="pinned"]');
    expect(ul).not.toBeNull();
    expect(ul?.querySelector(`[data-rail-tile="${RAIL_TILE_COMPACT}"]`)).not.toBeNull();
    expect(el.textContent).not.toContain('Amina Diallo');
    expect(ul?.getAttribute('aria-label')).toBe('Stories');
  });

  test('le rail se nomme dans la langue d’interface — « Storys » en allemand, jamais « Stories » figé (#7566)', async () => {
    await loadInterfaceCatalog('de');
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')], language: 'de' });
    expect(el.querySelector('ul[data-rail="grande"]')?.getAttribute('aria-label')).toBe('Storys');
  });

  /**
   * **AUCUN PLAFOND, COMME iOS** (#21704) — `StoryTrayView` rend `myStoryButton` puis
   * `ForEach(visibleGroups)`, sans troncature (`StoryTrayProjection.visibleGroups`) : la
   * `LentilleRailPolicy.visibleEntries` qui coupait à six n'existe plus dans `apps/ios`.
   */
  test('sept auteurs, sept tuiles, dans les DEUX géographies', () => {
    const sept = Array.from({ length: 7 }, (_, i) => group(`u-${i}`, `Auteur ${i}`));
    for (const variant of ['grande', 'pinned'] as const) {
      const el = mount({ variant, groups: sept });
      expect(el.querySelectorAll('[data-rail-tile]').length).toBe(7);
      act(() => {
        root!.unmount();
      });
      root = undefined;
    }
    mount({ variant: 'grande', groups: sept });
  });

  /**
   * **LE SQUELETTE A CHANGÉ DE FORME**, et c'est l'apport de #6080 : dev posait
   * UNE tuile fantôme INVISIBLE (`visibility: hidden`) qui réservait la hauteur ;
   * #6080 peint des tuiles grises VISIBLES. Les deux tiennent la place — c'est
   * la propriété que `check-lens.mjs` mesure — mais un squelette visible DIT
   * qu'on charge, là où une tuile invisible laisse un blanc inexpliqué. Ce que
   * le témoin garde : il tient la place, et il est hors de l'arbre
   * d'accessibilité.
   */
  test('chargement + corpus vide, `grande` ⇒ un squelette aria-hidden qui tient la place', () => {
    const el = mount({ variant: 'grande', groups: [], loading: true });
    const squelette = el.querySelectorAll('li[aria-hidden="true"]');
    expect(squelette.length).toBeGreaterThan(0);
    expect((squelette[0] as HTMLElement).style.width).not.toBe('');
  });

  test('chargement, `grande` ⇒ les tuiles d’attente sont des cercles du squelette du kit à la cote de l’anneau (#21704)', () => {
    const el = mount({ variant: 'grande', groups: [], loading: true });
    const cercles = el.querySelectorAll('li[aria-hidden="true"] [data-kit-skeleton][data-shape="circle"]');
    expect(cercles.length).toBe(4);
  });

  test('chargement + corpus vide, `pinned` ⇒ AUCUN squelette', () => {
    const el = mount({ variant: 'pinned', groups: [], loading: true });
    expect(el.querySelector('ul[data-rail="pinned"]')).toBeNull();
  });

  test('corpus vide SANS chargement ⇒ rien de rendu', () => {
    const el = mount({ variant: 'grande', groups: [], loading: false });
    expect(el.innerHTML).toBe('');
  });

  /**
   * Le masquage est passé du style INLINE (`scrollbarWidth: 'none'`, dev) à la
   * classe utilitaire `scrollbar-none` (#6080), qui couvre aussi le pseudo-
   * élément WebKit — un `scrollbar-width` seul ne masque rien sur Chromium. Le
   * témoin mesure donc la CLASSE, pas le style.
   */
  test('le conteneur horizontal masque sa barre de défilement (iOS `showsIndicators: false`)', () => {
    for (const variant of ['grande', 'pinned'] as const) {
      const el = mount({ variant, groups: [group('u-amina', 'Amina Diallo')] });
      const ul = el.querySelector(`ul[data-rail="${variant}"]`) as HTMLElement;
      expect(ul.classList.contains('scrollbar-none')).toBe(true);
    }
  });
});

/**
 * `inert` — LE GRAND RAIL NE DOUBLE PAS LA BANDE AU CLAVIER (#6103,
 * revue-correction). Voir le doc-comment du module : sans cette garde, les
 * liens du grand rail restaient à la fois dans l'ordre de TABULATION et
 * dans l'arbre D'ACCESSIBILITÉ pendant que la bande, montée ailleurs,
 * portait le MÊME corpus sous le MÊME `aria-label` — un doublon, dans les
 * deux sens.
 */
describe('StoryRail — le bout du grand rail reste hors du couloir des disques flottants (#21704)', () => {
  test('une réserve de fin à la largeur du couloir, et un voile qui ne prend aucun geste', () => {
    const el = mount({ variant: 'grande', groups: [group('a1', 'Awa'), group('b2', 'Bilal')] });
    const rail = el.querySelector<HTMLElement>('ul[data-rail="grande"]');
    expect(rail?.style.paddingInlineEnd).toBe(`${FLOATING_BUTTON + FLOATING_SIDE + 16}px`);
    const voile = el.querySelector<HTMLElement>('[data-rail-veil]');
    expect(voile?.getAttribute('aria-hidden')).toBe('true');
    expect(voile?.className ?? '').toContain('pointer-events-none');
    expect(voile?.querySelector('a, button')).toBeNull();
    expect(voile?.style.width).toBe(`${FLOATING_BUTTON + FLOATING_SIDE + 16}px`);
  });

  /* La bande a sa rangée pleine largeur sous l'en-tête (#24573) : au-dessus du
     couloir des disques, elle ne passe plus sous aucun bouton. Sa marge est
     celle du grand plateau, symétrique. */
  test('la bande épinglée n’a ni réserve de fin ni voile : la marge du plateau, des deux côtés', () => {
    const el = mount({ variant: 'pinned', groups: [group('a1', 'Awa')] });
    expect(el.querySelector('[data-rail-veil]')).toBeNull();
    const rail = el.querySelector<HTMLElement>('ul[data-rail="pinned"]');
    expect(rail?.style.paddingInline).toBe('16px');
    expect(rail?.style.paddingInlineEnd).toBe('');
  });
});

describe('StoryRail — `inert` retire le grand rail du clavier et de l’accessibilité', () => {
  test('`inert` pose l’attribut HTML natif sur le `<ul>`', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')], inert: true });
    const ul = el.querySelector('ul[data-rail="grande"]') as HTMLElement;
    expect(ul.hasAttribute('inert')).toBe(true);
  });

  test('sans `inert` (défaut), l’attribut reste ABSENT — jamais `inert="false"`', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    const ul = el.querySelector('ul[data-rail="grande"]') as HTMLElement;
    expect(ul.hasAttribute('inert')).toBe(false);
  });

  test('`inert` : aucun lien du rail n’est FOCALISABLE — `.focus()` reste sans effet', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')], inert: true });
    const lien = el.querySelector('a[data-story-author="u-amina"]') as HTMLElement;
    document.body.focus();
    act(() => {
      lien.focus();
    });
    // Un `<ul>` marqué `inert` retire tout son sous-arbre de l'ordre de
    // tabulation ET empêche le focus PROGRAMMATIQUE : `.focus()` sur un lien
    // qu'il contient ne doit JAMAIS le rendre actif.
    expect(document.activeElement).not.toBe(lien);
  });

  test('`inert` : la région perd son `aria-label` — deux régions ne peuvent plus s’annoncer sous le MÊME nom', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')], inert: true });
    const ul = el.querySelector('ul[data-rail="grande"]') as HTMLElement;
    expect(ul.getAttribute('aria-label')).toBeNull();
  });

  test('`pinned` n’est JAMAIS inerte — la bande révélée sous l’en-tête reste, elle, atteignable', () => {
    const el = mount({ variant: 'pinned', groups: [group('u-amina', 'Amina Diallo')] });
    const ul = el.querySelector('ul[data-rail="pinned"]') as HTMLElement;
    expect(ul.hasAttribute('inert')).toBe(false);
    const lien = el.querySelector('a[data-story-author="u-amina"]') as HTMLElement;
    act(() => {
      lien.focus();
    });
    expect(document.activeElement).toBe(lien);
  });
});

/**
 * **LES DEUX APPORTS DE #6080 QUE LA GÉOGRAPHIE NE COUVRE PAS** — ils n'ont
 * pas d'équivalent chez dev, donc aucun témoin à porter : ils sont neufs ici.
 */
describe('StoryRail — ce que le corpus des stories apporte', () => {
  /**
   * #5817 — la tuile ouvre désormais LE LECTEUR PLEIN ÉCRAN (`/story/$post`),
   * jamais le fil ET jamais non plus l'ancienne destination `/stories?author=`
   * (#6080) : elle pose l'id d'ENTRÉE qu'elle a calculé (`entryStoryId()`),
   * pas l'id de l'auteur.
   */
  test('chaque tuile mène À LA STORY de son auteur (/story/$post), jamais au fil ni à /stories', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    const lien = el.querySelector('a[data-story-author="u-amina"]') as HTMLAnchorElement;
    expect(lien.getAttribute('href')).toBe('/story/st-u-amina?from=story_rail');
  });

  test('le grand plateau finit par « Voir toutes les stories », DERNIÈRE cellule du défilement, sans (+) en double (#21704)', () => {
    const grande = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    expect(grande.querySelector('a[aria-label="Créer une story"]')).toBeNull();
    const all = grande.querySelector('a[aria-label="Voir toutes les stories"]') as HTMLAnchorElement;
    expect(all.getAttribute('href')).toBe('/stories');
    expect(all.className).toContain('size-11');
    const cells = [...grande.querySelectorAll('ul[data-rail="grande"] > li')];
    expect(cells[cells.length - 1]?.contains(all)).toBe(true);
    expect(cells[cells.length - 1]?.hasAttribute('data-rail-see-all')).toBe(true);
    expect(cells[cells.length - 1]?.hasAttribute('data-rail-tile')).toBe(false);
    expect(grande.querySelector('[data-rail="grande"]')?.getAttribute('style')).not.toContain('padding-inline-end: 104px');
    act(() => {
      root!.unmount();
    });
    root = undefined;
    const pinned = mount({ variant: 'pinned', groups: [group('u-amina', 'Amina Diallo')] });
    expect(pinned.querySelector('a[aria-label="Voir toutes les stories"]')).toBeNull();
  });

  test('un auteur qui a plusieurs stories l’ANNONCE, et le non-vu aussi', () => {
    const plusieurs: StoryTrayGroup = {
      ...group('u-amina', 'Amina Diallo'),
      stories: [{} as StoryTrayGroup['stories'][number], {} as StoryTrayGroup['stories'][number]],
    };
    const el = mount({ variant: 'grande', groups: [plusieurs] });
    const lien = el.querySelector('a[data-story-author="u-amina"]') as HTMLElement;
    expect(lien.getAttribute('aria-label')).toBe('Amina Diallo, 2 stories, non vues');
  });

  test('un anneau NON vu porte `data-accented` — le gate de la Lentille le mesure', () => {
    const el = mount({ variant: 'grande', groups: [{ ...group('u-amina', 'Amina Diallo'), hasUnseen: true }] });
    expect(el.querySelector('[data-anneau][data-accented="true"]')).not.toBeNull();
  });

  test('un anneau VU ne porte PAS `data-accented`', () => {
    const el = mount({ variant: 'grande', groups: [{ ...group('u-amina', 'Amina Diallo'), hasUnseen: false }] });
    expect(el.querySelector('[data-anneau]')?.hasAttribute('data-accented')).toBe(false);
  });

  test('une humeur active peint un badge `data-mood`, absent sans humeur', () => {
    const avecHumeur = mount({
      variant: 'grande',
      groups: [{ ...group('u-amina', 'Amina Diallo'), moodEmoji: '🎉' }],
    });
    expect(avecHumeur.querySelector('[data-mood="🎉"]')?.textContent).toBe('🎉');

    act(() => {
      root!.unmount();
    });
    root = undefined;
    const sansHumeur = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    expect(sansHumeur.querySelector('[data-mood]')).toBeNull();
  });
});

/**
 * **LA TUILE PEINT LA COTE D'iOS** (#6133) — l'avatar porte `.storyTray` /
 * `.storyTrayCompact`, l'anneau se pose AUTOUR (`ringSize = size + 6`), la
 * cellule compose l'anneau et son libellé. La loi est dans `rail-tile.tsx` ;
 * ces témoins mesurent qu'elle est PEINTE, pas seulement déclarée.
 */
describe('StoryTile — la cote d’iOS, peinte (#6133)', () => {
  test('grand plateau : avatar 88, anneau 94 posé autour, cellule 96', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    const li = el.querySelector('[data-rail-tile]') as HTMLElement;
    const anneau = el.querySelector('[data-anneau]') as HTMLElement;
    const avatar = anneau.querySelector('.avatar-root') as HTMLElement;
    expect(li.style.width).toBe('96px');
    expect(anneau.style.width).toBe('94px');
    expect(anneau.style.height).toBe('94px');
    expect(avatar.style.width).toBe('88px');
  });

  test('bande épinglée : avatar 36, anneau et cellule 42, cible de 44 sans élargir la case', () => {
    const el = mount({ variant: 'pinned', groups: [group('u-amina', 'Amina Diallo')] });
    const li = el.querySelector('[data-rail-tile]') as HTMLElement;
    const anneau = el.querySelector('[data-anneau]') as HTMLElement;
    const avatar = anneau.querySelector('.avatar-root') as HTMLElement;
    const lien = el.querySelector('a[data-story-author]') as HTMLElement;
    expect(li.style.width).toBe('42px');
    expect(anneau.style.width).toBe('42px');
    expect(avatar.style.width).toBe('36px');
    expect(lien.style.minHeight).toBe('44px');
    expect(lien.style.minWidth).toBe('44px');
    expect(lien.style.marginLeft).toBe('-1px');
  });

  test('le trait de l’anneau suit `ringWidth` : doublé et à la marque pour une story non vue', () => {
    const nonVue = mount({ variant: 'grande', groups: [{ ...group('u-amina', 'Amina Diallo'), hasUnseen: true }] });
    const trait = (nonVue.querySelector('[data-anneau]') as HTMLElement).style.boxShadow;
    expect(trait).toContain('1.4px');
    expect(trait).toContain('brand');
    act(() => {
      root!.unmount();
    });
    root = undefined;

    const vue = mount({ variant: 'grande', groups: [{ ...group('u-amina', 'Amina Diallo'), hasUnseen: false }] });
    const traitVu = (vue.querySelector('[data-anneau]') as HTMLElement).style.boxShadow;
    expect(traitVu).toContain('1px');
    expect(traitVu).not.toContain('brand');
  });
});

describe('StoryRail — le nom accessible d’une tuile parle la langue d’interface', () => {
  const tileLabel = (el: HTMLElement, authorId: string): string | null =>
    el.querySelector(`a[data-story-author="${authorId}"]`)?.getAttribute('aria-label') ?? null;

  test('en arabe, la tuile non vue d’un auteur se dit en arabe, jamais « non vue »', async () => {
    await loadInterfaceCatalog('ar');
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina')], language: 'ar' });
    const label = tileLabel(el, 'u-amina') ?? '';
    expect(label).toContain('Amina');
    expect(label).not.toContain('non vue');
    expect(label).toBe('Amina، لم تُشاهَد');
  });

  test('plusieurs stories non vues : le nom, le nombre et l’état, en français', async () => {
    await loadInterfaceCatalog('fr');
    const two: StoryTrayGroup = { ...group('u-ines', 'Inès'), stories: [...group('u-ines', 'Inès').stories, { id: 'st-2', isViewedByMe: false } as StoryTrayGroup['stories'][number]] };
    const el = mount({ variant: 'grande', groups: [two], language: 'fr' });
    expect(tileLabel(el, 'u-ines')).toBe('Inès, 2 stories, non vues');
  });

  test('une story déjà vue ne garde que le nom', async () => {
    await loadInterfaceCatalog('en');
    const el = mount({ variant: 'grande', groups: [{ ...group('u-sam', 'Sam'), hasUnseen: false }], language: 'en' });
    expect(tileLabel(el, 'u-sam')).toBe('Sam');
  });
});

describe('StoryRail — la tuile d’un auteur répond à l’appui', () => {
  test('dans les deux géographies, le lien de la tuile s’enfonce', () => {
    for (const variant of ['grande', 'pinned'] as const) {
      const el = mount({ variant, groups: [group('u-amina', 'Amina')] });
      expect(el.querySelector('a[data-story-author="u-amina"]')?.className.split(' ')).toContain('btn-press');
      act(() => {
        root!.unmount();
      });
      root = undefined;
    }
  });
});

/**
 * LES CONTOURS DES TUILES DU RAIL (#22223) — un film de portée 1,4 à 88 px
 * demande `88 × (1,4 − 1) / 2 = 17,6 px` de chaque côté : le grand rail
 * réserve ce débordement une fois, en bloc, et la tuile d’autrui ne se
 * réduit jamais pour l’obtenir. La bande épinglée, sans cette place, rend
 * l’anneau nu (`bare`) — jamais un film rogné ni réduit.
 */
describe('StoryRail — les contours entiers, rail compris (#22223)', () => {
  const ringRef = (pack: string, item: string): ServedProfileDecorItem => ({ pack, item, origin: 'builtin', contract: null });
  const MASQUE: ServedProfileDecorItem = ringRef('cadres-illustres', 'masque-felin');
  const FILET: ServedProfileDecorItem = ringRef('contours-essentiels', 'filet');
  const groupWithRing = (authorId: string, displayName: string, ring: ServedProfileDecorItem): StoryTrayGroup => ({
    ...group(authorId, displayName),
    author: { id: authorId, displayName, profileDecor: { avatarRing: ring } } as unknown as StoryTrayGroup['author'],
  });

  test('grand rail : `paddingBlock` = le débordement du contour visible, films entiers, tuile non réduite', () => {
    const el = mount({ variant: 'grande', groups: [groupWithRing('u-amina', 'Amina Diallo', MASQUE)] });
    const ul = el.querySelector('ul[data-rail="grande"]') as HTMLElement;
    expect(ul.style.paddingBlock).toBe('17.6px');
    const li = el.querySelector('[data-rail-tile]') as HTMLElement;
    const anneau = el.querySelector('[data-anneau]') as HTMLElement;
    const avatar = anneau.querySelector('.avatar-root') as HTMLElement;
    expect(li.style.width).toBe('96px');
    expect(anneau.style.width).toBe('94px');
    expect(avatar.style.width).toBe('88px');
    expect(el.innerHTML).toContain('data-avatar-ring="masque-felin"');
    expect(el.innerHTML).toContain('data-ring-decor="back"');
    expect(el.innerHTML).toContain('data-ring-decor="front"');
    expect(el.innerHTML.match(/inset:-17\.6px/g)).toHaveLength(2);
    expect(el.innerHTML).not.toContain('transform:scale');
  });

  test('grand rail : la réserve de bloc est le MAXIMUM des débordements visibles, jamais leur somme', () => {
    for (const groups of [
      [groupWithRing('u-amina', 'Amina', MASQUE), groupWithRing('u-bilal', 'Bilal', FILET)],
      [groupWithRing('u-bilal', 'Bilal', FILET), groupWithRing('u-amina', 'Amina', MASQUE)],
    ]) {
      const el = mount({ variant: 'grande', groups });
      expect((el.querySelector('ul[data-rail="grande"]') as HTMLElement).style.paddingBlock).toBe('17.6px');
    }
  });

  test('grand rail sans contour : `paddingBlock` inchangé à 8 px, cotes 88/94/96', () => {
    const el = mount({ variant: 'grande', groups: [group('u-amina', 'Amina Diallo')] });
    expect((el.querySelector('ul[data-rail="grande"]') as HTMLElement).style.paddingBlock).toBe('8px');
    expect((el.querySelector('[data-rail-tile]') as HTMLElement).style.width).toBe('96px');
    expect((el.querySelector('[data-anneau]') as HTMLElement).style.width).toBe('94px');
    expect(((el.querySelector('[data-anneau]') as HTMLElement).querySelector('.avatar-root') as HTMLElement).style.width).toBe('88px');
  });

  test('bande épinglée à 36 : `bare` — anneau seul, ni film ni réduction', () => {
    const el = mount({ variant: 'pinned', groups: [groupWithRing('u-amina', 'Amina Diallo', MASQUE)] });
    expect(el.innerHTML).toContain('data-avatar-ring="masque-felin"');
    expect(el.innerHTML).not.toContain('data-ring-decor');
    expect(el.innerHTML).not.toContain('transform:scale');
    expect((el.querySelector('[data-rail-tile]') as HTMLElement).style.width).toBe('42px');
    expect((el.querySelector('[data-anneau]') as HTMLElement).style.width).toBe('42px');
    expect(((el.querySelector('[data-anneau]') as HTMLElement).querySelector('.avatar-root') as HTMLElement).style.width).toBe('36px');
  });
});
