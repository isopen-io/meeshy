import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { attachmentSrc } from '@/lib/api/media-url';
import type { TypingEntry } from '@/lib/api/typing-store';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { pillMorphKeyframes } from '@/lib/view/scroll-pill-morph';
import type { UnreadAttachmentPreview, UnreadCall, UnreadVoice } from '@/lib/view/unread-below';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubReducedMotion } from '@/test-support/match-media';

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

describe('la pastille sort et change de forme en mouvement (#18324)', () => {
  const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  const mounter = createActMounter();
  type PillProps = Partial<Parameters<typeof ScrollToBottomButton>[0]>;
  const element = (props: PillProps) => <ScrollToBottomButton visible unreadCount={0} onClick={() => {}} {...props} />;
  const pastille = (host: HTMLElement) => host.querySelector<HTMLElement>('.thread-scroll-to-bottom');
  const css = () => readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

  beforeAll(() => {
    globals.IS_REACT_ACT_ENVIRONMENT = true;
  });
  afterEach(() => mounter.unmountAll());
  afterAll(() => {
    delete globals.IS_REACT_ACT_ENVIRONMENT;
  });

  test('arrivée en bas, elle redescend avec son dernier contenu, inerte, puis s’en va', async () => {
    const host = await mounter.mount(element({ unreadCount: 3, previewText: 'Salut' }));
    await mounter.rerender(host, element({ visible: false }));
    const leaving = pastille(host);
    expect(leaving?.textContent).toContain('Salut');
    expect(leaving?.hasAttribute('data-leaving')).toBe(true);
    expect(leaving?.hasAttribute('inert')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40));
    });
    expect(pastille(host)).toBeNull();
  });

  test('le vocal qu’elle fait écouter sort avec elle, par la même forme', async () => {
    const voice: UnreadVoice = { id: 'att-voice', src: 'https://cdn.meeshy.me/voice.m4a', durationSeconds: 12 };
    const host = await mounter.mount(element({ unreadCount: 1, attachment: VOICE, voice }));
    await mounter.rerender(host, element({ visible: false }));
    expect(pastille(host)?.hasAttribute('data-leaving')).toBe(true);
    expect(pastille(host)?.hasAttribute('inert')).toBe(true);
  });

  test('sous « Réduire les animations », elle s’en va tout de suite', async () => {
    const rendre = stubReducedMotion(true);
    try {
      const host = await mounter.mount(element({}));
      await mounter.rerender(host, element({ visible: false }));
      expect(pastille(host)).toBeNull();
    } finally {
      rendre();
    }
  });

  test('un message arrive : le cercle s’ouvre en capsule depuis son coin, au lieu de s’élargir d’un coup', async () => {
    const played: Keyframe[][] = [];
    const taille = (host: HTMLElement, width: number, height: number) => {
      const glass = pastille(host);
      if (glass === null) throw new Error('aucune pastille');
      Object.defineProperties(glass, { offsetWidth: { value: width, configurable: true }, offsetHeight: { value: height, configurable: true } });
      glass.animate = ((frames: Keyframe[]) => (played.push(frames), { cancel: () => {} })) as unknown as typeof glass.animate;
    };
    const host = await mounter.mount(element({}));
    taille(host, 44, 44);
    await mounter.rerender(host, element({}));
    expect(played).toEqual([]);
    taille(host, 176, 44);
    await mounter.rerender(host, element({ unreadCount: 2, previewText: 'Salut' }));
    expect(played).toEqual([[{ transform: 'translate(66px, 0px) scale(0.25, 1)' }, { transform: 'none' }]]);
  });

  test('la loi : le coin de fin tient, en miroir de droite à gauche ; rien sans écart ni sous mouvement réduit', () => {
    const cercle = { width: 44, height: 44 };
    const capsule = { width: 144, height: 64 };
    expect(pillMorphKeyframes(capsule, cercle, { rtl: true, reduced: false })?.[0]?.transform).toBe(`translate(50px, -10px) scale(${144 / 44}, ${64 / 44})`);
    expect(pillMorphKeyframes(cercle, cercle, { rtl: false, reduced: false })).toBeNull();
    expect(pillMorphKeyframes(null, cercle, { rtl: false, reduced: false })).toBeNull();
    expect(pillMorphKeyframes(cercle, capsule, { rtl: false, reduced: true })).toBeNull();
  });

  test('sa feuille joue la sortie par déplacement et opacité seuls', () => {
    expect(css()).toMatch(/\.thread-scroll-to-bottom\[data-leaving\]\s*\{[^}]*animation:\s*thread-scroll-to-bottom-out var\(--layer-exit-ms\)/);
    expect(css()).toMatch(/@keyframes thread-scroll-to-bottom-out\s*\{[^}]*opacity:\s*0;[^}]*translateY\(12px\)/);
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
