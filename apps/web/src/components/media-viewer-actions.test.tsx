import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { EMOJI_USAGE_KEY, readEmojiUsage } from '@/lib/emoji-usage';
import type { Attachment } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadMessagePiecesCatalog } from '@/lib/i18n-message-pieces-catalog';
import { kernelOffer } from '@/lib/kernel/kernel-offer';
import { closeSendSheet, sendSheetStore, type SendSheetRequest } from '@/lib/send/send-sheet-store';
import { NO_MEDIA_OFFERS, type MediaPageOffers, type MediaViewerPage } from '@/lib/view/viewer-page-offers';

import { setAttachmentReactionEmitter } from '@/lib/api/attachment-reaction-emit';

import { THREAD_MENU_GLYPHS } from './glyphs-thread-menu';
import MediaViewer from './media-viewer';

/**
 * **#6303 — LA VISIONNEUSE DU FIL : UNE PELLICULE QUI GRANDIT SANS PERDRE SA
 * PAGE, ET DES ACTIONS QUI N'EXISTENT QUE SI LA PAGE LES OFFRE.**
 */
const photo = (id: string): Attachment =>
  ({
    id,
    messageId: `m-${id}`,
    fileName: `${id}.jpg`,
    originalName: `${id}.jpg`,
    mimeType: 'image/jpeg',
    fileSize: 4096,
    fileUrl: `/uploads/${id}.jpg`,
    width: 800,
    height: 600,
    uploadedBy: 'u',
    isAnonymous: false,
    isViewOnce: false,
    isBlurred: false,
    createdAt: '2026-09-20T10:00:00.000Z',
  }) as unknown as Attachment;

const photos = (ids: readonly string[]): readonly Attachment[] => ids.map(photo);

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement;
let root: Root;

/* L'émetteur est un port global : un autre fichier du même processus (api/realtime) peut l'avoir armé — « sans connexion » se pose, il ne se suppose pas. */
beforeEach(() => {
  setAttachmentReactionEmitter(null);
});

afterEach(() => {
  act(() => {
    closeSendSheet();
    root.unmount();
  });
  container.remove();
  localStorage.clear();
});

type Props = Parameters<typeof MediaViewer>[0];

function mount(props: Omit<Props, 'onClose' | 'languages' | 'fallbackLanguage'>): (next: Partial<Props>) => void {
  container = document.createElement('div');
  container.id = 'root';
  document.body.appendChild(container);
  root = createRoot(container);
  const base: Props = { ...props, onClose: () => {}, languages: ['fr'], fallbackLanguage: 'fr' };
  const render = (next: Props): void => {
    act(() => {
      root.render(<MediaViewer {...next} />);
    });
  };
  render(base);
  return (next) => render({ ...base, ...next });
}

const dialog = (): HTMLElement => document.body.querySelector<HTMLElement>('[data-media-viewer]')!;

const press = (key: string): void => {
  act(() => {
    dialog().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  });
};

