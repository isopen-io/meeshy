import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useState } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelLink } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import type { PendingMark } from '@/lib/send/attachments';
import { installHapticsDriver } from '@/lib/view/haptics';
import { openModalLayer } from '@/lib/view/modal-layers';
import { createActMounter } from '@/test-support/act-mount';
import { createFakeIntersectionObservers } from '@/test-support/fake-intersection-observer';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { stubGlobal } from '@/test-support/global-patch';
import { CODE, FOLDER_CODE, kernelBench, secretFile, settle, type KernelBench } from '@/test-support/kernel-bench';
import { keepMessage } from '@/test-support/kernel-kept-bench';

import KernelPage from './composer-kernel-page';
import { CodeEntry } from './kernel/kernel-code-entry';
import { KernelTextProvider } from './kernel/kernel-parts';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

async function page(attached: readonly string[] = [], folderCode?: string, zone: HTMLElement | null = null, keep: ((bench: Pick<KernelBench, 'gateway' | 'vault'>) => Promise<unknown>) | null = null) {
  const bench = await kernelBench();
  const maker = bench.another();
  await maker.create(CODE, 'alphanumeric');
  await maker.library.add(secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg', text: 'sable' }));
  await maker.library.add(secretFile({ name: 'mer.jpg', mimeType: 'image/jpeg', text: 'vague' }));
  await maker.library.add(secretFile({ name: 'page.html', mimeType: 'text/html', text: '<script>' }));
  await keep?.({ gateway: bench.gateway, vault: maker });
  if (folderCode !== undefined) await maker.setOwnCode(folderCode, 'DOCUMENT');
  await maker.leave();
  let heard = (): void => undefined;
  let who = 'u:lea';
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => who, watchIdentity: (listener) => { heard = listener; return () => undefined; }, watchState: () => () => undefined, document, window });
  const joined: { readonly name: string; readonly type: string; readonly text: string; readonly mark: PendingMark }[] = [];
  const seen = { left: [] as string[], exits: 0, opened: [] as unknown[] };
  const host = await mounter.mount(
    <KernelTextProvider value={kernelTextOf('fr')}>
      <KernelPage
        session={session}
        names={['lea']}
        sendPasswordLink={async () => true}
        attached={attached}
        zone={zone}
        linkReader={{ card: async () => ({ state: 'shown', title: 'Léa Martin', excerpt: 'Au port', picture: null, ends: null }), picture: async () => null }}
        onJoin={(files, markOf) => void Promise.all(files.map(async (file) => ({ name: file.name, type: file.type, text: await file.text(), mark: markOf(file) }))).then((list) => joined.push(...list))}
        onLeave={(key) => void seen.left.push(key)}
        onExit={() => void (seen.exits += 1)}
        chats={{ answer: async () => 'reachable' }}
        onOpenConversation={(place) => void seen.opened.push([place, bench.vault.store.getState().phase.kind])}
      />
    </KernelTextProvider>,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const press = async (selector: string): Promise<void> => {
    await until(selector, () => host.querySelector(selector) !== null);
    await act(async () => host.querySelector<HTMLElement>(selector)?.click());
  };
  const open = async (code = CODE): Promise<void> => {
    await until('le code', () => host.querySelector('[data-kernel-code-form] input') !== null);
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  const phase = (): string => bench.vault.store.getState().phase.kind;
  const become = (next: string): Promise<void> => act(async () => { who = next; heard(); });
  return { bench, session, host, joined, seen, until, press, open, phase, become };
}

const tile = (name: string): string => `[aria-label="${name}"]`;

describe('l’onglet My Kernel du panneau d’ajout (#24421)', () => {
  test('avant le code, rien ne transparaît : ni nombre, ni nom, ni vignette', async () => {
    const s = await page();
    await s.until('la porte', () => s.host.querySelector('[data-kernel-code-form]') !== null);
    expect(s.host.querySelector('[data-kernel-entry], [data-kernel-tab], img')).toBeNull();
    expect(s.host.textContent).not.toMatch(/plage|mer\.jpg|\b[23]\b/);
  });

  test('le coffre, fermé au-dessus du code, s’ouvre sur ce qu’on choisit sans rien retenir (#26437)', async () => {
    const s = await page();
    const door = (): string | undefined => s.host.querySelector<HTMLElement>('[data-kernel-vault]')?.dataset.kernelVault;
    await s.until('le coffre fermé', () => door() === 'closed');
    await s.open();
    await s.until('une pièce', () => s.host.querySelector(tile('plage.jpg')) !== null);
    expect(door()).toBe('opening');
    await s.until('la porte s’est effacée', () => door() === undefined);
  });

  test('on choisit, l’avertissement précède « Joindre », et chaque pièce porte sa source et son interdit de disque', async () => {
    const s = await page();
    await s.open();
    await s.press(tile('plage.jpg'));
    await s.press(tile('mer.jpg'));
    const bar = s.host.querySelector('[data-kernel-export]');
    expect(bar?.textContent).toContain('La copie sort du Kernel : elle n’est plus protégée. Le serveur Meeshy pourra la lire.');
    expect(bar?.textContent).toContain('Joindre (2)');
    expect(s.joined).toEqual([]);
    const [, sea] = [...s.bench.gateway.items.values()];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    s.bench.gateway.answer(`/api/v1/me/kernel/items/${sea?.id}/parts/0`, async () => {
      await held;
      return { status: 200, body: sea?.parts.get(0) ?? new Uint8Array() };
    });
    await s.press('[data-kernel-action="export"]');
    const staged = (): string => [...s.host.querySelectorAll('[data-kernel-staged]')].map(({ textContent }) => textContent?.replace(/\s/g, '')).join(' ');
    await s.until('la première prête, la seconde en route', () => staged() === 'plage.jpg100% mer.jpg0%');
    release();
    await s.until('deux pièces', () => s.joined.length === 2);
    expect(s.joined.map(({ name, type, text, mark }) => [name, type, text, mark.memoryOnly, mark.sourceKey?.startsWith('kernel:')])).toEqual([
      ['plage.jpg', 'image/jpeg', 'sable', true, true],
      ['mer.jpg', 'image/jpeg', 'vague', true, true],
    ]);
    expect(s.host.querySelector('[data-kernel-export]')).toBeNull();
  });

  test('un lien gardé se lit ici : il ne s’ouvre pas, ne se joint pas, ne se retire pas (#26059)', async () => {
    const { FakeIntersectionObserver, emitAll } = createFakeIntersectionObservers();
    const restore = stubGlobal(globalThis, 'IntersectionObserver', FakeIntersectionObserver);
    try {
      const s = await page([], undefined, null, ({ vault }) => vault.library.add(kernelLink({ kind: 'post', id: 'p1', type: 'POST' }, 'titre gardé')));
      await s.open();
      await s.press('[data-kernel-tab="PUBLICATIONS"]');
      await s.until('sa carte', () => s.host.querySelector('[data-kernel-link]') !== null);
      await act(async () => emitAll(1));
      await s.until('sa carte, lue', () => s.host.querySelector('[data-kernel-link="shown"]') !== null);
      const card = s.host.querySelector('[data-kernel-link="shown"]');
      expect([card?.tagName, card?.textContent?.includes('Léa Martin')]).toEqual(['DIV', true]);
      await s.press('[data-kernel-link="shown"]');
      expect(s.host.querySelector('[data-kernel-export]')).toBeNull();
    } finally {
      restore();
    }
  });

  test('un message gardé se lit ici sans se joindre ni se supprimer, et on revient au choix en cours (#26081)', async () => {
    const s = await page([], undefined, null, async (kernel) => {
      await keepMessage(kernel, { text: { content: 'Hello', language: 'en', translations: [] } });
      await keepMessage(kernel, {}, [], 9);
    });
    await s.open();
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.until('les deux lignes', () => s.host.querySelectorAll('[data-kernel-entry]').length === 2);
    expect([...s.host.querySelectorAll('[data-kernel-entry]')].map(({ tagName }) => tagName)).toEqual(['BUTTON', 'DIV']);
    await s.press('[data-kernel-entry]');
    await s.until('le message', () => s.host.querySelector('[data-kernel-kept-text]')?.textContent === 'Hello');
    expect(s.host.querySelector('[data-kernel-action="delete-shown"], [data-kernel-export]')).toBeNull();
    await s.press('[data-kernel-action="close-viewer"]');
    await s.until('la liste', () => s.host.querySelectorAll('[data-kernel-entry]').length === 2);
    expect(document.activeElement).toBe(s.host.querySelector('[data-kernel-pick]'));
  });

  test('rien de gardé : les trois étages ont leur puce, et chacun dit comment y garder quelque chose (#26081)', async () => {
    const s = await page();
    await s.open();
    await s.press('[data-kernel-tab="PUBLICATIONS"]');
    await s.until('la phrase des publications', () => (s.host.textContent ?? '').includes('« Ajouter au Kernel » sur une publication ou une story garde son lien ici'));
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.until('la phrase des messages', () => (s.host.textContent ?? '').includes('Appuie longuement sur un message pour le garder ici'));
  });

  test('d’un message gardé à sa conversation : le Kernel est refermé quand elle s’ouvre (#26055)', async () => {
    const s = await page([], undefined, null, (kernel) => keepMessage(kernel, { text: { content: 'Hello', language: 'en', translations: [] } }));
    await s.open();
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.press('[data-kernel-entry]');
    await s.press('[data-kernel-action="open-conversation"]');
    await s.until('la conversation', () => s.seen.opened.length > 0);
    expect(s.seen.opened).toEqual([[{ conversationId: 'c-awa', messageId: 'm-1' }, 'loading']]);
  });

  test('le pavé ne compte que ses propres frappes, et prend le focus en paraissant', async () => {
    const draft = document.body.appendChild(document.createElement('textarea'));
    draft.focus();
    const digits = await mounter.mount(<KernelTextProvider value={kernelTextOf('fr')}><CodeEntry kind="digits" label="Code" onSubmit={() => undefined} /></KernelTextProvider>);
    const dots = (): string | null | undefined => digits.querySelector('[data-kernel-dots]')?.getAttribute('data-kernel-dots');
    const type = (target: EventTarget, init: KeyboardEventInit = {}) => act(async () => void target.dispatchEvent(new KeyboardEvent('keydown', { key: '1', bubbles: true, ...init })));
    const pad = digits.querySelector('[role="group"]');
    if (pad === null) throw new Error('attendu');
    expect(document.activeElement).toBe(pad);
    draft.remove();
    await type(pad);
    await type(pad, { repeat: true });
    expect(dots()).toBe('1');
    const elsewhere = document.body.appendChild(document.createElement('button'));
    elsewhere.focus();
    await type(elsewhere);
    expect(dots()).toBe('1');
    elsewhere.remove();
    const release = openModalLayer();
    await type(document.body);
    expect(dots()).toBe('1');
    release();
    await type(document.body);
    expect(dots()).toBe('2');
  });

  test('chaque touche et le refus se sentent, là où l’appareil vibre (#23089)', async () => {
    const cues: string[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    try {
      const Entry = () => {
        const [refusals, setRefusals] = useState(0);
        return <CodeEntry kind="digits" label="Code" refusals={refusals} onSubmit={() => (cues.push('parti'), setRefusals(refusals + 1))} />;
      };
      const root = await mounter.mount(<KernelTextProvider value={kernelTextOf('fr')}><Entry /></KernelTextProvider>);
      for (const digit of '123456') await act(async () => root.querySelector<HTMLElement>(`[data-kernel-key="${digit}"]`)?.click());
      expect(root.querySelector('.kernel-wave')).not.toBeNull();
      const keys = Array.from({ length: 6 }, () => 'light');
      expect(cues).toEqual(keys);
      await act(() => settle(260));
      expect(cues).toEqual([...keys, 'parti', 'warning']);
    } finally {
      installHapticsDriver(null);
    }
  });

  test('un code à lettres prend aussi le focus : il ne s’écrit jamais dans le brouillon', async () => {
    const draft = document.body.appendChild(document.createElement('textarea'));
    draft.focus();
    const s = await page();
    await s.until('le champ', () => s.host.querySelector('[data-kernel-code-form] input') !== null);
    expect(document.activeElement).toBe(s.host.querySelector('[data-kernel-code-form] input'));
    draft.remove();
  });

  test('changer d’onglet pendant la préparation l’annule : rien n’est joint après coup', async () => {
    const s = await page();
    await s.open();
    await s.press(tile('plage.jpg'));
    const [beach] = [...s.bench.gateway.items.values()];
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    s.bench.gateway.answer(`/api/v1/me/kernel/items/${beach?.id}/parts/0`, async () => {
      await held;
      return { status: 200, body: beach?.parts.get(0) ?? new Uint8Array() };
    });
    await s.press('[data-kernel-action="export"]');
    await s.press('[data-kernel-tab="IMAGE"]');
    release();
    await act(() => settle(30));
    expect(s.joined).toEqual([]);
    s.bench.gateway.restore();
    await s.press(tile('mer.jpg'));
    await s.press('[data-kernel-action="export"]');
    await s.until('la seule pièce choisie ensuite', () => s.joined.length === 1);
    expect(s.joined.map(({ name }) => name)).toEqual(['mer.jpg']);
  });

  test('chaque pièce retenue porte son rang d’envoi, après celles déjà jointes (#24423)', async () => {
    const s = await page(['scene:s1']);
    await s.open();
    const ranks = () => ['plage.jpg', 'mer.jpg'].map((name) => s.host.querySelector(`${tile(name)} [data-kernel-rank]`)?.textContent ?? null);
    await s.press(tile('mer.jpg'));
    await s.press(tile('plage.jpg'));
    expect(ranks()).toEqual(['3', '2']);
    const described = document.getElementById(s.host.querySelector(tile('mer.jpg'))?.getAttribute('aria-describedby') ?? '');
    expect(described?.textContent).toBe('numéro 2');
    await s.press(tile('mer.jpg'));
    expect(ranks()).toEqual(['2', null]);
  });

  test('dans le composeur, les pièces et leur pourcentage paraissent dans la zone d’envoi, et la quittent au verrouillage', async () => {
    const zone = document.body.appendChild(document.createElement('div'));
    const s = await page([], undefined, zone);
    await s.open();
    await s.press(tile('plage.jpg'));
    const [beach] = [...s.bench.gateway.items.values()];
    s.bench.gateway.answer(`/api/v1/me/kernel/items/${beach?.id}/parts/0`, () => new Promise(() => undefined));
    await s.press('[data-kernel-action="export"]');
    await s.until('le pourcentage', () => zone.textContent?.replace(/\s/g, '') === 'plage.jpg0%');
    expect(s.host.querySelector('[data-kernel-staged]')).toBeNull();
    await act(async () => s.bench.vault.lock());
    expect(zone.innerHTML).toBe('');
    zone.remove();
  });

  test('le coffre ouvert reprend le focus que son code a emporté, jamais celui du brouillon', async () => {
    const s = await page();
    await s.open();
    await s.until('les vignettes', () => s.host.querySelector(tile('plage.jpg')) !== null);
    expect(document.activeElement).toBe(s.host.querySelector('[data-kernel-pick]'));
    await mounter.unmountAll();
    const draft = document.body.appendChild(document.createElement('textarea'));
    const other = await page();
    await other.until('la porte', () => other.host.querySelector('[data-kernel-code-form] input') !== null);
    draft.focus();
    await other.open();
    await other.until('les vignettes', () => other.host.querySelector(tile('plage.jpg')) !== null);
    expect(document.activeElement).toBe(draft);
    draft.remove();
  });

  test('le code d’un dossier, puis « Joindre », rendent le focus à la liste', async () => {
    const s = await page([], FOLDER_CODE);
    await s.open();
    const isOnList = (): boolean => document.activeElement !== null && document.activeElement === s.host.querySelector('[data-kernel-pick]');
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-action="code-kind"]');
    await s.until('le champ', () => s.host.querySelector('[data-kernel-code-form] input') !== null);
    s.host.querySelector<HTMLElement>('[data-kernel-code-form] input')?.focus();
    await s.open(FOLDER_CODE);
    await s.until('le document', () => s.host.querySelector('[data-kernel-entry]') !== null);
    expect(isOnList()).toBe(true);
    await s.press('[data-kernel-entry]');
    const join = s.host.querySelector<HTMLElement>('[data-kernel-action="export"]');
    join?.focus();
    expect(document.activeElement).toBe(join);
    await s.press('[data-kernel-action="export"]');
    await s.until('la pièce', () => s.joined.length === 1);
    expect(isOnList()).toBe(true);
  });

  test('ce qu’un lot arrêté n’a pas gardé se propose aussi ici, sur sa propre ligne', async () => {
    const s = await page();
    await s.open();
    await s.until('les vignettes', () => s.host.querySelector(tile('plage.jpg')) !== null);
    await act(async () => s.session.leftover.put([{ id: 'm2', name: 'mer.mp4', category: 'IMAGE', read: async () => 'offline' }]));
    const notice = s.host.querySelector('[data-kernel-leftover]');
    expect(notice?.textContent).toContain('1 élément n’a pas été gardé');
    expect(notice?.querySelector('span')?.className).toContain('basis-full');
  });

  test('une liste lue à moitié garde ce qu’elle montre et dit la panne', async () => {
    const s = await page();
    await s.open();
    await s.until('les vignettes', () => s.host.querySelector(tile('plage.jpg')) !== null);
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await act(() => s.bench.vault.library.loadEntries('VIDEO'));
    await act(() => s.bench.vault.library.loadEntries('IMAGE'));
    expect([s.host.querySelector(tile('plage.jpg')) === null, s.host.querySelector('[data-load-problem]') === null]).toEqual([false, false]);
  });

  test('un document actif part comme un fichier quelconque', async () => {
    const s = await page();
    await s.open();
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-entry]');
    await s.press('[data-kernel-action="export"]');
    await s.until('la pièce', () => s.joined.length === 1);
    expect([s.joined[0]?.name, s.joined[0]?.type]).toEqual(['page.html', 'application/octet-stream']);
  });

  test('un dossier à code propre demande le sien', async () => {
    const s = await page([], FOLDER_CODE);
    await s.open();
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.until('sa porte', () => s.host.textContent?.includes('Saisis le code du dossier') === true);
    expect(s.host.querySelector('[data-kernel-entry]')).toBeNull();
  });

  test('quitter l’onglet verrouille tout et oublie ce qui était déchiffré', async () => {
    const s = await page();
    await s.open();
    await s.until('les vignettes', () => s.host.querySelector(tile('plage.jpg')) !== null);
    await mounter.unmountAll();
    await settle(20);
    expect(s.phase()).not.toBe('open');
    expect(s.bench.vault.store.getState().library.entries).toEqual({});
    expect(s.bench.gateway.sessions.size).toBe(0);
  });

  test('une lecture refusée le dit, et rien n’est joint', async () => {
    const s = await page();
    await s.open();
    await s.press(tile('plage.jpg'));
    [...s.bench.gateway.items.keys()].forEach((id) => s.bench.gateway.answer(`/api/v1/me/kernel/items/${id}/parts/0`, () => s.bench.gateway.refuse(502, 'BAD_GATEWAY')));
    await s.press('[data-kernel-action="export"]');
    await s.until('l’alerte', () => s.host.querySelector('[role="alert"]') !== null);
    expect(s.joined).toEqual([]);
  });

  test('une liste qui ne se charge pas se dit et se reprend : jamais un coffre vide, ni un anneau sans fin', async () => {
    const s = await page();
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await s.open();
    await s.until('la panne', () => s.host.querySelector('[data-load-problem]') !== null);
    expect(s.host.textContent).not.toContain('Rien ici');
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.until('la panne du dossier', () => s.host.querySelector('[data-load-problem]') !== null);
    expect(s.host.querySelector('[role="progressbar"]')).toBeNull();
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="load-retry"]');
    await s.until('le document', () => s.host.querySelector('[data-kernel-entry]') !== null);
    expect(s.host.querySelector('[data-load-problem]')).toBeNull();
  });

  test('démonté, l’onglet ne laisse aucune adresse de contenu, zone d’envoi comprise', async () => {
    const live = new Set<string>();
    const { createObjectURL, revokeObjectURL } = URL;
    const rendreCreation = stubGlobal(URL, 'createObjectURL', (source: Blob) => {
      const url = createObjectURL.call(URL, source);
      live.add(url);
      return url;
    });
    const rendreRetrait = stubGlobal(URL, 'revokeObjectURL', (url: string) => {
      live.delete(url);
      revokeObjectURL.call(URL, url);
    });
    const zone = document.body.appendChild(document.createElement('div'));
    try {
      const s = await page([], undefined, zone);
      await s.open();
      await s.press(tile('plage.jpg'));
      await s.until('la vignette mise en scène', () => zone.querySelector('[data-kernel-staged] img') !== null);
      expect(live.size).toBeGreaterThanOrEqual(2);
      await mounter.unmountAll();
      expect([live.size, zone.innerHTML]).toEqual([0, '']);
    } finally {
      zone.remove();
      rendreRetrait();
      rendreCreation();
    }
  });

  test('un autre compte sort de l’onglet', async () => {
    const s = await page();
    await s.open();
    await s.until('les vignettes', () => s.host.querySelector(tile('plage.jpg')) !== null);
    await s.become('u:tom');
    expect(s.seen.exits).toBe(1);
  });
});
