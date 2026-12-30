import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { viewerLeaves } from '@/test-support/viewer-leave';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { type RendrePrototype } from '@/test-support/prototype-patch';
import { stubMediaElementEvents } from '@/test-support/media-prototype-events';
import { scriptedGateway } from '@/test-support/scripted-transport';
import { messagesOf } from '@/lib/api/fixtures';
import { POST_SCENE_CLIP_A, POST_SCENE_TEXT, POST_SCENES_MIXED } from '@/lib/api/fixtures-feed';
import { MEDIA_CONVERSATION_ID } from '@/lib/api/fixtures-media';
import {
  MEDIA_GRID_OVERFLOW_WITNESS_ID,
  MEDIA_GRID_QUAD_WITNESS_ID,
  MEDIA_GRID_TRIPLE_WITNESS_ID,
} from '@/lib/api/fixtures-media-grid';
import type { Attachment } from '@/lib/api/types';
import { resolveFeedCardModel } from '@/lib/feed/card-model';
import { composeSceneGalleryLot } from '@/lib/feed/gallery-lot';

import type { MediaCarrier } from '@/lib/view/media';

import { modalLayersOpen } from '@/lib/view/modal-layers';

import MediaViewer, { preloadViewerScenePage } from './media-viewer';
import { ViewerBackdropPage } from './viewer-image-page';

/**
 * P0 — LA VISIONNEUSE PLEIN ÉCRAN (#6169, #6221) : le POC livrait
 * l'implémentation (commit 018573b22e) sans les témoins de COMPORTEMENT que
 * la spécification exige — ouverture au bon index, pellicule qui marque
 * l'index courant, fermeture Échap/retour matériel, piège à focus, et la
 * pièce MASQUÉE qui reste masquée même une fois DANS la visionneuse (une
 * question distincte de celle tranchée pour `MediaGrid` : ici `items` est le
 * tableau `visual` ENTIER, la pièce masquée occupant sa position — D-41 —
 * et restant atteignable par une flèche/la pellicule depuis une page voisine).
 */

const attachmentsOf = (messageId: string): readonly Attachment[] => {
  const message = messagesOf(MEDIA_CONVERSATION_ID).find((m) => m.id === messageId);
  if (!message) throw new Error(`témoin introuvable : ${messageId}`);
  return message.attachments ?? [];
};

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let rendreMedia: RendrePrototype = () => undefined;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  // La page scène est chargée À LA DEMANDE (`viewer-scene-page-lazy.ts`,
  // #21663) et la galerie la PRÉCHARGE avant d'ouvrir la visionneuse
  // (`scene-fullscreen-gallery.tsx`) : le témoin ouvre comme la galerie, sinon
  // son PREMIER rendu suspend et la page n'est pas encore peinte (#25635).
  await preloadViewerScenePage();
  // La page VIDÉO ACTIVE déclenche un `toggle()` (donc `element.play()`) DÈS
  // le montage (`ViewerVideoPage`, effet `isActive`) — jamais après un clic,
  // à la différence de `VideoTile`. Impossible de stubber l'ÉLÉMENT après
  // coup (l'effet tourne dans le MÊME `act()` que le premier rendu) : on
  // stubbe le PROTOTYPE, une fois, pour tout ce fichier.
  rendreMedia = stubMediaElementEvents();
});

afterAll(async () => {
  rendreMedia();
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  document.body.removeAttribute('id');
});

/** La page COURANTE (`distance === 0`, `translateX(0%)`) — DISTINCTE des pages voisines préchargées, qui portent aussi `data-full-pixels="true"`. */
function currentPage(body: HTMLElement): HTMLElement {
  return pageAtDistance(body, 0);
}

/** La page à `distance` de la courante (`translateX(distance * 100%)`, LTR) — une voisine préchargée, pas la courante. */
function pageAtDistance(body: HTMLElement, distance: number): HTMLElement {
  const pages = Array.from(body.querySelectorAll<HTMLElement>('[data-viewer-page]'));
  const found = pages.find((p) => p.style.transform === `translateX(${distance * 100}%)`);
  if (found === undefined) throw new Error(`page à distance ${distance} introuvable`);
  return found;
}

function mount(params: {
  readonly items: readonly Attachment[];
  readonly startIndex: number;
  readonly onClose: () => void;
  readonly carrier?: MediaCarrier;
  readonly isMine?: boolean;
  readonly deps?: ReturnType<typeof scriptedGateway>['deps'];
}): HTMLElement {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(
      <MediaViewer
        items={params.items}
        startIndex={params.startIndex}
        onClose={params.onClose}
        languages={['fr']}
        fallbackLanguage="fr"
        {...(params.carrier !== undefined ? { carrier: params.carrier } : {})}
        {...(params.isMine !== undefined ? { isMine: params.isMine } : {})}
        {...(params.deps !== undefined ? { deps: params.deps } : {})}
      />,
    );
  });
  // `createPortal(..., document.body)` : le dialogue vit HORS `container`.
  return document.body;
}

describe('MediaViewer — seule la page affichée est atteignable (#10744)', () => {
  test('les pages voisines préchargées sont inertes et cachées au lecteur d’écran ; la courante ne l’est pas', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 2, onClose: () => {} });
    const pages = Array.from(body.querySelectorAll<HTMLElement>('[data-viewer-page]'));
    const current = currentPage(body);
    expect(pages.length).toBeGreaterThan(1);
    expect(current.hasAttribute('inert')).toBe(false);
    expect(current.getAttribute('aria-hidden')).toBeNull();
    for (const page of pages.filter((candidate) => candidate !== current)) {
      expect(page.hasAttribute('inert')).toBe(true);
      expect(page.getAttribute('aria-hidden')).toBe('true');
    }
  });
});

describe('MediaViewer — paginer au clavier garde le clavier (#10744)', () => {
  /* La page quittée devient INERTE : le focus qu'elle tenait sortait de la visionneuse, et Échap, Flèches et
     Espace — écoutés sur la visionneuse — ne répondaient plus. Gate « états du fil » : Échap après ArrowRight ne
     fermait pas, une fois sur deux selon le moment où le navigateur déplaçait le focus. */
  test('après ArrowRight, le focus reste DANS la visionneuse et hors des pages inertes', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 1, onClose: () => {} });
    const dialog = body.querySelector<HTMLElement>('[data-media-viewer]')!;
    const leaving = currentPage(body);
    leaving.tabIndex = 0;
    act(() => {
      leaving.focus();
    });
    expect(document.activeElement).toBe(leaving);

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    expect(leaving.hasAttribute('inert')).toBe(true);
    const active = document.activeElement as HTMLElement | null;
    expect(active !== null && dialog.contains(active)).toBe(true);
    expect(active?.closest('[inert]') ?? null).toBeNull();
  });
});

