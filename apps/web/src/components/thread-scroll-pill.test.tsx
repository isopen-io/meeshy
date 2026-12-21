import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentSrc } from '@/lib/api/media-url';
import type { TypingEntry } from '@/lib/api/typing-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { UnreadAttachmentPreview, UnreadCall, UnreadVoice } from '@/lib/view/unread-below';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ScrollToBottomButton } from './thread-chrome';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const PHOTO: UnreadAttachmentPreview = { kind: 'image', thumbnailUrl: 'https://cdn.meeshy.me/thumb.jpg' };
const VOICE: UnreadAttachmentPreview = { kind: 'audio', thumbnailUrl: null };
const ADA: TypingEntry = { userId: 'u-ada', displayName: 'Ada Lovelace', expiresAt: Number.MAX_SAFE_INTEGER };

const pill = (props: Partial<Parameters<typeof ScrollToBottomButton>[0]> = {}) => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<ScrollToBottomButton visible unreadCount={0} onClick={() => {}} {...props} />);
  const button = host.querySelector<HTMLButtonElement>('button.thread-scroll-to-bottom');
  if (button === null) throw new Error('aucune pastille');
  return button;
};

describe('la pastille de retour en bas compose comme iOS', () => {
  test('une photo seule non lue donne l’état riche : sa miniature, son libellé de type, le chevron', () => {
    const button = pill({ unreadCount: 1, attachment: PHOTO });
    expect(button.querySelector('img')?.getAttribute('src')).toBe('https://cdn.meeshy.me/thumb.jpg');
    expect(button.textContent).toContain('Photo');
    expect(button.querySelector('[data-scroll-caret]')).not.toBeNull();
  });

  test('la miniature passe par la résolution unique des médias, jamais l’URL brute du message', () => {
    const relative = '/api/v1/attachments/file/2026/12/photo.jpg';
    const button = pill({ unreadCount: 1, attachment: { kind: 'image', thumbnailUrl: relative } });
    expect(button.querySelector('img')?.getAttribute('src')).toBe(attachmentSrc(relative));
    expect(attachmentSrc(relative)).not.toBe(relative);
  });

  test('un vocal montre la tuile au micro, sans disque ▶ qui promettrait une lecture ni « 0 % », sans second bouton', () => {
    const button = pill({ unreadCount: 1, attachment: VOICE });
    expect(button.querySelector('[data-kit-play-ring]')).toBeNull();
    expect(button.textContent).not.toContain('%');
    expect(button.querySelector('[data-unread-attachment-glyph] svg')).not.toBeNull();
    expect(button.querySelector('img')).toBeNull();
    expect(button.querySelectorAll('button')).toHaveLength(0);
    expect(button.textContent).toContain('Audio');
  });

  test('sans pièce jointe permise (vue unique, scellé), aucune miniature', () => {
    const button = pill({ unreadCount: 1, attachment: null });
    expect(button.querySelector('img')).toBeNull();
    expect(button.querySelector('[data-kit-play-ring]')).toBeNull();
  });

  test('un pair qui écrit montre son visage et les points, et le nom accessible le dit d’abord', () => {
    const button = pill({ unreadCount: 0, typists: [ADA] });
    expect(button.querySelector('[data-scroll-typists]')?.textContent).toContain('AL');
    expect(button.querySelector('[data-scroll-typists] [data-scroll-typing-dots]')).not.toBeNull();
    expect(button.getAttribute('aria-label')).toBe('Ada Lovelace écrit, Défiler vers le bas');
  });

  test('au plus trois visages', () => {
    const many = ['a', 'b', 'c', 'd'].map((id) => ({ ...ADA, userId: id, displayName: `Nom ${id}` }));
    expect(pill({ typists: many }).querySelectorAll('[data-scroll-typist]')).toHaveLength(3);
  });

  test('le chevron reste à l’extrémité dans chaque état', () => {
    for (const props of [{}, { unreadCount: 3, previewText: 'Salut' }, { unreadCount: 7, previewText: 'Salut' }, { unreadCount: 1, attachment: PHOTO }, { typists: [ADA] }]) {
      const button = pill(props);
      const caret = button.querySelector('[data-scroll-caret]');
      expect(caret).not.toBeNull();
      expect(caret?.parentElement?.lastElementChild).toBe(caret);
    }
  });

  test('la pastille est le verre accentué du kit', () => {
    const button = pill();
    expect(button.getAttribute('data-glass-tone')).toBe('theme');
    expect(button.className).toContain('glass-accent');
  });

  test('elle entre en glissant par le bas sur le ressort Meeshy, en fondu sous mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\.thread-scroll-to-bottom\s*\{[^}]*animation:\s*thread-scroll-to-bottom-in var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(css).toMatch(/@keyframes thread-scroll-to-bottom-in\s*\{[^}]*translateY\(12px\)/);
  });

});