/** Le chunk des actions est chargé à la demande : on laisse `lazy()` se résoudre. */
async function settle(): Promise<void> {
  await act(async () => {
    await import('./viewer-media-actions');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const pageOf = (attachment: Attachment, offers: MediaPageOffers, onReply?: () => void, share?: SendSheetRequest): MediaViewerPage => ({
  attachment,
  messageId: '65f0a1b2c3d4e5f6a7b8c9d0',
  conversationId: 'c-a',
  offers,
  ...(onReply === undefined ? {} : { onReply }),
  ...(share === undefined ? {} : { share }),
});

describe('MediaViewer — la page se suit par son identité', () => {
  test('des pages plus anciennes arrivent par le DÉBUT : la pièce regardée reste à l’écran', () => {
    const rerender = mount({ items: photos(['c', 'd']), startIndex: 1 });
    expect(dialog().getAttribute('data-viewer-attachment')).toBe('d');

    rerender({ items: photos(['a', 'b', 'c', 'd']) });
    expect(dialog().getAttribute('data-viewer-attachment')).toBe('d');
    expect(dialog().getAttribute('data-viewer-index')).toBe('3');
    expect(dialog().querySelector('[data-filmstrip-item][aria-current="true"]')?.getAttribute('data-attachment')).toBe('d');
  });

  test('approcher du DÉBUT demande les pages plus anciennes', () => {
    const asked: number[] = [];
    mount({ items: photos(['a', 'b', 'c', 'd', 'e', 'f', 'g']), startIndex: 6, onNearStart: () => asked.push(1) });
    expect(asked).toHaveLength(0);
    press('ArrowLeft');
    press('ArrowLeft');
    press('ArrowLeft');
    expect(asked).toHaveLength(0);
    press('ArrowLeft');
    expect(asked.length).toBeGreaterThan(0);
  });
});

describe('MediaViewer — les actions de la page (#6303)', () => {
  const ALL: MediaPageOffers = { save: true, react: true, reply: true, compose: true, share: false };

  const railOf = (): readonly (string | null)[] => Array.from(dialog().querySelectorAll('[data-viewer-rail] [data-viewer-action]')).map((el) => el.getAttribute('data-viewer-action'));

  const topMenu = (): HTMLButtonElement | null => dialog().querySelector<HTMLButtonElement>('[data-viewer-top-bar] [data-viewer-menu-button]');

  test('une page qui offre tout (#12424, #21530) : Réagir · Répondre · Enregistrer · Post it dans le rail, l’ordre d’iOS (#25205), aucun menu « … » en double, aucune capsule en bas', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
    await settle();
    expect(railOf()).toEqual(['react', 'reply', 'save', 'compose']);
    expect(dialog().querySelector('[data-viewer-action="reply"]')?.getAttribute('aria-label')).toBe('Répondre');
    expect(dialog().querySelector('[data-viewer-action="save"]')?.getAttribute('aria-label')).toBe('Enregistrer');
    expect(dialog().querySelector('[data-viewer-action="compose"]')?.getAttribute('aria-label')).toBe('Post it');
    expect(dialog().querySelector('[data-viewer-bottom-bar] [data-viewer-reply]')).toBeNull();
    expect(topMenu()).toBeNull();
  });

  test('« Ajouter au Kernel » (#22603) : sous « Enregistrer », et jamais sur une pièce qui ne s’enregistre pas', async () => {
    const { isOffered } = kernelOffer;
    kernelOffer.isOffered = () => true;
    await loadMessagePiecesCatalog('fr');
    try {
      const items = photos(['a']);
      const rerender = mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
      await settle();
      expect(railOf()).toEqual(['react', 'reply', 'save', 'keep', 'compose']);
      expect(dialog().querySelector('[data-viewer-action="keep"]')?.getAttribute('aria-label')).toBe('Ajouter au Kernel');
      rerender({ actionsAt: () => pageOf(items[0]!, { ...ALL, save: false }, () => {}) });
      expect(railOf()).not.toContain('keep');
      // Un média hors d'un message (un commentaire, une publication) ne propose rien au Kernel (#26059).
      rerender({ actionsAt: () => ({ ...pageOf(items[0]!, ALL, () => {}), messageId: '' }) });
      expect(railOf()).not.toContain('keep');
    } finally {
      kernelOffer.isOffered = isOffered;
    }
  });

  test('« Transférer » d’une pièce de message n’est dit qu’une fois, dans le rail, et ouvre la feuille d’envoi de l’hôte (#12424, #21530)', async () => {
    const items = photos(['a']);
    const forward: SendSheetRequest = {
      intent: 'forward',
      payload: { kind: 'attachment', conversationId: 'c-a', messageId: 'm-a', attachmentId: 'a', mime: 'image/jpeg', previewUrl: '/uploads/a.jpg', exit: { id: 'm-a', pieces: [{ id: 'a', mimeType: 'image/jpeg' }] } },
    };
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...ALL, share: true }, () => {}, forward) });
    await settle();
    expect(railOf()).toEqual(['react', 'reply', 'share', 'save', 'compose']);
    expect(topMenu()).toBeNull();
    const item = dialog().querySelector<HTMLElement>('[data-viewer-action="share"]')!;
    expect(item.getAttribute('aria-label')).toBe('Transférer');
    act(() => {
      item.click();
    });
    /* La vue d'envoi porte aussi « Enregistrer » (#21307) et « Partager » (#25346) quand la page l'offre : elle les tire de la pièce. */
    const sent = sendSheetStore.getState().request;
    expect(sent).toMatchObject(forward);
    expect(sent?.source).toEqual({ piece: items[0]! });
    expect(sent?.keep).toBe(undefined);
  });

  test('la feuille « Envoyer » ouverte d’ici offre « Ajouter au Kernel » comme le rail (#26192)', async () => {
    const { isOffered } = kernelOffer;
    kernelOffer.isOffered = () => true;
    await loadMessagePiecesCatalog('fr');
    try {
      const items = photos(['a']);
      const forward: SendSheetRequest = {
        intent: 'forward',
        payload: { kind: 'attachment', conversationId: 'c-a', messageId: 'm-a', attachmentId: 'a', mime: 'image/jpeg', previewUrl: '/uploads/a.jpg', exit: { id: 'm-a', pieces: [{ id: 'a', mimeType: 'image/jpeg' }] } },
      };
      mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...ALL, share: true }, () => {}, forward) });
      await settle();
      act(() => dialog().querySelector<HTMLElement>('[data-viewer-action="share"]')!.click());
      expect(sendSheetStore.getState().request?.keep?.label).toBe('Ajouter au Kernel');
    } finally {
      kernelOffer.isOffered = isOffered;
    }
  });

  test('« Imager » d’un média nu (#13881) : la baguette du rail, après Envoyer, lance la composition de l’hôte', async () => {
    const items = photos(['a']);
    const share: SendSheetRequest = { intent: 'share', payload: { kind: 'media', url: '/uploads/a.jpg', mime: 'image/jpeg', name: 'a.jpg', preview: { kind: 'image', thumbUrl: '/uploads/a.jpg' } } };
    const imaged: string[] = [];
    mount({ items, startIndex: 0, actionsAt: () => ({ ...pageOf(items[0]!, { ...NO_MEDIA_OFFERS, share: true }, undefined, share), imager: () => imaged.push('a') }) });
    await settle();
    expect(railOf()).toEqual(['share', 'imager']);
    expect(topMenu()).toBeNull();
    act(() => {
      dialog().querySelector<HTMLElement>('[data-viewer-action="imager"]')!.click();
    });
    expect(imaged).toEqual(['a']);
  });

  describe('sur un plateau court (téléphone en paysage, #21530)', () => {
    let restore: () => void = () => {};
    const shorten = (): void => {
      const original = window.matchMedia;
      restore = () => {
        window.matchMedia = original;
      };
      window.matchMedia = ((query: string) => ({ matches: query.includes('max-height'), media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
    };
    afterEach(() => {
      restore();
      restore = () => {};
    });

    test('le rail ne garde que Réagir, Répondre et Transférer ; Imager, Enregistrer et Post it passent derrière « … », chacun dit une fois', async () => {
      shorten();
      const items = photos(['a']);
      const forward: SendSheetRequest = {
        intent: 'forward',
        payload: { kind: 'attachment', conversationId: 'c-a', messageId: 'm-a', attachmentId: 'a', mime: 'image/jpeg', previewUrl: '/uploads/a.jpg', exit: { id: 'm-a', pieces: [{ id: 'a', mimeType: 'image/jpeg' }] } },
      };
      const imaged: string[] = [];
      mount({ items, startIndex: 0, actionsAt: () => ({ ...pageOf(items[0]!, { ...ALL, share: true }, () => {}, forward), imager: () => imaged.push('a') }) });
      await settle();
      expect(railOf()).toEqual(['react', 'reply', 'share']);
      expect(dialog().querySelector('[data-viewer-stage-rail]')!.hasAttribute('data-viewer-short')).toBe(true);
      act(() => {
        topMenu()!.click();
      });
      const keys = Array.from(dialog().querySelectorAll('[data-viewer-top-bar] [role="menuitem"]')).map((el) => el.getAttribute('data-viewer-menu-item'));
      expect(keys).toEqual(['imager', 'save', 'compose']);
      expect(traceIn('[data-viewer-menu-item="imager"]')).toBe(traceOf(THREAD_MENU_GLYPHS.imageSquare.body));
      act(() => {
        dialog().querySelector<HTMLElement>('[data-viewer-menu-item="imager"]')!.click();
      });
      expect(imaged).toEqual(['a']);
    });

    const clip = (id: string): Attachment => ({ ...photo(id), fileName: `${id}.mp4`, mimeType: 'video/mp4', fileUrl: `/uploads/${id}.mp4`, duration: 42_000 }) as unknown as Attachment;
    const settleVideo = async (): Promise<void> => {
      await act(async () => {
        await import('./viewer-video-page');
        await import('./media-transport');
        await import('./viewer-media-actions');
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };
    const menuButtons = (): readonly HTMLElement[] => Array.from(dialog().querySelectorAll<HTMLElement>('[data-viewer-menu-button]'));

    test('sur une vidéo, un seul « ⋯ », dans la colonne : Imager, Enregistrer, Post it, puis les vitesses sur une rangée', async () => {
      shorten();
      const play = HTMLMediaElement.prototype.play;
      const pause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      HTMLMediaElement.prototype.pause = () => {};
      try {
        const items = [clip('v')];
        mount({ items, startIndex: 0, actionsAt: () => ({ ...pageOf(items[0]!, ALL, () => {}), imager: () => {} }) });
        await settleVideo();
        expect(menuButtons()).toHaveLength(1);
        expect(topMenu()).toBeNull();
        const only = menuButtons()[0]!;
        expect(only.closest('[data-viewer-stage-rail]')).not.toBeNull();
        expect(only.getAttribute('data-viewer-action')).toBe('more');
        const rail = Array.from(dialog().querySelectorAll('[data-viewer-stage-rail] [data-viewer-action]')).map((el) => el.getAttribute('data-viewer-action'));
        expect(rail).toEqual(['react', 'reply', 'mute', 'more']);
        act(() => only.click());
        const keys = Array.from(dialog().querySelectorAll('[data-viewer-menu-item]')).map((el) => el.getAttribute('data-viewer-menu-item'));
        expect(keys).toEqual(['imager', 'save', 'compose', 'speed-1', 'speed-1.25', 'speed-1.5', 'speed-1.75', 'speed-2']);
        const speeds = dialog().querySelector<HTMLElement>('[data-viewer-menu] [role="group"]')!;
        expect(speeds.getAttribute('data-viewer-menu-row')).toBe('');
        expect(Array.from(speeds.querySelectorAll('[role="menuitemradio"]')).map((el) => el.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'false', 'false']);
        act(() => dialog().querySelector<HTMLElement>('[data-viewer-menu-item="speed-1.5"]')!.click());
        expect(menuButtons()[0]!.querySelector('[data-viewer-badge]')!.textContent).toBe('1,5×');
      } finally {
        HTMLMediaElement.prototype.play = play;
        HTMLMediaElement.prototype.pause = pause;
      }
    });

    test('en portrait, la traînée d’émojis ouverte laisse le bouton central en place', async () => {
      const play = HTMLMediaElement.prototype.play;
      const pause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      HTMLMediaElement.prototype.pause = () => {};
      const center = (): HTMLElement => dialog().querySelector<HTMLElement>('[data-viewer-center-toggle]')!;
      const react = (): HTMLElement => dialog().querySelector<HTMLElement>('[data-viewer-action="react"]')!;
      try {
        const items = [clip('v')];
        mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
        await settleVideo();
        act(() => react().click());
        expect(dialog().querySelector('[data-viewer-reactions]')).not.toBeNull();
        expect(center().getAttribute('data-effaced')).toBe('false');
      } finally {
        HTMLMediaElement.prototype.play = play;
        HTMLMediaElement.prototype.pause = pause;
      }
    });

    test('sur un plateau court, la traînée d’émojis ouverte efface le bouton central, qui revient à sa fermeture', async () => {
      shorten();
      const play = HTMLMediaElement.prototype.play;
      const pause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play = () => Promise.resolve();
      HTMLMediaElement.prototype.pause = () => {};
      const center = (): HTMLElement => dialog().querySelector<HTMLElement>('[data-viewer-center-toggle]')!;
      const react = (): HTMLElement => dialog().querySelector<HTMLElement>('[data-viewer-action="react"]')!;
      try {
        const items = [clip('v')];
        mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
        await settleVideo();
        expect(center().getAttribute('data-effaced')).toBe('false');
        act(() => react().click());
        expect(center().getAttribute('data-effaced')).toBe('true');
        expect(center().hasAttribute('inert')).toBe(true);
        act(() => react().click());
        expect(center().getAttribute('data-effaced')).toBe('false');
        expect(center().hasAttribute('inert')).toBe(false);
      } finally {
        HTMLMediaElement.prototype.play = play;
        HTMLMediaElement.prototype.pause = pause;
      }
    });

    test('« Enregistrer » choisi dans le menu replié : son disque dit qu’il travaille, puis se tait', async () => {
      shorten();
      const items = photos(['a']);
      mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, save: true }) });
      await settle();
      const notice = (): string | null | undefined => dialog().querySelector('[data-viewer-notice]')?.getAttribute('data-viewer-notice');
      act(() => topMenu()!.click());
      act(() => {
        dialog().querySelector<HTMLElement>('[data-viewer-menu-item="save"]')!.click();
      });
      expect(topMenu()!.getAttribute('aria-busy')).toBe('true');
      expect(topMenu()!.hasAttribute('disabled')).toBe(false);
      for (let tick = 0; tick < 50 && notice() === ''; tick += 1) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });
      }
      expect(topMenu()!.hasAttribute('aria-busy')).toBe(false);
    });

    test('une page qui n’offre que Réagir et Répondre n’a pas de menu « … » : rien n’a été replié', async () => {
      shorten();
      const items = photos(['a']);
      mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true, reply: true }, () => {}) });
      await settle();
      expect(railOf()).toEqual(['react', 'reply']);
      expect(topMenu()).toBeNull();
    });
  });

  const traceOf = (body: string): string | undefined => /d="([^"]+)"/.exec(body)?.[1];
  const traceIn = (selector: string): string | null | undefined => dialog().querySelector(`${selector} svg path`)?.getAttribute('d');

  test('#16333 — « Post it » porte l’icône de POST, plus la baguette', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
    await settle();
    expect(traceIn('[data-viewer-action="compose"]')).toBe(traceOf(THREAD_MENU_GLYPHS.notePencil.body));
    expect(traceIn('[data-viewer-action="compose"]')).not.toBe(traceOf(THREAD_MENU_GLYPHS.magicWand.body));
  });

  test('#16333 — la page qu’on sait imager porte la BAGUETTE au rail, après Transférer et avant Enregistrer (#25205) : le toucher image le message et sa pièce', async () => {
    const items = photos(['a']);
    const imaged: string[] = [];
    mount({ items, startIndex: 0, actionsAt: () => ({ ...pageOf(items[0]!, ALL, () => {}), imager: () => imaged.push('a') }) });
    await settle();
    expect(railOf()).toEqual(['react', 'reply', 'imager', 'save', 'compose']);
    const wand = dialog().querySelector<HTMLButtonElement>('[data-viewer-action="imager"]')!;
    expect(wand.getAttribute('aria-label')).toBe('Imager');
    expect(traceIn('[data-viewer-action="imager"]')).toBe(traceOf(THREAD_MENU_GLYPHS.magicWand.body));
    act(() => {
      wand.click();
    });
    expect(imaged).toEqual(['a']);
  });

  test('#16333 — une page sans Imager n’a pas de baguette au rail', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, ALL, () => {}) });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="imager"]')).toBeNull();
  });

  test('« Imager » seul suffit à porter le rail (loi 4 : un contrôle qui a un effet existe)', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => ({ ...pageOf(items[0]!, NO_MEDIA_OFFERS), imager: () => {} }) });
    await settle();
    expect(railOf()).toEqual(['imager']);
  });

  test('« Enregistrer » du rail enregistre la pièce et dit son issue', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, save: true }) });
    await settle();
    expect(railOf()).toEqual(['save']);
    const notice = (): string | null | undefined => dialog().querySelector('[data-viewer-notice]')?.getAttribute('data-viewer-notice');
    expect(notice()).toBe('');
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="save"]')!.click();
    });
    expect(dialog().querySelector('[data-viewer-action="save"]')!.getAttribute('aria-busy')).toBe('true');
    for (let tick = 0; tick < 50 && notice() === ''; tick += 1) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    }
    expect(['media.viewer.saved', 'media.viewer.save_failed', 'media.viewer.offline']).toContain(notice() ?? '');
    expect(dialog().querySelector('[data-viewer-action="save"]')!.hasAttribute('aria-busy')).toBe(false);
  });

  test('« Répondre » du rail remet la main à l’hôte', async () => {
    const items = photos(['a']);
    const replied: number[] = [];
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, reply: true }, () => replied.push(1)) });
    await settle();
    expect(railOf()).toEqual(['reply']);
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="reply"]')!.click();
    });
    expect(replied).toEqual([1]);
  });

  test('une page protégée n’offre rien : aucun bouton, aucun chunk demandé', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, NO_MEDIA_OFFERS) });
    await settle();
    expect(dialog().querySelectorAll('[data-viewer-action]')).toHaveLength(0);
    expect(dialog().querySelector('[data-viewer-rail]') === null).toBe(true);
  });

  test('sans hôte d’actions, la visionneuse reste nue', async () => {
    mount({ items: photos(['a', 'b']), startIndex: 0 });
    await settle();
    expect(dialog().querySelectorAll('[data-viewer-action]')).toHaveLength(0);
  });

  test('« Réagir » ouvre la traînée d’émojis ; « Répondre » remet la main à l’hôte', async () => {
    const items = photos(['a']);
    const replied: number[] = [];
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true, reply: true }, () => replied.push(1)) });
    await settle();
    expect(dialog().querySelector('[data-viewer-reactions]')).toBeNull();
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="react"]')!.click();
    });
    expect(dialog().querySelectorAll('[data-viewer-reactions] button').length).toBeGreaterThan(0);
    expect(dialog().querySelector('[data-viewer-action="react"]')?.getAttribute('aria-pressed')).toBe('true');
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="reply"]')!.click();
    });
    expect(replied).toEqual([1]);
  });

  test('choisir un émoji referme la traînée et rend le focus à « Réagir » ; sans connexion, l’échec est dit', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="react"]')!.click();
    });
    await act(async () => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-reactions] button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const leavingTray = dialog().querySelector<HTMLElement>('[data-viewer-reactions]')!;
    expect(leavingTray.hasAttribute('data-leaving')).toBe(true);
    expect(leavingTray.hasAttribute('inert')).toBe(true);
    expect(leavingTray.style.getPropertyValue('--layer-scale')).toBe('0.85');
    expect(document.activeElement?.getAttribute('data-viewer-action')).toBe('react');
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 230))));
    expect(dialog().querySelector('[data-viewer-reactions]')).toBeNull();
    expect(dialog().querySelector('[data-viewer-notice="media.viewer.offline"]')?.textContent).toBe('Hors ligne — réessayez une fois connecté');
    const capsule = dialog().querySelector<HTMLElement>('[role="status"] [data-viewer-notice-capsule]')!;
    expect(capsule.className).toContain('glass');
    expect(capsule.className).not.toContain('bg-scrim');
    expect(capsule.hasAttribute('data-layer-motion')).toBe(true);
    expect(dialog().querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  test('une réaction posée laisse son contour sur « Réagir » et le fait rebondir ; un refus le retire (#21530)', async () => {
    const outcomes: ((outcome: 'ok' | 'refused') => void)[] = [];
    setAttachmentReactionEmitter(() => new Promise((resolve) => outcomes.push(resolve)));
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    const react = (): HTMLElement => dialog().querySelector<HTMLElement>('[data-viewer-action="react"]')!;
    expect(react().querySelector('[data-viewer-contour]')).toBeNull();
    act(() => {
      react().click();
    });
    await act(async () => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-reactions] button')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(react().querySelector('[data-viewer-contour]')).not.toBeNull();
    expect(react().querySelector('[data-viewer-pop]')).not.toBeNull();
    await act(async () => {
      outcomes.forEach((resolve) => resolve('refused'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(react().querySelector('[data-viewer-contour]')).toBeNull();
  });

  test('une réaction posée se lit sur le plateau : le badge paraît avec l’émoji choisi, cède à la traînée, et un refus le retire (#21530)', async () => {
    const outcomes: ((outcome: 'ok' | 'refused') => void)[] = [];
    setAttachmentReactionEmitter(() => new Promise((resolve) => outcomes.push(resolve)));
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    const badge = (): HTMLElement | null => dialog().querySelector<HTMLElement>('[data-viewer-stage] [data-attachment-reactions]');
    expect(badge()).toBeNull();
    act(() => {
      dialog().querySelector<HTMLElement>('[data-viewer-action="react"]')!.click();
    });
    const first = dialog().querySelector<HTMLButtonElement>('[data-viewer-reactions] button')!;
    const emoji = first.getAttribute('data-viewer-reaction')!;
    await act(async () => {
      first.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(badge()?.textContent).toContain(emoji);
    expect(badge()?.getAttribute('data-mine')).toBe('true');
    expect(badge()!.closest('[data-viewer-reaction-badge]')!.querySelector('.viewer-disc-pop')).not.toBeNull();
    expect(badge()!.closest('[data-viewer-reaction-badge]')!.getAttribute('data-chrome-yields')).toBe('shown');
    await act(async () => {
      outcomes.forEach((resolve) => resolve('refused'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(badge()).toBeNull();
  });

  test('les réactions déjà servies se lisent dès l’ouverture, sans compter deux fois la mienne ; une pièce masquée n’annonce rien', async () => {
    const reacted = { ...photos(['a'])[0]!, reactionSummary: { '❤️': 2, '😂': 1 }, currentUserReactions: ['❤️'] } as Attachment;
    mount({ items: [reacted], startIndex: 0, actionsAt: () => pageOf(reacted, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    const badge = dialog().querySelector<HTMLElement>('[data-viewer-stage] [data-attachment-reactions]')!;
    expect(badge.querySelector('[data-reaction-total]')!.textContent).toBe('3');
    act(() => root.unmount());
    container.remove();
    const masked = { ...reacted, id: 'm', isBlurred: true } as Attachment;
    mount({ items: [masked], startIndex: 0, actionsAt: () => pageOf(masked, NO_MEDIA_OFFERS) });
    await settle();
    expect(dialog().querySelector('[data-attachment-reactions]')).toBeNull();
  });

  test('un tap sur une action ne bascule pas le plateau en plein cadre', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="react"]')!.click();
    });
    expect(dialog().querySelector('[data-viewer-bottom-bar]')?.getAttribute('data-chrome-yields')).toBe('shown');
    expect(dialog().querySelector('[data-viewer-top-bar]')?.getAttribute('data-chrome-yields')).toBe('shown');
  });
});

describe('MediaViewer — « Envoyer » ouvre la feuille d’envoi commune (#8884, #21307)', () => {
  const REQUEST: SendSheetRequest = {
    intent: 'share',
    payload: { kind: 'attachment', conversationId: 'c-a', messageId: 'm-a', attachmentId: 'a', mime: 'image/jpeg', previewUrl: '/uploads/a.jpg', exit: { id: 'm-a', pieces: [{ id: 'a', mimeType: 'image/jpeg' }] } },
  };
  const SHARE: MediaPageOffers = { ...NO_MEDIA_OFFERS, share: true };

  const press = (): void => {
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="share"]')!.click();
    });
  };

  test('le bouton d’une publication s’appelle « Envoyer » (#21307), sa place est le rail avant Post it, comme sur iOS (#25205), et il remet la demande de l’hôte à la feuille', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...SHARE, react: true, compose: true }, undefined, REQUEST) });
    await settle();
    expect(Array.from(dialog().querySelectorAll('[data-viewer-action]')).map((el) => el.getAttribute('data-viewer-action'))).toEqual([
      'react',
      'share',
      'compose',
    ]);
    expect(dialog().querySelector('[data-viewer-action="share"]')?.getAttribute('aria-label')).toBe('Envoyer');
    press();
    expect(sendSheetStore.getState().request).toBe(REQUEST);
  });

  test('un tap sur « Envoyer » ne bascule pas le plateau en plein cadre', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, SHARE, undefined, REQUEST) });
    await settle();
    press();
    expect(dialog().querySelector('[data-viewer-bottom-bar]')?.getAttribute('data-chrome-yields')).toBe('shown');
  });

  test('une page qui n’offre pas le partage (pièce protégée, hôte sans feuille) n’a pas le bouton', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }, undefined, REQUEST) });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="share"]')).toBeNull();
  });

  test('l’offre sans demande à remettre n’existe pas : un bouton sans effet n’est pas rendu (loi 4)', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, SHARE) });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="share"]')).toBeNull();
  });

  test('un hôte qui répond null (page sans message connu) ne retombe pas sur le partage nu', async () => {
    mount({ items: photos(['a']), startIndex: 0, actionsAt: () => null });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="share"]')).toBeNull();
  });

  test('sans hôte d’actions NI demande explicite, rien ne se partage : une pièce révélée pour la vue unique n’a plus ses drapeaux, elle ne doit pas sortir', async () => {
    mount({ items: photos(['a']), startIndex: 0 });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="share"]')).toBeNull();
  });

  test('un hôte qui sait son média public le demande (`shareMedia`) : il se partage comme un média nu — ni réaction, ni citation', async () => {
    mount({ items: photos(['a', 'b']), startIndex: 0, shareMedia: true });
    await settle();
    expect(Array.from(dialog().querySelectorAll('[data-viewer-action]')).map((el) => el.getAttribute('data-viewer-action'))).toEqual(['share']);
    expect(dialog().querySelector('[data-viewer-reply]')).toBeNull();
    press();
    expect(sendSheetStore.getState().request?.payload).toMatchObject({ kind: 'media', name: 'a.jpg', mime: 'image/jpeg' });
  });

  test('même demandé, un média nu protégé (vue unique) n’offre rien', async () => {
    const hidden = { ...photo('a'), isViewOnce: true } as Attachment;
    mount({ items: [hidden], startIndex: 0, shareMedia: true });
    await settle();
    expect(dialog().querySelector('[data-viewer-action="share"]')).toBeNull();
  });

  test('la feuille par-dessus rend la main : #root cesse d’être inerte le temps de la feuille, puis l’est de nouveau', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, SHARE, undefined, REQUEST) });
    await settle();
    const root = document.getElementById('root')!;
    expect(root.hasAttribute('inert')).toBe(true);
    press();
    expect(root.hasAttribute('inert')).toBe(false);
    act(() => closeSendSheet());
    expect(root.hasAttribute('inert')).toBe(true);
  });

  test('fermer la visionneuse pendant que la feuille est ouverte ne laisse pas #root inerte', async () => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, SHARE, undefined, REQUEST) });
    await settle();
    press();
    act(() => {
      root.unmount();
    });
    expect(document.getElementById('root')?.hasAttribute('inert')).toBe(false);
    root = createRoot(container);
  });
});