describe('MediaViewer — le portail reprend l’accent de la conversation (#10743)', () => {
  test('`--accent` de l’écran de conversation est reposée sur la couche, sinon la partie jouée de la forme d’onde est transparente', () => {
    const thread = document.createElement('div');
    thread.className = 'thread-root';
    thread.style.setProperty('--accent', '#E4572E');
    document.body.appendChild(thread);
    try {
      const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });
      const dialog = body.querySelector<HTMLElement>('[data-media-viewer]')!;
      expect(dialog.style.getPropertyValue('--accent')).toBe('#E4572E');
    } finally {
      thread.remove();
    }
  });

  test('hors conversation, la couche ne pose aucune `--accent` (le repli CSS prend la marque)', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });
    expect(body.querySelector<HTMLElement>('[data-media-viewer]')!.style.getPropertyValue('--accent')).toBe('');
  });
});

describe('MediaViewer — ouverture au bon index, la pellicule le marque (critère 1)', () => {
  test('startIndex=2 (media-13, 4 images) ⇒ data-viewer-index="2", filmstrip aria-current sur la 3ᵉ vignette', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 2, onClose: () => {} });

    const dialog = body.querySelector('[data-media-viewer]')!;
    expect(dialog.getAttribute('data-viewer-index')).toBe('2');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(filmstripItems.length).toBe(4);
    expect(filmstripItems[2]!.getAttribute('aria-current')).toBe('true');
    expect(filmstripItems[0]!.getAttribute('aria-current') === null).toBe(true);
  });

  test('clic sur la pellicule à l’index 0 déplace la page ET l’aria-current', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 2, onClose: () => {} });
    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));

    act(() => {
      filmstripItems[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('0');
    const after = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(after[0]!.getAttribute('aria-current')).toBe('true');
  });

  test('une seule pièce ⇒ AUCUNE pellicule (`+Geometry.swift:88-102`)', () => {
    const items = [attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID)[0]!];
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    expect(body.querySelector('[data-filmstrip]') === null).toBe(true);
  });

  /**
   * #6345 — défiler la pellicule À LA MAIN choisissait sa propre tête de
   * lecture (l'effet `scrollLeft = filmstripScrollOffset`) mais n'avait AUCUN
   * effet retour sur le média affiché : `onScroll` n'existait pas. Miroir
   * `ConversationMediaFilmstrip` iOS 17+ (`modernStrip`,
   * `scrollPosition(id:anchor:)`).
   */
  test('défiler la pellicule à la main (scrollLeft=179) amène l’index 3 sous la tête de lecture, et la scène le montre', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const track = body.querySelector('[data-filmstrip]') as HTMLElement;

    act(() => {
      track.scrollLeft = 179; // filmstripIndexAtPlayhead(179, 4) === 3 (media-stage.test.ts)
      track.dispatchEvent(new Event('scroll', { bubbles: false }));
    });

    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('3');
    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(filmstripItems[3]!.getAttribute('aria-current')).toBe('true');
  });

  test('un défilement qui reste sous le média COURANT ne bouge rien (pas de sélection à vide)', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 2, onClose: () => {} });
    const track = body.querySelector('[data-filmstrip]') as HTMLElement;

    act(() => {
      track.scrollLeft = 118; // filmstripIndexAtPlayhead(118, 4) === 2, identique à startIndex
      track.dispatchEvent(new Event('scroll', { bubbles: false }));
    });

    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('2');
  });

  /**
   * #6345 — `FILMSTRIP_RESERVED_HEIGHT` (80, border-box) était calculée et
   * testée dans `media-stage.ts` mais n'avait aucun consommateur : le plateau
   * ne réservait que 70px (padding asymétrique). Miroir
   * `.frame(height: FilmstripMetrics.reservedHeight)` côté iOS.
   */
  test('la bande réserve 80px en border-box (FILMSTRIP_RESERVED_HEIGHT, miroir iOS)', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const track = body.querySelector('[data-filmstrip]') as HTMLElement;

    expect(track.style.height).toBe('80px');
    expect(track.classList.contains('box-border')).toBe(true);
  });
});

describe('MediaViewer — fermeture (critère « Escape/retour ferme »)', () => {
  test('Escape ⇒ onClose(), une fois le fondu de sortie joué', async () => {
    let closed = 0;
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => (closed += 1) });
    const dialog = body.querySelector('[data-media-viewer]')!;

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    await viewerLeaves();
    expect(closed).toBe(1);
  });

  test('popstate (retour matériel) ⇒ onClose() — useBackDismiss', () => {
    let closed = 0;
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    mount({ items, startIndex: 0, onClose: () => (closed += 1) });

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(closed).toBe(1);
  });

  test('ArrowRight/ArrowLeft paginent sans fermer', () => {
    let closed = 0;
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 1, onClose: () => (closed += 1) });
    const dialog = body.querySelector('[data-media-viewer]')!;

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });
    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('2');

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    });
    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('1');
    expect(closed).toBe(0);
  });
});

describe('MediaViewer — elle DÉCLARE qu’elle recouvre (W14, #7372)', () => {
  test('montée ⇒ le registre des couches modales la compte ; démontée ⇒ il l’oublie', () => {
    expect(modalLayersOpen()).toBe(false);
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    mount({ items, startIndex: 0, onClose: () => {} });
    // Le suivi de lecture du fil (`use-read-tracking.ts`) lit ce registre :
    // sans cette déclaration, agrandir une photo marquerait lu le fil qu’elle
    // cache — le défaut que nomme le titre de #7372.
    expect(modalLayersOpen()).toBe(true);

    const mounted = { container, root };
    act(() => {
      mounted.root.unmount();
    });
    mounted.container.remove();
    expect(modalLayersOpen()).toBe(false);

    // Une seconde visionneuse rend à `afterEach` une racine vivante à démonter.
    mount({ items, startIndex: 0, onClose: () => {} });
  });
});

describe('MediaViewer — le piège à focus (`focus-trap.ts`)', () => {
  test('Tab depuis le dernier focalisable revient au premier', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const dialog = body.querySelector('[data-media-viewer]')!;
    const focusables = Array.from(dialog.querySelectorAll<HTMLElement>('button, [href], [tabindex]:not([tabindex="-1"])')).filter(
      (el) => !el.hasAttribute('disabled'),
    );
    expect(focusables.length).toBeGreaterThan(1);
    const last = focusables[focusables.length - 1]!;
    last.focus();
    expect(document.activeElement).toBe(last);

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Tab' }));
    });
    expect(document.activeElement).toBe(focusables[0]);
  });

  test('#root est INERT pendant l’ouverture, relâché à la fermeture', () => {
    let closed = 0;
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    mount({ items, startIndex: 0, onClose: () => (closed += 1) });
    const rootEl = document.getElementById('root')!;
    expect(rootEl.hasAttribute('inert')).toBe(true);

    act(() => {
      root.unmount();
    });
    expect(rootEl.hasAttribute('inert')).toBe(false);
  });
});

/**
 * LA BARRE DE LECTURE DANS LA VISIONNEUSE (#6359) — miroir
 * `transportCorridor` et `cadreCenterPlayPause`
 * (`ConversationMediaGalleryView+Transport.swift`) : la barre vit dans le
 * COULOIR BAS, le play/pause au centre du média. `media-12` = [image, image,
 * vidéo de 7 000 ms].
 */