describe('la pastille fait écouter le vocal non lu et montre l’appel, comme iOS (#21803)', () => {
  const SPOKEN: UnreadVoice = { id: 'att-voice', src: 'https://cdn.meeshy.me/voice.m4a', durationSeconds: 12 };
  const MISSED: UnreadCall = { media: 'audio', tone: 'error' };
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  const mounted = (props: Partial<Parameters<typeof ScrollToBottomButton>[0]>) => {
    globals.IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<ScrollToBottomButton visible unreadCount={0} onClick={() => {}} {...props} />));
    return {
      host,
      done: () => {
        act(() => root.unmount());
        host.remove();
        delete globals.IS_REACT_ACT_ENVIRONMENT;
      },
    };
  };

  test('un vocal non lu porte l’anneau audio du kit, frère du bouton de retour et jamais dedans', () => {
    const { host, done } = mounted({ unreadCount: 1, attachment: VOICE, voice: SPOKEN });
    const pillSurface = host.querySelector('.thread-scroll-to-bottom');
    const ring = pillSurface?.querySelector('[data-kit-play-ring]');
    expect(ring).not.toBeNull();
    expect(ring?.closest('[data-scroll-return]')).toBeNull();
    expect(host.querySelector('[data-scroll-return]')?.getAttribute('aria-label')).toBe('1 message non lu, Défiler vers le bas');
    expect(host.querySelector('[data-scroll-voice] audio')?.getAttribute('src')).toBe(attachmentSrc(SPOKEN.src));
    for (const button of host.querySelectorAll('button')) expect(button.querySelector('button')).toBeNull();
    done();
  });

  test('toucher l’anneau lance le vocal sans faire défiler', () => {
    let scrolled = 0;
    const { host, done } = mounted({ unreadCount: 1, attachment: VOICE, voice: SPOKEN, onClick: () => (scrolled += 1) });
    const audio = host.querySelector<HTMLAudioElement>('[data-scroll-voice] audio');
    let played = 0;
    if (audio !== null) audio.play = () => ((played += 1), Promise.resolve());
    act(() => host.querySelector<HTMLButtonElement>('[data-scroll-voice] [data-kit-play-ring] button')?.click());
    expect(played).toBe(1);
    expect(scrolled).toBe(0);
    act(() => host.querySelector<HTMLButtonElement>('[data-scroll-return]')?.click());
    expect(scrolled).toBe(1);
    done();
  });

  test('sans non-lu, rien à écouter', () => {
    const { host, done } = mounted({ unreadCount: 0, attachment: VOICE, voice: SPOKEN });
    expect(host.querySelector('[data-kit-play-ring]')).toBeNull();
    done();
  });

  test('un appel manqué montre le glyphe de son média, à la couleur de l’erreur', () => {
    const button = pill({ unreadCount: 1, previewText: 'Appel manqué', call: MISSED });
    const glyph = button.querySelector<HTMLElement>('[data-scroll-call]');
    expect(glyph?.querySelector('svg')).not.toBeNull();
    expect(glyph?.getAttribute('data-scroll-call')).toBe('audio');
    expect(glyph?.getAttribute('style')).toContain('var(--ios-error)');
  });

  test('un appel en cours : le glyphe vidéo, sans teinte propre', () => {
    const glyph = pill({ unreadCount: 1, call: { media: 'video', tone: null } }).querySelector<HTMLElement>('[data-scroll-call]');
    expect(glyph?.getAttribute('data-scroll-call')).toBe('video');
    expect(glyph?.getAttribute('style') ?? '').not.toContain('--ios-');
  });
});
