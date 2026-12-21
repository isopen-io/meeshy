import { act } from 'react';
import { afterEach, describe, expect, test } from 'bun:test';

import { memoryDeviceRecords } from '@/lib/send/send-queue';
import { createStudioDraftStore } from '@/lib/stories/studio-draft-store';
import { createStudioOutbox } from '@/lib/stories/studio-outbox';
import { VIEWER_ID, flush, harness, mount, onePageSnapshot, publishButton, registerStudioBench, selectFile, typeText, unmountAll } from '@/test-support/story-studio-bench';
import { isolateInterfaceLanguage } from '@/test-support/interface-language-isolation';
import { stubGlobal } from '@/test-support/global-patch';

isolateInterfaceLanguage();
registerStudioBench();

let rendreEnLigne: () => void = () => undefined;
afterEach(() => {
  rendreEnLigne();
  rendreEnLigne = () => undefined;
});

const click = (element: Element | null) => {
  if (element === null) throw new Error('élément absent');
  act(() => (element as HTMLElement).click());
};

const classes = (element: Element | null): readonly string[] => (element?.getAttribute('class') ?? '').split(/\s+/);

const AWAITING = 'En attente du réseau…';
const AWAITING_SHORT = 'En attente…';

async function armedOffline() {
  rendreEnLigne = stubGlobal(window.navigator, 'onLine', false);
  const el = mount(harness({}).deps);
  typeText(el, 'Écrit dans le métro');
  click(el.querySelector('[data-story-option="edit:exit"]'));
  click(publishButton(el));
  await flush(() => el.querySelector('[data-studio-cancel-send]') !== null);
  return el;
}

const audienceWord = (el: ParentNode) => {
  const chip = el.querySelector('[data-story-audience]');
  const id = chip?.getAttribute('aria-describedby') ?? '';
  return chip?.querySelector(`[id="${id}"]`) ?? null;
};

const liveStatus = (el: ParentNode) => [...el.querySelectorAll('[role="status"]')].map((node) => node.textContent ?? '').join('|');

describe('armée hors ligne, Publier dit son état en entier', () => {
  test('la puce d’audience se réduit à son icône, et Publier porte « En attente… » sans coupure, l’état entier restant au statut (#25518)', async () => {
    const el = await armedOffline();
    expect(publishButton(el)?.textContent).toBe(AWAITING_SHORT);
    expect(liveStatus(el)).toContain(AWAITING);
    expect(publishButton(el)?.querySelector('.truncate')).toBeNull();
    expect(classes(publishButton(el))).not.toContain('truncate');
    expect(classes(publishButton(el))).not.toContain('whitespace-nowrap');
    expect(classes(el.querySelector('[data-publish-split]'))).not.toContain('min-w-0');
    expect(classes(audienceWord(el))).toContain('hidden');
    expect(classes(audienceWord(el))).not.toContain('min-[360px]:block');
    expect(el.querySelector('[data-story-audience]')?.getAttribute('aria-label')).not.toBe('');
  });

  test('au repos, la puce garde son mot', () => {
    const el = mount(harness({}).deps);
    expect(classes(audienceWord(el))).toContain('min-[360px]:block');
  });
});

describe('armer ou envoyer s’annonce au lecteur d’écran', () => {
  test('un statut lit « En attente du réseau… », et se tait après l’annulation', async () => {
    const el = await armedOffline();
    expect(liveStatus(el)).toContain(AWAITING);
    click(el.querySelector('[data-studio-cancel-send]'));
    await flush(() => el.querySelector('[data-studio-cancel-send]') === null);
    expect(liveStatus(el)).not.toContain(AWAITING);
  });
});

describe('le retrait de l’envoi paraît en rebondissant', () => {
  test('armer hors ligne pose le rebond sur « Annuler l’envoi »', async () => {
    const el = await armedOffline();
    expect(classes(el.querySelector('[data-studio-cancel-send]'))).toContain('studio-rebound');
  });
});