describe('MediaViewer — la barre de lecture d’une vidéo (#6359)', () => {
  const tripleVideoIndex = (): { readonly items: readonly Attachment[]; readonly videoIndex: number } => {
    const items = attachmentsOf(MEDIA_GRID_TRIPLE_WITNESS_ID);
    return { items, videoIndex: items.findIndex((a) => a.mimeType.startsWith('video/')) };
  };

  const corridor = (body: HTMLElement): HTMLElement => body.querySelector<HTMLElement>('[data-viewer-transport-slot]')!;
  const railControls = (body: HTMLElement): HTMLElement => body.querySelector<HTMLElement>('[data-viewer-video-controls]')!;
  const infoLine = (body: HTMLElement): HTMLElement | null => body.querySelector<HTMLElement>('[data-viewer-meta]');
  const centerToggle = (body: HTMLElement): HTMLButtonElement => currentPage(body).querySelector<HTMLButtonElement>('[data-viewer-center-toggle]')!;

  /**
   * La barre est un chunk À LA DEMANDE (`lazy`) : on attend que son module
   * soit résolu et que `Suspense` ait rendu, exactement comme la page le fait
   * en production — jamais un `setTimeout` au jugé.
   */
  async function mountVideo(): Promise<{ readonly body: HTMLElement; readonly videoIndex: number }> {
    const { items, videoIndex } = tripleVideoIndex();
    const body = mount({ items, startIndex: videoIndex, onClose: () => {} });
    await act(async () => {
      await import('./viewer-video-page');
      await import('./media-transport');
    });
    return { body, videoIndex };
  }

  async function loadActiveVideo(body: HTMLElement, seconds: number): Promise<HTMLVideoElement> {
    const video = currentPage(body).querySelector('video')!;
    await act(async () => {
      Object.defineProperty(video, 'duration', { value: seconds, configurable: true });
      Object.defineProperty(video, 'currentTime', { value: 0, configurable: true, writable: true });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
    return video;
  }

  test('avant ses métadonnées, aucune piste — et la durée de la PIÈCE se lit déjà sur la ligne d’informations', async () => {
    const { body } = await mountVideo();

    expect(corridor(body).querySelector('[role="slider"]')).toBeNull();
    expect(corridor(body).textContent).toBe('');
    expect(infoLine(body)?.textContent).toContain('0:07');
  });

  test('une fois la durée connue, la piste vit dans le couloir bas, jamais sur le média', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 7);

    expect(corridor(body).querySelector('[role="slider"]')).not.toBeNull();
    expect(currentPage(body).querySelector('[role="slider"]')).toBeNull();
  });

  test('les flèches du curseur parcourent la vidéo et ne changent pas de page', async () => {
    const { body, videoIndex } = await mountVideo();
    const video = await loadActiveVideo(body, 60);

    await act(async () => {
      corridor(body).querySelector('[role="slider"]')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' }));
    });
    await act(async () => {
      corridor(body).querySelector('[role="slider"]')!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });

    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe(String(videoIndex));
    expect(video.currentTime).toBe(10);
  });

  test('le play/pause au centre met en pause puis relance, sans basculer le plateau', async () => {
    const { body } = await mountVideo();
    const topCorridor = body.querySelector<HTMLElement>('[data-media-viewer] > div')!;

    const pause = currentPage(body).querySelector<HTMLButtonElement>('button[aria-label="Pause"]');
    expect(pause).not.toBeNull();

    await act(async () => {
      pause!.click();
    });
    const play = currentPage(body).querySelector<HTMLButtonElement>('button[aria-label="Lire la vidéo"]');
    expect(play).not.toBeNull();
    expect(topCorridor.style.opacity).toBe('1');

    await act(async () => {
      play!.click();
    });
    expect(currentPage(body).querySelector('button[aria-label="Pause"]')).not.toBeNull();
  });

  test('toucher le muet ou « ⋯ » agit sur la vidéo sans basculer le plateau en plein cadre', async () => {
    const { body } = await mountVideo();
    const video = await loadActiveVideo(body, 60);
    const topCorridor = body.querySelector<HTMLElement>('[data-media-viewer] > div')!;
    const buttonIn = (label: string): HTMLButtonElement =>
      Array.from(railControls(body).querySelectorAll<HTMLButtonElement>('button')).find((b) => b.getAttribute('aria-label') === label)!;

    // L'opacité se lit APRÈS CHAQUE geste : deux bascules du plateau
    // s'annulent, et une lecture unique en fin de test resterait verte
    // précisément quand chaque clic remonte jusqu'à la scène.
    await act(async () => {
      buttonIn('Couper le son').click();
    });
    expect(video.muted).toBe(true);
    expect(topCorridor.style.opacity).toBe('1');

    await act(async () => {
      buttonIn("Plus d'options").click();
    });
    expect(railControls(body).querySelector('[role="menu"]')).not.toBeNull();
    expect(topCorridor.style.opacity).toBe('1');
  });

  test('Espace sur un bouton du rail l’active, sans remonter au raccourci lecture/pause de la visionneuse', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 60);
    const mute = Array.from(railControls(body).querySelectorAll<HTMLButtonElement>('button')).find((b) => b.getAttribute('aria-label') === 'Couper le son')!;
    expect(currentPage(body).querySelector('button[aria-label="Pause"]')).not.toBeNull();

    await act(async () => {
      mute.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' }));
    });

    expect(currentPage(body).querySelector('button[aria-label="Pause"]')).not.toBeNull();
  });

  /**
   * LE PLEIN ÉCRAN LAISSE TOUTE LA LARGEUR À LA PROGRESSION (#9577) — de haut
   * en bas : scène, barre de progression, ligne d'informations, pellicule. Le
   * muet et « ⋯ » quittent la barre pour la colonne d'actions ; le temps se
   * lit sur la ligne d'informations, où il décompte.
   */
  test('#9577 — sous la scène : la barre de progression, puis la ligne d’informations, puis la pellicule', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 7);
    const bar = body.querySelector<HTMLElement>('[data-viewer-bottom-bar]')!;
    const slot = corridor(body);
    const info = infoLine(body)!;
    const strip = body.querySelector<HTMLElement>('[data-filmstrip-item]')!;

    expect(slot.parentElement).toBe(bar);
    expect(slot.compareDocumentPosition(info) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(info.compareDocumentPosition(strip) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test('#9577 — la barre ne porte que la piste : ni bouton ni temps ne lui prennent de la largeur', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 60);

    expect(corridor(body).querySelector('[role="slider"]')).not.toBeNull();
    expect(corridor(body).querySelector('button')).toBeNull();
    expect(corridor(body).textContent).toBe('');
  });

  test('#9577 — le muet et « ⋯ » vivent dans la colonne d’actions, dans cet ordre', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 60);

    expect(railControls(body).closest('[data-viewer-rail-slot]')).not.toBeNull();
    expect(Array.from(railControls(body).querySelectorAll('button')).map((b) => b.getAttribute('data-viewer-action'))).toEqual(['mute', 'more']);
  });

  test('#9577 — la durée décompte pendant la lecture, et redit la durée totale à l’arrêt', async () => {
    const { body } = await mountVideo();
    const video = await loadActiveVideo(body, 60);
    const duration = (): HTMLElement => infoLine(body)!.querySelector<HTMLElement>('[data-viewer-duration]')!;

    expect(centerToggle(body).getAttribute('aria-label')).toBe('Pause');
    expect(duration().textContent).toContain('1:00');
    expect(duration().getAttribute('data-viewer-duration')).toBe('remaining');

    await act(async () => {
      video.currentTime = 12.4;
      video.dispatchEvent(new Event('timeupdate'));
    });
    expect(duration().textContent).toContain('0:48');
    expect(duration().textContent).toContain('Temps restant');

    await act(async () => {
      centerToggle(body).click();
    });
    expect(duration().textContent).toContain('1:00');
    expect(duration().textContent).toContain('Durée');
    expect(duration().getAttribute('data-viewer-duration')).toBe('total');
  });

  test('#9577 — le décompte n’est pas une région vivante : un lecteur d’écran ne le lit pas chaque seconde', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 60);

    expect(infoLine(body)!.closest('[aria-live]')).toBeNull();
    expect(infoLine(body)!.querySelector('[aria-live]')).toBeNull();
  });

  test('#9577 — la pause s’efface une seconde après le début de la lecture, un toucher la ramène, et elle reste en pause', async () => {
    const { body } = await mountVideo();
    await loadActiveVideo(body, 60);
    const waitMs = async (ms: number): Promise<void> => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
      });
    };

    expect(centerToggle(body).getAttribute('data-effaced')).toBe('false');
    await waitMs(1_100);
    expect(centerToggle(body).getAttribute('data-effaced')).toBe('true');

    // Effacé, il reste nommé et focalisable : ni piège de focus, ni contrôle perdu pour un lecteur d'écran.
    expect(centerToggle(body).getAttribute('aria-label')).toBe('Pause');
    expect(centerToggle(body).hasAttribute('aria-hidden')).toBe(false);
    expect(centerToggle(body).hasAttribute('disabled')).toBe(false);
    expect(centerToggle(body).getAttribute('tabindex')).not.toBe('-1');

    // Un toucher sur la scène le ramène — sans mettre en pause.
    await act(async () => {
      const video = currentPage(body).querySelector('video')!;
      video.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true }));
      video.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, pointerType: 'touch', isPrimary: true }));
    });
    expect(centerToggle(body).getAttribute('data-effaced')).toBe('false');
    expect(centerToggle(body).getAttribute('aria-label')).toBe('Pause');

    // Le toucher a réarmé la seconde.
    await waitMs(1_100);
    expect(centerToggle(body).getAttribute('data-effaced')).toBe('true');

    // Y arriver au clavier le ramène aussi.
    await act(async () => {
      centerToggle(body).focus();
    });
    expect(centerToggle(body).getAttribute('data-effaced')).toBe('false');

    // Un toucher sur le bouton visible met en pause ; en pause, il reste affiché.
    await act(async () => {
      centerToggle(body).click();
    });
    expect(centerToggle(body).getAttribute('aria-label')).toBe('Lire la vidéo');
    await waitMs(1_100);
    expect(centerToggle(body).getAttribute('data-effaced')).toBe('false');
  }, 10_000);

  test('CONTRE-ÉPREUVE : une page IMAGE n’a ni barre, ni play/pause, ni ligne de progression décorative', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });

    expect(body.querySelector('[data-media-transport]')).toBeNull();
    expect(body.querySelector('[data-viewer-video-controls]')).toBeNull();
    expect(body.querySelector('[data-viewer-duration]')).toBeNull();
    expect(body.querySelector('.media-viewer-progress-track')).toBeNull();
    expect(currentPage(body).querySelector('button')).toBeNull();
  });
});