describe('MediaViewer — la traînée de réactions suit l’usage des emojis (#9252)', () => {
  const trayEmojis = (): readonly (string | null)[] =>
    [...dialog().querySelectorAll<HTMLButtonElement>('[data-viewer-reactions] button')].map((button) => button.getAttribute('data-viewer-reaction'));
  const openTray = async (): Promise<void> => {
    const items = photos(['a']);
    mount({ items, startIndex: 0, actionsAt: () => pageOf(items[0]!, { ...NO_MEDIA_OFFERS, react: true }) });
    await settle();
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="react"]')!.click();
    });
  };

  test('sans historique : les six réactions rapides, dans leur ordre', async () => {
    await openTray();
    expect(trayEmojis()).toEqual(['😂', '❤️', '👍', '😮', '😢', '🔥']);
  });

  test('les emojis que ce lecteur emploie passent en tête, les défauts complètent', async () => {
    localStorage.setItem(EMOJI_USAGE_KEY, JSON.stringify([['🔥', 3], ['🎉', 4]]));
    await openTray();
    expect(trayEmojis()).toEqual(['🎉', '🔥', '😂', '❤️', '👍', '😮']);
  });

  test('réagir depuis la traînée compte un emploi, et la traînée rouverte le classe', async () => {
    await openTray();
    await act(async () => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-reaction="😮"]')!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(readEmojiUsage().get('😮')).toBe(1);
    act(() => {
      dialog().querySelector<HTMLButtonElement>('[data-viewer-action="react"]')!.click();
    });
    expect(trayEmojis()).toEqual(['😮', '😂', '❤️', '👍', '😢', '🔥']);
  });
});