const restoredVideoPost = () => {
  const drafts = createStudioDraftStore(null);
  const media = { postMediaId: 'pm-v', fileUrl: '2026/09/u/v.mp4', mediaType: 'video' as const, aspectRatio: 9 / 16, durationMs: 12_000 };
  drafts.set(VIEWER_ID, { ...onePageSnapshot({ texts: [], visibility: 'FRIENDS', overlay: media }), postText: 'Mon texte' });
  return harness({ drafts });
};

const capsuleRebounds = (el: ParentNode) => el.querySelector('[data-publish-split]')?.classList.contains('studio-rebound') === true;

describe('la capsule Publier ne rebondit qu’à un geste', () => {
  test('un studio rouvert sur un brouillon restauré ne fait pas rebondir Publier', async () => {
    const el = mount(restoredVideoPost().deps, 'POST');
    await flush(() => el.querySelector('[data-publish-split]') !== null);
    await flush();
    await flush();
    expect(el.querySelector('[data-publish-split]')).not.toBeNull();
    expect(capsuleRebounds(el)).toBe(false);
  });

  test('un studio vierge qui reçoit son premier objet fait rebondir Publier', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    await flush(() => capsuleRebounds(el));
    expect(capsuleRebounds(el)).toBe(true);
  });

  test('toucher Publier qui ouvre « Publier en réel ? » ne rebondit pas ; répondre au dialogue rebondit', async () => {
    const bench = restoredVideoPost();
    const el = mount(bench.deps, 'POST');
    await flush(() => publishButton(el) !== null);
    click(publishButton(el));
    await flush(() => document.querySelector('dialog[data-reel-offer]') !== null);
    await flush();
    expect(capsuleRebounds(el)).toBe(false);
    click(document.querySelector('[data-reel-offer-choice="post"]'));
    await flush(() => capsuleRebounds(el));
    expect(capsuleRebounds(el)).toBe(true);
  });
});