describe('MediaViewer — le double tap latéral, ±10 s comme iOS (#6369)', () => {
  function stageWithRect(body: HTMLElement, width: number): HTMLElement {
    const stage = currentPage(body).firstElementChild as HTMLElement;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width, height: 600, right: width, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
    return stage;
  }

  async function mountActiveVideo(duration: number, position = 60): Promise<{ readonly body: HTMLElement; readonly video: HTMLVideoElement }> {
    const items = attachmentsOf(MEDIA_GRID_TRIPLE_WITNESS_ID);
    const videoIndex = items.findIndex((a) => a.mimeType.startsWith('video/'));
    const body = mount({ items, startIndex: videoIndex, onClose: () => {} });
    // La page vidéo est un chunk À LA DEMANDE (#9577) : on attend son module comme la visionneuse l'attend.
    await act(async () => {
      await import('./viewer-video-page');
    });
    const video = currentPage(body).querySelector('video')!;
    await act(async () => {
      Object.defineProperty(video, 'duration', { value: duration, configurable: true });
      Object.defineProperty(video, 'currentTime', { value: position, configurable: true, writable: true });
      video.dispatchEvent(new Event('loadedmetadata'));
      // `lateralSeek` lit `playback.position` — le hook ne le connaît QUE via
      // `timeupdate` (`use-media-playback.ts`, `emitPosition`) : poser
      // `currentTime` sans l'émettre laisserait la position à zéro.
      video.dispatchEvent(new Event('timeupdate'));
    });
    return { body, video };
  }

  const doubleClickAt = (stage: HTMLElement, clientX: number): void => {
    stage.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX, clientY: 300 }));
  };

  test('un double tap au tiers GAUCHE recule la lecture de 10 s', async () => {
    const { body, video } = await mountActiveVideo(180);
    const stage = stageWithRect(body, 300);

    await act(async () => {
      doubleClickAt(stage, 40);
    });

    expect(video.currentTime).toBe(50);
  });

  test('un double tap au tiers DROIT avance la lecture de 10 s', async () => {
    const { body, video } = await mountActiveVideo(180);
    const stage = stageWithRect(body, 300);

    await act(async () => {
      doubleClickAt(stage, 260);
    });

    expect(video.currentTime).toBe(70);
  });

  test('un double tap au CENTRE ne déplace pas la lecture — aucun double tap n’y est armé, le tap simple garde son effet immédiat', async () => {
    const { body, video } = await mountActiveVideo(180);
    const stage = stageWithRect(body, 300);

    await act(async () => {
      doubleClickAt(stage, 150);
    });

    expect(video.currentTime).toBe(60);
  });

  test('le saut RESTE borné aux extrémités de la piste', async () => {
    const { body, video } = await mountActiveVideo(65, 4);
    const stage = stageWithRect(body, 300);

    await act(async () => {
      doubleClickAt(stage, 40);
    });

    expect(video.currentTime).toBe(0);
  });

  test('CONTRE-ÉPREUVE : un double tap latéral sur une page IMAGE ne bouge rien — sans durée, aucune zone ne se réclame, le zoom garde le geste', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const img = currentPage(body).querySelector('img')!;

    act(() => {
      img.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 20 }));
    });

    expect(img.style.transform).toBe('scale(2.5)');
  });
});

describe('MediaViewer — la vidéo rend un <video> réel avec poster, jamais null', () => {
  test('media-12 : la page active sur l’index vidéo porte un <video poster>', () => {
    const items = attachmentsOf(MEDIA_GRID_TRIPLE_WITNESS_ID); // [image, image, vidéo]
    const videoIndex = items.findIndex((a) => a.mimeType.startsWith('video/'));
    expect(videoIndex).toBeGreaterThanOrEqual(0);
    const body = mount({ items, startIndex: videoIndex, onClose: () => {} });

    const video = body.querySelector('[data-viewer-page] video');
    expect(video !== null).toBe(true);
    expect(video!.getAttribute('poster') !== null).toBe(true);
  });
});

/**
 * LA PIÈCE MASQUÉE, ATTEINTE DEPUIS LA VISIONNEUSE (#6189, cycle 125 —
 * « une protection de contenu se mesure sur tout ce que la charge
 * TRANSPORTE »). `MediaGrid` ne pose aucun bouton sur cette case (témoin
 * `media-grid.test.tsx`), mais `items` porte la pièce à SA position (D-41) :
 * une flèche ou un tap sur la pellicule depuis une page VOISINE l'atteint
 * quand même. Défaut mesuré AVANT ce lot : ni `ViewerImagePage/VideoPage` ni
 * `MediaFilmstrip` ne consultaient `maskedAttachment` — la case active
 * rendait le vrai `<img>` (l'URL en clair), et la vignette de la pellicule
 * aussi.
 */
describe('MediaViewer — la pièce MASQUÉE reste masquée dans la visionneuse (#6189)', () => {
  test('naviguer sur l’index masqué (media-14, index 2) : aucune <img> de la pièce, la marque protégée est posée', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    expect(items[2]!.isBlurred).toBe(true);
    const body = mount({ items, startIndex: 1, onClose: () => {} });
    const dialog = body.querySelector('[data-media-viewer]')!;

    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowRight' }));
    });

    expect(body.querySelector('[data-media-viewer]')!.getAttribute('data-viewer-index')).toBe('2');
    const activePage = currentPage(body);
    expect(activePage.querySelector('img') === null).toBe(true);
    expect(activePage.querySelector('[data-protected-attachment="hidden"]') !== null).toBe(true);
  });

  test('la vignette de la pellicule pour cet index NE PORTE AUCUNE <img> (la vignette est une fuite de contenu, cycle 125)', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(filmstripItems.length).toBe(items.length);
    const maskedThumb = filmstripItems[2]!;
    expect(maskedThumb.querySelector('img') === null).toBe(true);
    expect(maskedThumb.getAttribute('data-protected-attachment')).toBe('hidden');
  });

  test('CONTRE-ÉPREUVE : une pièce CLAIRE voisine (index 1) rend bien son <img> dans la page ET la pellicule', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    const body = mount({ items, startIndex: 1, onClose: () => {} });
    const activePage = currentPage(body);
    expect(activePage.querySelector('img') !== null).toBe(true);
    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(filmstripItems[1]!.querySelector('img') !== null).toBe(true);
  });

  /* #7091 — la voisine masquée n’est pas la courante : depuis l’index 1, la
     pièce masquée (index 2) est à distance +1, dans la fenêtre ±1. Elle doit
     rendre la page PROTÉGÉE, jamais un ThumbHash peint en fond ni un média. */
  test('voisine masquée à distance +1 (media-14, index 2 depuis 1) : marque protégée, aucun ThumbHash ni <img>/<video>', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    expect(items[2]!.isBlurred).toBe(true);
    expect(items[2]!.thumbHash).toBeTruthy();
    const body = mount({ items, startIndex: 1, onClose: () => {} });
    const neighbour = pageAtDistance(body, 1);
    expect(neighbour.getAttribute('data-full-pixels')).toBe('true');
    expect(neighbour.querySelector('[data-protected-attachment="hidden"]') !== null).toBe(true);
    expect(neighbour.querySelector('img, video') === null).toBe(true);
    for (const element of [neighbour, ...Array.from(neighbour.querySelectorAll<HTMLElement>('*'))]) {
      expect(element.style.backgroundImage).not.toContain('data:image/svg+xml');
    }
  });

  test('voisine masquée à distance -1 (media-14, index 2 depuis 3) : même garde, aucun ThumbHash ni <img>/<video>', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    expect(items[2]!.isBlurred).toBe(true);
    expect(items[2]!.thumbHash).toBeTruthy();
    const body = mount({ items, startIndex: 3, onClose: () => {} });
    const neighbour = pageAtDistance(body, -1);
    expect(neighbour.getAttribute('data-full-pixels')).toBe('true');
    expect(neighbour.querySelector('[data-protected-attachment="hidden"]') !== null).toBe(true);
    expect(neighbour.querySelector('img, video') === null).toBe(true);
    for (const element of [neighbour, ...Array.from(neighbour.querySelectorAll<HTMLElement>('*'))]) {
      expect(element.style.backgroundImage).not.toContain('data:image/svg+xml');
    }
  });

  test('CONTRE-ÉPREUVE #7091 : une voisine CLAIRE à distance +1 (index 1 depuis 0) rend bien son <img>', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    const neighbour = pageAtDistance(body, 1);
    expect(neighbour.querySelector('img') !== null).toBe(true);
  });

  test('la fenêtre de rendu reste ±1 (#7091, pas d’élargissement) : depuis l’index 1 sur 6 pièces, seules 3 pages sont montées', () => {
    const items = attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID);
    expect(items.length).toBe(6);
    const body = mount({ items, startIndex: 1, onClose: () => {} });
    const pages = Array.from(body.querySelectorAll<HTMLElement>('[data-viewer-page]'));
    expect(pages.length).toBe(3);
    expect(pages.map((page) => page.style.transform)).toEqual(['translateX(-100%)', 'translateX(0%)', 'translateX(100%)']);
  });
});

/**
 * #7091 — le fond d'attente d'une page (le ThumbHash, le temps que son écran
 * arrive) est le seul usage de `ViewerBackdropPage` : il ne peint jamais
 * l'empreinte d'une pièce masquée.
 */
describe('ViewerBackdropPage — le fond d’attente respecte le masque (#7091)', () => {
  const backdropOf = (index: number): string =>
    renderToStaticMarkup(<ViewerBackdropPage attachment={attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID)[index]!} />);

  test('pièce masquée ⇒ fond neutre, aucune empreinte', () => {
    expect(attachmentsOf(MEDIA_GRID_OVERFLOW_WITNESS_ID)[2]!.thumbHash).toBeTruthy();
    expect(backdropOf(2)).not.toContain('data:image/');
  });

  test('pièce claire ⇒ son empreinte', () => {
    expect(backdropOf(0)).toContain('data:image/');
  });
});

/**
 * U2 (#6169) — LE PIED PORTE L'AUTEUR, LA DATE, LES COTES ET LA LÉGENDE — le
 * SEUL consommateur de `MediaCarrier` (`CarrierFooter`, `media-viewer.tsx`).
 * `carrier` ABSENT ⇒ AUCUN pied (loi 4 : un carrier vide ne doit rien
 * afficher qui ressemble à un auteur inventé).
 */