describe('poser un son se voit', () => {
  const soundDoorBadge = (el: ParentNode) => el.querySelector('input[data-door="sound"]')?.closest('label')?.querySelector('.kit-btn__badge') ?? null;

  test('le bouton couper/rétablir paraît en rebondissant, et la porte Son porte la marque d’un son posé', async () => {
    const el = mount(harness({}).deps);
    expect(soundDoorBadge(el)).toBeNull();
    selectFile(el, 'sound', new File([new Uint8Array([1, 2, 3])], 'son.m4a', { type: 'audio/mp4' }));
    await flush(() => el.querySelector('[data-story-studio-sound-toggle]') !== null);
    await flush(() => el.querySelector('[data-story-studio-sound-toggle]')?.classList.contains('studio-rebound') === true);
    expect(el.querySelector('[data-story-studio-sound-toggle]')?.classList.contains('studio-rebound')).toBe(true);
    expect(soundDoorBadge(el)).not.toBeNull();
    expect(soundDoorBadge(el)?.getAttribute('aria-hidden')).toBe('true');
    expect(soundDoorBadge(el)?.textContent).toBe('');
  });

  test('la porte Son DIT au lecteur d’écran qu’un son est posé (#25517)', async () => {
    const el = mount(harness({}).deps);
    const door = () => el.querySelector<HTMLInputElement>('input[data-door="sound"]')!;
    const described = () => (door().getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
    expect(door().getAttribute('aria-label')).toBe('Ajouter un son');
    expect(described()).toBe('');
    selectFile(el, 'sound', new File([new Uint8Array([1, 2, 3])], 'son.m4a', { type: 'audio/mp4' }));
    await flush(() => soundDoorBadge(el) !== null);
    expect(described()).toBe('Son posé');
  });
});

describe('le carrousel d’effets monte comme les plaques et répond au doigt', () => {
  const seededImage = () => {
    const drafts = createStudioDraftStore(null);
    drafts.set(VIEWER_ID, onePageSnapshot({ texts: [], visibility: 'FRIENDS', background: { postMediaId: 'pm-bg', fileUrl: '2026/09/u/bg.jpg', mediaType: 'image', aspectRatio: 9 / 16 } }));
    return harness({ drafts });
  };

  test('la plaque monte, son ✕ est un bouton du kit, chaque vignette s’enfonce à l’appui', async () => {
    const el = mount(seededImage().deps, 'POST');
    await flush(() => el.querySelector('[data-story-option="effect:visual"]') !== null);
    click(el.querySelector('[data-story-option="effect:visual"]'));
    await flush(() => el.querySelector('[data-story-effect-carousel="visual"]') !== null);
    expect(classes(el.querySelector('[data-story-effect-carousel]'))).toContain('studio-plaque-rise');
    const close = el.querySelector('[data-story-effect-close]');
    expect(close?.classList.contains('kit-btn') === true || close?.querySelector('.kit-btn') !== null).toBe(true);
    expect(classes(close)).toContain('btn-press');
    const tiles = [...el.querySelectorAll('[data-story-visual-effects] [data-story-option]')];
    expect(tiles.length).toBeGreaterThan(1);
    for (const tile of tiles) expect(classes(tile)).toContain('btn-press');
    click(close);
    expect(el.querySelector('[data-story-effect-carousel]')).toBeNull();
  });
});

describe('un outil qui s’ouvre ne déplace pas la scène', () => {
  test('ouvrir puis fermer l’édition d’un texte laisse la rangée du socle dans le flux, en fondu', async () => {
    const el = mount(harness({}).deps);
    typeText(el, 'Bonjour');
    const row = () => el.querySelector('[data-story-socle-row]');
    expect(row()).not.toBeNull();
    expect(row()?.getAttribute('data-studio-chrome')).toBe('hidden');
    expect(classes(row())).not.toContain('hidden');
    expect(row()?.hasAttribute('inert')).toBe(true);
    click(el.querySelector('[data-story-option="edit:exit"]'));
    expect(row()?.getAttribute('data-studio-chrome')).toBe('shown');
    expect(classes(row())).not.toContain('hidden');
  });

  test('la carte du socle qui parle cède en fondu à l’outil, sans basculer hors du flux', () => {
    const el = mount(harness({}).deps, 'REEL');
    const card = () => el.querySelector('[data-story-studio-socle-card]');
    expect(card()?.getAttribute('data-studio-chrome')).toBe('shown');
    typeText(el, 'Bonjour');
    expect(card()).not.toBeNull();
    expect(card()?.getAttribute('data-studio-chrome')).toBe('hidden');
    expect(card()?.closest('.sr-only')).toBeNull();
  });
});

describe('une publication restaurée repart sans rebond ni secousse', () => {
  const goOnline = () => {
    Object.defineProperty(window.navigator, 'onLine', { value: true, configurable: true });
    window.dispatchEvent(new Event('online'));
  };

  test('armée hors ligne puis la page rouverte : ni l’ouverture ni le départ au retour du réseau ne font rebondir Publier', async () => {
    const stores = { drafts: createStudioDraftStore(null), outbox: createStudioOutbox(memoryDeviceRecords()) };
    Object.defineProperty(window.navigator, 'onLine', { value: false, configurable: true });
    const first = mount(harness(stores).deps, 'POST');
    typeText(first, 'Écrit dans le métro');
    click(publishButton(first));
    await flush();
    unmountAll();

    const after = harness(stores);
    const el = mount(after.deps, 'POST');
    await flush(() => el.querySelector('[data-studio-pending]') !== null);
    await flush();
    expect(capsuleRebounds(el)).toBe(false);

    act(() => goOnline());
    await flush(() => after.posts.length === 1);
    expect(capsuleRebounds(el)).toBe(false);
  });
});