describe('MediaViewer — le pied porte le carrier, absent sans lui (#6169)', () => {
  const carrier: MediaCarrier = {
    sender: { displayName: 'Kwame Mensah', avatarUrl: null },
    sentAt: '2026-09-13T10:13:00.000Z',
    caption: { text: 'Aufnahme vom Yachthafen', language: 'de', translated: true },
  };

  test('avec carrier : auteur, <time datetime>, 640 × 427, 1 Ko, légende avec lang="de"', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {}, carrier });

    /* L'auteur et l'heure sont dans la BARRE HAUTE (chrome commun, #8879) ; le pied garde les cotes et la légende. */
    const top = body.querySelector('[data-viewer-top-bar]');
    expect(top).not.toBeNull();
    expect(top!.textContent).toContain('Kwame Mensah');
    const time = top!.querySelector('time[datetime]');
    expect(time).not.toBeNull();
    expect(time!.getAttribute('datetime')).toBe('2026-09-13T10:13:00.000Z');
    const footer = body.querySelector('[data-viewer-meta]');
    expect(footer).not.toBeNull();
    expect(footer!.textContent).not.toContain('Kwame Mensah');
    expect(footer!.textContent).toBe('640 × 427·1 Ko');
    /* La ligne d'informations vit SOUS la place de la barre de progression, hors de la rangée de la légende (#9577). */
    expect(footer!.closest('[data-viewer-bottom-row]')).toBeNull();
    const slot = body.querySelector('[data-viewer-transport-slot]')!;
    expect(slot.compareDocumentPosition(footer!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const caption = body.querySelector('[data-viewer-caption-text]');
    expect(caption).not.toBeNull();
    expect(caption!.getAttribute('lang')).toBe('de');
    expect(caption!.textContent).toBe('Aufnahme vom Yachthafen');
  });

  test('SANS carrier : ni pied ni identité (loi 4, jamais un auteur inventé)', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const body = mount({ items, startIndex: 0, onClose: () => {} });
    expect(body.querySelector('[data-viewer-meta]') === null).toBe(true);
    expect(body.querySelector('[data-viewer-caption-text]') === null).toBe(true);
    expect(body.querySelector('[data-viewer-identity]') === null).toBe(true);
  });
});

/**
 * LA NATURE « SCÈNE » (#6902, § B de la spécification `scenes-plein-ecran`) —
 * la MÊME visionneuse, une page de PLUS : `scenes.get(id)` fait peindre
 * `ViewerScenePage` (le moteur `ScenePlayer`) plutôt que le repli
 * image/vidéo, quel que soit le `mimeType` synthétique de la pièce
 * (`composeSceneGalleryLot`, `lib/feed/gallery-lot.ts`).
 */
describe('MediaViewer — la nature « scène » (#6902)', () => {
  async function mountScenes(params: { readonly startIndex: number; readonly onClose?: () => void; readonly protect?: Partial<Attachment> }): Promise<HTMLElement> {
    const model = resolveFeedCardModel(POST_SCENES_MIXED, { preferredLanguages: ['fr', 'en'], now: new Date('2026-09-17T12:00:00.000Z') });
    const lot = composeSceneGalleryLot(model);
    if (lot === undefined) throw new Error('lot attendu');

    container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MediaViewer
          items={params.protect === undefined ? lot.items : lot.items.map((item) => ({ ...item, ...params.protect }))}
          scenes={lot.scenes}
          startIndex={params.startIndex}
          onClose={params.onClose ?? (() => {})}
          languages={['fr']}
          fallbackLanguage="fr"
          carrier={{ sender: { displayName: 'Omar', avatarUrl: null }, sentAt: model.createdAt, caption: null }}
        />,
      );
    });
    return document.body;
  }

  test('la carte `scenes` fait peindre une page SCÈNE — le dialogue porte `data-scene-fullscreen`, l’index courant est celui touché', async () => {
    const body = await mountScenes({ startIndex: 1 });
    const dialog = body.querySelector('[data-media-viewer]')!;
    expect(dialog.hasAttribute('data-scene-fullscreen')).toBe(true);
    expect(dialog.getAttribute('data-viewer-index')).toBe('1');
    expect(currentPage(body).querySelector('[data-scene-viewer-page]')).not.toBeNull();
  });

  for (const [name, protect] of [
    ['floutée', { isBlurred: true }],
    ['à vue unique', { isViewOnce: true }],
  ] as const)
    test(`une page scène ${name} montre son substitut, jamais la scène ni sa légende : la protection passe avant la nature`, async () => {
      const body = await mountScenes({ startIndex: 0, protect });
      const page = currentPage(body);
      expect(page.querySelectorAll('[data-scene-viewer-page]')).toHaveLength(0);
      expect(page.querySelectorAll('[data-protected-attachment]')).toHaveLength(1);
      expect(body.querySelectorAll('[data-viewer-caption-text]')).toHaveLength(0);
    });

  test('une page SCÈNE porte une pièce SYNTHÉTIQUE et n’a ni <img>/<video> réel, ni marque « protégée »', async () => {
    const body = await mountScenes({ startIndex: 0 });
    const page = currentPage(body);
    expect(page.querySelector('[data-protected-attachment]')).toBeNull();
    expect(page.querySelector('[data-scene-viewer-page]')).not.toBeNull();
  });

  test('le pied N’AFFICHE JAMAIS de cotes/poids sur une page scène (miroir iOS : « une scène n’a ni format, ni dimensions, ni poids »)', async () => {
    const body = await mountScenes({ startIndex: 0 });
    expect(body.querySelector('[data-viewer-top-bar]')!.textContent).toContain('Omar');
    expect(body.querySelector('[data-viewer-bottom-bar]')!.textContent).not.toContain('Ko');
    expect(body.querySelector('[data-viewer-meta]')?.textContent ?? '').not.toContain('×');
  });

  test('un post à scène SANS AUCUN média (texte seul) s’ouvre aussi — la scène décide, pas le média', async () => {
    const model = resolveFeedCardModel(POST_SCENE_TEXT, { preferredLanguages: ['fr', 'en'], now: new Date() });
    const lot = composeSceneGalleryLot(model);
    if (lot === undefined) throw new Error('lot attendu');
    expect(lot.items.length).toBe(1);

    container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MediaViewer
          items={lot.items}
          scenes={lot.scenes}
          startIndex={0}
          onClose={() => {}}
          languages={['fr', 'en']}
          fallbackLanguage="fr"
        />,
      );
    });
    const dialog = document.body.querySelector('[data-media-viewer]')!;
    expect(dialog.hasAttribute('data-scene-fullscreen')).toBe(true);
    expect(currentPage(document.body).querySelector('[data-scene-viewer-page]')).not.toBeNull();
  });

  test('Escape ferme la couche scène — même mécanisme que la visionneuse de médias', async () => {
    let closed = 0;
    const body = await mountScenes({ startIndex: 0, onClose: () => (closed += 1) });
    const dialog = body.querySelector('[data-media-viewer]')!;
    act(() => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' }));
    });
    await viewerLeaves();
    expect(closed).toBe(1);
  });
});

/**
 * CE QUE LA REVUE-CORRECTION DE #6902 A AJOUTÉ — la page scène ne s'ANCRE
 * plus au viewport par `position: fixed` (le plateau reçoit un `transform`
 * pendant un glissement, et la boîte rétrécissait de 390 × 693 à 371 × 660 au
 * premier pixel de doigt), elle NOMME sa page pour un lecteur d'écran, elle
 * s'ouvre MUETTE avec un bouton pour ouvrir le son, et un appui long l'entre
 * EN PAUSE.
 */
describe('MediaViewer — la page scène : cadrage, nom, son et pause (revue-correction #6902)', () => {
  async function mount(post: typeof POST_SCENES_MIXED, startIndex = 0): Promise<HTMLElement> {
    const model = resolveFeedCardModel(post, { preferredLanguages: ['fr', 'en'], now: new Date('2026-09-17T12:00:00.000Z') });
    const lot = composeSceneGalleryLot(model);
    if (lot === undefined) throw new Error('lot attendu');
    container = document.createElement('div');
    container.id = 'root';
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <MediaViewer
          items={lot.items}
          scenes={lot.scenes}
          startIndex={startIndex}
          onClose={() => {}}
          languages={['fr']}
          fallbackLanguage="fr"
          carrier={{ sender: { displayName: 'Omar', avatarUrl: null }, sentAt: model.createdAt, caption: null }}
        />,
      );
    });
    return document.body;
  }

  test("aucune page de la couche ne porte `position: fixed` — le plateau est TRANSFORMÉ pendant un glissement, un descendant fixe s'y réancrerait", async () => {
    const body = await mount(POST_SCENES_MIXED, 1);
    const pages = [...body.querySelectorAll<HTMLElement>('[data-viewer-page]')];
    expect(pages.length).toBeGreaterThan(0);
    for (const page of pages) expect(page.style.position).not.toBe('fixed');
  });

  test('la page scène NOMME son contenu : « Scène partagée par … » à défaut de légende', async () => {
    const body = await mount(POST_SCENE_TEXT);
    const page = currentPage(body).querySelector('[data-scene-viewer-page]')!;
    expect(page.getAttribute('role')).toBe('group');
    expect(page.getAttribute('aria-label')).toContain('Omar');
  });

  test('le dialogue dit « Scène », jamais « Média », sur un lot de scènes', async () => {
    const body = await mount(POST_SCENES_MIXED, 1);
    expect(body.querySelector('[data-media-viewer]')!.getAttribute('aria-label')).toBe('Scène 2 sur 3');
  });

  test("une scène SONORE s'ouvre MUETTE et son bouton OUVRE le son — jamais un son qui surprend", async () => {
    const body = await mount(POST_SCENE_CLIP_A);
    const sound = () => currentPage(body).querySelector<HTMLButtonElement>('[data-scene-viewer-sound]');
    expect(sound()!.getAttribute('data-scene-viewer-sound')).toBe('muted');
    expect(sound()!.getAttribute('aria-label')).toBe('Réactiver le son');
    // L'EFFET, pas l'étiquette du bouton : `ScenePlayer` ne pose sa pastille
    // `data-scene-sound="muted"` que sur le muet RÉSOLU (`hostMute`) d'un
    // document SONORE qui joue — c'est donc elle qui prouve que le muet de
    // l'hôte atteint bien le moteur.
    expect(currentPage(body).querySelector('[data-scene-sound="muted"]')).not.toBeNull();
    await act(async () => {
      sound()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(sound()!.getAttribute('data-scene-viewer-sound')).toBe('on');
    expect(sound()!.getAttribute('aria-label')).toBe('Couper le son');
    expect(currentPage(body).querySelector('[data-scene-sound="muted"]')).toBeNull();
  });

  test("une scène SANS son ne pose AUCUN bouton de son (loi 4 : un contrôle sans effet n'existe pas)", async () => {
    const body = await mount(POST_SCENE_TEXT);
    expect(currentPage(body).querySelector('[data-scene-viewer-sound]')).toBeNull();
  });

  test("une scène qui BOUGE porte lecture/pause, dont le libellé SUIT l'état ; une scène FIXE n'en porte pas", async () => {
    const moving = await mount(POST_SCENE_CLIP_A);
    const button = () => currentPage(moving).querySelector<HTMLButtonElement>('[data-scene-viewer-playpause]');
    expect(button()!.getAttribute('data-scene-viewer-playpause')).toBe('playing');
    expect(button()!.getAttribute('aria-label')).toBe('Tout mettre en pause');
    await act(async () => {
      button()!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(button()!.getAttribute('data-scene-viewer-playpause')).toBe('paused');
    expect(button()!.getAttribute('aria-label')).toBe('Tout reprendre');
  });

  test('une scène FIXE ne porte ni lecture/pause ni son', async () => {
    const body = await mount(POST_SCENES_MIXED, 0);
    expect(currentPage(body).querySelector('[data-scene-viewer-playpause]')).toBeNull();
  });

  test("la barre d'ESPACE atteint la lecture d'une scène active, comme elle atteint une vidéo", async () => {
    const body = await mount(POST_SCENE_CLIP_A);
    const dialog = body.querySelector('[data-media-viewer]')!;
    const button = () => currentPage(body).querySelector<HTMLButtonElement>('[data-scene-viewer-playpause]');
    expect(button()!.getAttribute('data-scene-viewer-playpause')).toBe('playing');
    await act(async () => {
      dialog.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: ' ' }));
    });
    expect(button()!.getAttribute('data-scene-viewer-playpause')).toBe('paused');
  });
});

/**
 * EN PLEIN CADRE, UN CHROME INVISIBLE RESTAIT CLIQUABLE (#7040).
 *
 * Les deux couloirs de la visionneuse s'effacent en plein cadre — `opacity:
 * isFull ? 0 : 1` — et portent `zIndex: 10`, donc ils restent AU-DESSUS de la
 * page. Aucun des deux ne coupait ses événements de pointeur : un appui en haut
 * à gauche FERMAIT la visionneuse au lieu de repasser en mode carte, et la
 * pellicule du couloir bas restait, elle aussi, sensible sous un doigt qui ne
 * voit rien.
 *
 * `opacity: 0` cache aux YEUX, jamais au DOIGT. C'est la forme la plus banale
 * d'un contrôle inerte à l'envers : le contrôle n'est pas mort, il est
 * INVISIBLE ET VIVANT — ce qui est pire, puisque l'utilisateur ne peut ni le
 * voir ni prévoir son effet.
 *
 * Le couloir BAS n'était pas dans le signalement : il a été trouvé en posant au
 * correctif la question que le dépôt pose aux siens — « qu'est-ce qui part À
 * CÔTÉ de ce que je viens de garder ? ». Même fichier, même littéral, même
 * défaut, et une pellicule de vignettes cliquables en prime.
 */
describe('les deux couloirs de la visionneuse : invisibles ⇒ intouchables', () => {
  const chromes = (body: HTMLElement): readonly HTMLElement[] =>
    Array.from(body.querySelectorAll<HTMLElement>('[data-media-viewer] [data-viewer-top-bar], [data-media-viewer] [data-viewer-bottom-bar]'));

  const enterFull = (body: HTMLElement): void => {
    act(() => {
      body.querySelector('.media-viewer-track-frame')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
  };

  test('en mode CARTE, les deux couloirs sont visibles et touchables', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });

    expect(chromes(body).length).toBe(2);
    expect(chromes(body).map((c) => c.getAttribute('data-chrome-yields'))).toEqual(['shown', 'shown']);
    expect(chromes(body).some((c) => c.hasAttribute('inert'))).toBe(false);
  });

  test('un tap entre en plein cadre : les DEUX couloirs deviennent invisibles ET intouchables, jamais l’un sans l’autre', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });

    enterFull(body);

    expect(chromes(body).map((c) => c.getAttribute('data-chrome-yields'))).toEqual(['hidden', 'hidden']);
    expect(chromes(body).every((c) => c.hasAttribute('inert'))).toBe(true);
  });

  test('le couloir qui porte « Fermer » est bien celui qui devient intouchable — sinon un tap en haut à gauche fermerait', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });

    enterFull(body);

    const close = body.querySelector<HTMLElement>('[data-media-viewer] [data-viewer-exit="close"]')!;
    const couloir = close.closest<HTMLElement>('[data-viewer-top-bar]')!;
    expect(couloir.hasAttribute('inert')).toBe(true);
  });

  test('le couloir BAS aussi — sa pellicule de vignettes ne se choisit pas à l’aveugle', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });

    enterFull(body);

    const vignette = body.querySelector<HTMLElement>('[data-filmstrip-item]')!;
    expect(vignette.closest<HTMLElement>('[data-viewer-bottom-bar]')!.hasAttribute('inert')).toBe(true);
  });

  test('repasser en mode carte les REND touchables — l’effacement n’est pas une porte à sens unique', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });

    enterFull(body);
    enterFull(body);

    expect(chromes(body).map((c) => c.getAttribute('data-chrome-yields'))).toEqual(['shown', 'shown']);
    expect(chromes(body).some((c) => c.hasAttribute('inert'))).toBe(false);
  });
});

/**
 * #8644 (part web) — ZOOMER, C'EST UNE OPÉRATION : LE CHROME CÈDE. Le double tap
 * agrandit l'image ×2,5, mais les deux couloirs (fermer, enregistrer, légende,
 * pellicule) restaient peints PAR-DESSUS l'image agrandie. Au navigateur, un
 * double tap est aussi deux taps — la bascule plein cadre s'annule — : c'est
 * donc l'état ZOOMÉ lui-même qui fait céder le chrome, invisible ET intouchable
 * (#7040), et dézoomer le rend.
 */
describe('zoomer une image fait céder le chrome de la visionneuse', () => {
  const chromes = (body: HTMLElement): readonly HTMLElement[] =>
    Array.from(body.querySelectorAll<HTMLElement>('[data-media-viewer] [data-viewer-top-bar], [data-media-viewer] [data-viewer-bottom-bar]'));
  const doubleTap = (body: HTMLElement): void => {
    act(() => {
      currentPage(body).querySelector('img')!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: 200 }));
    });
  };

  test('zoomée : les deux couloirs s’effacent, intouchables', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });
    doubleTap(body);
    expect(chromes(body).map((c) => c.getAttribute('data-chrome-yields'))).toEqual(['hidden', 'hidden']);
    expect(chromes(body).every((c) => c.hasAttribute('inert'))).toBe(true);
  });

  test('dézoomée : le chrome revient', () => {
    const body = mount({ items: attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID), startIndex: 0, onClose: () => {} });
    doubleTap(body);
    doubleTap(body);
    expect(chromes(body).map((c) => c.getAttribute('data-chrome-yields'))).toEqual(['shown', 'shown']);
    expect(chromes(body).some((c) => c.hasAttribute('inert'))).toBe(false);
  });
});

/**
 * OUVRIR UNE IMAGE ÉMET (#7363, W6) — la page active rapporte "viewed" à
 * l'ouverture (`useAttachmentOpenReport`, patron `DocumentViewerView.
 * onAppear`), jamais pour sa propre pièce.
 */
describe('MediaViewer — ouvrir une image REÇUE rapporte, jamais la sienne (#7363, W6)', () => {
  test('la page ACTIVE (isMine=false, défaut) rapporte "viewed" pour SON attachment', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const opened = items[0]!;
    const { calls, deps } = scriptedGateway({ [`POST /api/v1/attachments/${opened.id}/status`]: { ok: true, data: {} } });

    mount({ items, startIndex: 0, onClose: () => {}, deps });

    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.path).toBe(`/api/v1/attachments/${opened.id}/status`);
    expect(calls()[0]?.body).toEqual({ action: 'viewed', playPositionMs: 0, durationMs: 0, complete: true });
  });

  test('SA PROPRE image (isMine=true) ⇒ aucun rapport', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const opened = items[0]!;
    const { calls, deps } = scriptedGateway({ [`POST /api/v1/attachments/${opened.id}/status`]: { ok: true, data: {} } });

    mount({ items, startIndex: 0, onClose: () => {}, isMine: true, deps });

    expect(calls()).toHaveLength(0);
  });

  /**
   * CHANGER DE PAGE EST UN GESTE, PAS UN `startIndex` (revue #7363) — la
   * première rédaction de ce témoin montait DÉJÀ sur la seconde page et
   * n'observait donc que le rapport d'ENTRÉE : il serait resté vert avec un
   * effet réduit au montage. Il NAVIGUE désormais, par la pellicule, et
   * mesure le SECOND rapport.
   */
  test('changer de page (pellicule) rapporte pour la NOUVELLE page active', () => {
    const items = attachmentsOf(MEDIA_GRID_QUAD_WITNESS_ID);
    const first = items[0]!;
    const second = items[1]!;
    const { calls, deps } = scriptedGateway({
      [`POST /api/v1/attachments/${first.id}/status`]: { ok: true, data: {} },
      [`POST /api/v1/attachments/${second.id}/status`]: { ok: true, data: {} },
    });

    const body = mount({ items, startIndex: 0, onClose: () => {}, deps });
    expect(calls()).toHaveLength(1);
    expect(calls()[0]?.path).toBe(`/api/v1/attachments/${first.id}/status`);

    const filmstripItems = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    act(() => {
      filmstripItems[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(calls()).toHaveLength(2);
    expect(calls()[1]?.path).toBe(`/api/v1/attachments/${second.id}/status`);
    expect(calls()[1]?.body).toEqual({ action: 'viewed', playPositionMs: 0, durationMs: 0, complete: true });
    const after = Array.from(body.querySelectorAll('[data-filmstrip-item]'));
    expect(after[1]!.getAttribute('aria-current')).toBe('true');
  });
});
