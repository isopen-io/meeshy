import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelLink, type KernelIncoming } from '@/lib/kernel/kernel-incoming';
import { createKernelKeepRun, type KernelKeepEnd, type KernelKeepItem } from '@/lib/kernel/kernel-keep-run';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { KernelProblem } from '@/lib/kernel/kernel-laws';
import { KernelRefused } from '@/lib/kernel/kernel-refusal';
import { createKernelSession, type KernelSession } from '@/lib/kernel/kernel-session';
import type { KernelFolder } from '@/lib/kernel/kernel-wire';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, secretFile, settle } from '@/test-support/kernel-bench';

import { keepEndPill } from './kernel-keep-door';
import { KernelLeftoverNotice } from './kernel-leftover-notice';
import { KernelTextProvider } from './kernel-parts';
import { KernelKeepSheet } from './kernel-keep-sheet';

const mounter = createActMounter();
beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await loadKernelCatalog('fr');
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

type Read = (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;

async function sheet(read: Read, prepare: (bench: Awaited<ReturnType<typeof kernelBench>>, session: Pick<KernelSession, 'leftover'>) => Promise<unknown> = async ({ another }) => {
  const maker = another();
  await maker.create(CODE, 'alphanumeric');
  await maker.leave();
}, initially = 'u:lea', more: readonly KernelKeepItem[] = [], language: 'fr' | 'ar' = 'fr', keptBefore: readonly KernelFolder[] = [], only?: KernelKeepItem) {
  const bench = await kernelBench();
  let who = initially;
  let heard = (): void => undefined;
  const session = createKernelSession({
    createVault: () => bench.vault,
    identity: () => who,
    watchIdentity: (listener) => {
      heard = listener;
      return () => undefined;
    },
    watchState: () => () => undefined,
    document,
    window,
  });
  await prepare(bench, session);
  const seen = { closed: 0, opened: 0, ends: [] as KernelKeepEnd[] };
  const items = only === undefined ? [{ id: 'm1', name: 'plage.jpg', category: 'IMAGE' as const, read }, ...more] : [only];
  const host = await mounter.mount(
    <KernelKeepSheet
      session={session}
      owner="u:lea"
      items={items}
      onEnd={(end) => void seen.ends.push(end)}
      keptBefore={keptBefore}
      text={kernelTextOf(language)}
      names={['lea']}
      sendPasswordLink={async () => true}
      onClose={() => {
        seen.closed += 1;
      }}
      onOpenKernel={() => {
        seen.opened += 1;
      }}
    />,
  );
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const shows = (selector: string): Promise<void> => until(selector, () => host.querySelector(selector) !== null);
  const says = (words: string): Promise<void> => until(words, () => host.textContent?.includes(words) === true);
  const press = async (selector: string): Promise<void> => {
    await shows(selector);
    await act(async () => host.querySelector<HTMLElement>(selector)?.click());
  };
  const typeCode = async (code: string): Promise<void> => {
    await shows('[data-kernel-code-form] input');
    mounter.type(host, '[data-kernel-code-form] input', code);
    await act(async () => host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  const become = (next: string): Promise<void> =>
    act(async () => {
      who = next;
      heard();
    });
  return { bench, host, session, seen, until, shows, says, press, typeCode, become };
}

const photo = (): KernelIncoming => secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg', text: 'sable' });
const listingsOf = (paths: readonly string[]): number => paths.filter((path) => path.startsWith('GET /items?')).length;

describe('« Ajouter au Kernel » (#22603)', () => {
  test('le code, puis le média se range et la feuille dit où', async () => {
    const s = await sheet(async () => photo());
    await s.says('plage.jpg');
    await s.typeCode(CODE);
    await s.says('Gardé dans Images');
    expect(s.bench.gateway.items.size).toBe(1);
    await s.press('[data-kernel-action="keep-open"]');
    expect(s.seen.opened).toBe(1);
  });

  test('le coffre est fermé au-dessus du code, et entrouvert pendant l’ajout (#26437)', async () => {
    let read = (): void => undefined;
    const arrived = new Promise<void>((resolve) => (read = resolve));
    const s = await sheet(async () => arrived.then(photo));
    const door = (): HTMLElement | null => s.host.querySelector('[data-kernel-vault]');
    await s.shows('[data-kernel-code-form]');
    expect(door()?.dataset.kernelVault).toBe('closed');
    await s.typeCode(CODE);
    await s.until('la porte entrouverte', () => door()?.dataset.kernelVault === 'opening');
    expect(door()?.style.getPropertyValue('--openness')).toBe('0.18');
    read();
    await s.says('Gardé dans Images');
    expect(door()).toBeNull();
  });

  test('un média illisible le dit, « Réessayer » le relit', async () => {
    let turn = 0;
    const s = await sheet(async () => (turn++ === 0 ? 'offline' : photo()));
    await s.typeCode(CODE);
    await s.says('Pas de connexion');
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Gardé dans Images');
  });

  test('un envoi refusé se reprend avec le MÊME élément : jamais deux fois', async () => {
    let reads = 0;
    const s = await sheet(async () => { reads += 1; return photo(); });
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(409, 'KERNEL_QUOTA_EXCEEDED'));
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Gardé dans Images');
    expect([reads, s.bench.gateway.items.size]).toEqual([1, 1]);
  });

  test('un dossier à code propre demande le sien', async () => {
    const s = await sheet(async () => photo(), async ({ another }) => {
      const maker = another();
      await maker.create(CODE, 'alphanumeric');
      await maker.setOwnCode(FOLDER_CODE, 'IMAGE');
      await maker.leave();
    });
    await s.typeCode(CODE);
    await s.says('Saisis le code du dossier Images');
    await s.press('[data-kernel-action="code-kind"]');
    await s.typeCode(FOLDER_CODE);
    await s.says('Gardé dans Images');
  });

  test('fermer avant la fin n’envoie rien : la clé s’efface, la file reste vide', async () => {
    const incoming = photo();
    const s = await sheet(async () => incoming);
    await s.says('plage.jpg');
    await act(async () => settle(10));
    await mounter.unmountAll();
    expect(incoming.itemKey()).toBeNull();
    expect(s.session.adding.store.getState()).toEqual([]);
    expect(s.bench.gateway.items.size).toBe(0);
  });

  test('un autre compte ferme la feuille, et rien ne se range', async () => {
    const incoming = photo();
    const s = await sheet(async () => incoming);
    await act(async () => settle(10));
    await s.typeCode(CODE);
    await s.become('u:tom');
    expect(s.seen.closed).toBe(1);
    await mounter.unmountAll();
    expect(incoming.itemKey()).toBeNull();
    expect(s.host.textContent).not.toContain('Gardé');
  });

  test('le compte a changé avant l’ouverture : la feuille se ferme aussitôt, sans rien lire ni ranger', async () => {
    let reads = 0;
    const s = await sheet(async () => { reads += 1; return photo(); }, undefined, 'u:tom');
    expect([s.seen.closed, reads, s.bench.gateway.items.size]).toEqual([1, 0, 0]);
  });

  test('fermer annule le téléchargement en cours', async () => {
    let signal: AbortSignal | undefined;
    await sheet((given) => { signal = given; return new Promise(() => undefined); });
    expect(signal?.aborted).toBe(false);
    await mounter.unmountAll();
    expect(signal?.aborted).toBe(true);
  });

  const second = (read: Read = async () => secretFile({ name: 'mer.mp4', mimeType: 'video/mp4', text: 'vague' })): readonly KernelKeepItem[] => [{ id: 'm2', name: 'mer.mp4', category: 'IMAGE' as const, read }];

  test('un lot ne se dit qu’une fois (#24422)', async () => {
    const s = await sheet(async () => photo(), undefined, 'u:lea', second());
    await s.typeCode(CODE);
    await s.says('2 médias gardés dans le Kernel');
    expect([...s.bench.gateway.items.values()].map(({ json }) => json.category)).toEqual(['IMAGE', 'VIDEO']);
  });

  const lines = (host: HTMLElement): readonly HTMLElement[] => [...host.querySelectorAll<HTMLElement>('[data-kernel-keep-line]')];
  const isBefore = (first: Element | null, then: Element | null | undefined): boolean => first !== null && then instanceof Element && (first.compareDocumentPosition(then) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  /** Ce que le lecteur d'écran dit de la feuille en l'ouvrant, avant le code. */
  const announced = (host: HTMLElement): string | undefined => host.ownerDocument.getElementById(host.querySelector('dialog')?.getAttribute('aria-describedby') ?? '')?.textContent?.trim();

  const reel: KernelLinkTarget = { kind: 'post', id: 'p1', type: 'REEL' };
  const linkSheet = (target: KernelLinkTarget, title: string, prepare?: Parameters<typeof sheet>[1]) =>
    sheet(async () => photo(), prepare, 'u:lea', [], 'fr', [], { id: `link:${target.kind}:${target.id}`, name: title, category: 'KEPT', link: target, read: async () => kernelLink(target, title) });

  test('une publication se garde par son lien : la feuille le dit avant le code, puis le confirme (#26059)', async () => {
    const s = await linkSheet(reel, 'Le port de Douala');
    await s.shows('[data-kernel-code-form]');
    const [line] = lines(s.host);
    expect(line?.textContent).toContain('Le port de Douala');
    expect(line?.textContent).toContain('Publications');
    expect(line?.textContent).toContain('Un lien privé, pas une copie.');
    expect(announced(s.host)).toContain('Se range dans Publications.');
    await s.typeCode(CODE);
    await s.says('Lien gardé dans le Kernel');
    expect([...s.bench.gateway.items.values()].map(({ json }) => json.category)).toEqual(['KEPT']);
  });

  test('un lien déjà là le dit, et rien n’est gardé deux fois (#26059)', async () => {
    const community: KernelLinkTarget = { kind: 'community', id: 'c1' };
    const s = await linkSheet(community, 'Photographes', async ({ another }) => {
      const maker = another();
      await maker.create(CODE, 'alphanumeric');
      await maker.library.add(kernelLink(community, 'Photographes'));
      await maker.leave();
    });
    await s.shows('[data-kernel-code-form]');
    expect(lines(s.host)[0]?.textContent).toContain('Communautés');
    await s.typeCode(CODE);
    await s.says('Déjà dans ton Kernel');
    expect(s.host.textContent).not.toContain('Lien gardé');
    expect(s.bench.gateway.items.size).toBe(1);
  });

  test('la fin d’un lien parti sans sa feuille se dit comme un lien (#26059)', () => {
    const text = kernelTextOf('fr');
    const end: KernelKeepEnd = { reason: 'kept', kept: ['KEPT'], rest: [] };
    expect(keepEndPill(end, text, () => undefined)).toMatchObject({ kind: 'success', message: 'Lien gardé dans le Kernel' });
    expect(keepEndPill({ ...end, kept: [], already: 1 }, text, () => undefined)).toMatchObject({ kind: 'success', message: 'Déjà dans ton Kernel' });
  });

  const madeWith = (...texts: readonly string[]): Parameters<typeof sheet>[1] => async ({ another }) => {
    const maker = another();
    await maker.create(CODE, 'alphanumeric');
    for (const text of texts) await maker.library.add(secretFile({ name: `${text}.jpg`, mimeType: 'image/jpeg', text }));
    await maker.leave();
  };
  const picture = (id: string, text: string): KernelKeepItem => ({ id, name: `${id}.jpg`, category: 'IMAGE', read: async () => secretFile({ name: `${id}.jpg`, mimeType: 'image/jpeg', text }) });

  test('une photo déjà là, sous un autre nom : la feuille le dit, et n’en ajoute pas (#26489)', async () => {
    const s = await sheet(async () => photo(), madeWith('sable'));
    await s.typeCode(CODE);
    await s.says('Déjà dans ton Kernel');
    expect(s.host.querySelector('[role="status"]')?.textContent).toContain('Déjà dans ton Kernel');
    expect(s.host.textContent).toContain('plage.jpg');
    expect(s.host.textContent).not.toContain('Gardé');
    expect(s.bench.gateway.items.size).toBe(1);
  });

  test('un lot avec un jumeau et un déjà gardé : seuls les nouveaux se rangent, la fin compte les deux (#26489)', async () => {
    const s = await sheet(async () => photo(), madeWith('port'), 'u:lea', [picture('m2', 'port'), picture('m3', 'sable'), picture('m4', 'dune')]);
    await s.typeCode(CODE);
    await s.says('2 médias gardés dans le Kernel');
    expect(s.host.querySelector('[role="status"]')?.textContent).toContain('Déjà dans ton Kernel : 2');
    expect(s.bench.gateway.items.size).toBe(3);
  });

  test('un lot de quatre ne lit son dossier qu’une fois (#26631)', async () => {
    const s = await sheet(async () => photo(), madeWith('port'), 'u:lea', [picture('m2', 'port'), picture('m3', 'sable'), picture('m4', 'dune')]);
    const before = listingsOf(s.bench.gateway.paths());
    await s.typeCode(CODE);
    await s.says('2 médias gardés dans le Kernel');
    expect(listingsOf(s.bench.gateway.paths()) - before).toBe(1);
  });

  test('un lot dont tout était là : une seule phrase, sans compte (#26489)', async () => {
    const s = await sheet(async () => photo(), madeWith('sable', 'port'), 'u:lea', [picture('m2', 'port')]);
    await s.typeCode(CODE);
    await s.says('Déjà dans ton Kernel');
    expect(s.host.textContent).not.toMatch(/Déjà dans ton Kernel :|gardés/);
    expect(s.bench.gateway.items.size).toBe(2);
  });

  test('ce qui était déjà là compte dans l’avancée d’un lot arrêté (#26489)', async () => {
    const s = await sheet(async () => photo(), madeWith('sable'), 'u:lea', second(async () => 'offline'));
    await s.typeCode(CODE);
    await s.says('1 sur 2 déjà gardés');
    await mounter.unmountAll();
    expect(s.seen.ends.map(({ reason, kept, already }) => [reason, kept, already])).toEqual([['offline', [], 1]]);
    expect(pillOf(s.seen.ends[0])?.message).toBe('Pas de connexion. Réessaie une fois en ligne. 1 sur 2 déjà gardés');
  });

  /** Un lot dont le premier élément, « plage.jpg », est trouvé déjà là, et le dernier attend `arrive`. */
  const foundThenHeld = async (between: readonly KernelKeepItem[] = []) => {
    const late = heldBack();
    const s = await sheet(async () => photo(), madeWith('sable'), 'u:lea', [...between, ...late.items]);
    await s.typeCode(CODE);
    await s.says(`${between.length + 1} sur ${between.length + 2} déjà gardés`);
    return { ...s, arrive: late.arrive };
  };
  const status = (s: { readonly host: HTMLElement }): string => s.host.querySelector('[role="status"]')?.textContent ?? '';

  test('sorti du Kernel au milieu du lot, ce qui y était se cherche de nouveau avant de se redire (#26489)', async () => {
    const s = await foundThenHeld();
    await act(async () => s.bench.vault.lock());
    expect([s.host.querySelector('.kernel-keep-list [role="status"]')?.textContent, s.host.textContent?.includes('Déjà dans ton Kernel')]).toEqual(['2 médias', false]);
    await s.typeCode(CODE);
    s.arrive();
    await s.says('Déjà dans ton Kernel : 1');
    expect(status(s)).toContain('Gardé dans Vidéos');
    expect(s.bench.gateway.items.size).toBe(2);
  });

  test('sorti du Kernel, un élément trouvé puis retiré ailleurs se garde pour de bon (#26489)', async () => {
    const s = await foundThenHeld();
    await act(async () => s.bench.vault.lock());
    expect(s.session.leftover.claim([picture('m1', 'sable')]).items).toEqual([]);
    s.bench.gateway.items.clear();
    s.arrive();
    await s.until('le second lu', () => lines(s.host)[0]?.textContent?.includes('mer.mp4') === true);
    expect(lines(s.host).map((line) => [line.dataset.kernelKeepLine, line.querySelector('[data-kernel-keep-name]')?.textContent])).toEqual([['m2', 'mer.mp4'], ['m1', 'plage.jpg']]);
    await s.typeCode(CODE);
    await s.says('2 médias gardés dans le Kernel');
    expect(status(s)).not.toContain('Déjà dans ton Kernel');
    expect(s.bench.gateway.items.size).toBe(2);
  });

  test('la feuille fermée après le verrou : ce qui y était trouvé compte dans ce qui manque, et se reprend (#26489)', async () => {
    const s = await foundThenHeld([picture('m3', 'dune')]);
    await act(async () => s.bench.vault.lock());
    await mounter.unmountAll();
    expect(s.seen.ends.map(({ reason, kept, already, rest }) => [reason, kept, already, rest.map(({ id }) => id)])).toEqual([['locked', ['IMAGE'], 0, ['m1', 'm2']]]);
    expect(pillOf(s.seen.ends[0])?.message).toBe('Garde interrompue : tu es sorti du Kernel. 1 sur 3 déjà gardés');
    expect(left(s)).toEqual(['m1', 'm2']);
    s.arrive();
  });

  test('la feuille fermée après le verrou, rien d’autre de gardé : ce qui y était trouvé se redonne aussi (#26489)', async () => {
    const s = await foundThenHeld();
    await act(async () => s.bench.vault.lock());
    await mounter.unmountAll();
    expect(s.seen.ends.map(({ reason, kept, already, rest }) => [reason, kept, already, rest.map(({ id }) => id)])).toEqual([['locked', [], 0, ['m1', 'm2']]]);
    expect(left(s)).toEqual(['m1', 'm2']);
    s.arrive();
  });

  test('le premier élément en route dans un autre lot : la feuille nomme celui qu’elle a gardé (#26489)', async () => {
    const s = await sheet(async () => photo(), async (bench, session) => {
      await madeWith()?.(bench, session);
      session.leftover.claim([picture('m1', 'sable')]);
    }, 'u:lea', [picture('m2', 'dune')]);
    await s.typeCode(CODE);
    await s.says('Gardé dans Images');
    expect([status(s).includes('m2.jpg'), status(s).includes('plage.jpg'), s.bench.gateway.items.size]).toEqual([true, false, 1]);
  });

  test('verrouillé, un lot parti sans sa feuille ne compte plus ce qui était déjà là : il le redonne à reprendre (#26489)', async () => {
    const late = heldBack();
    const s = await sheet(async () => photo(), madeWith('sable'), 'u:lea', late.items);
    await s.typeCode(CODE);
    await s.says('1 sur 2 déjà gardés');
    await mounter.unmountAll();
    await act(async () => s.bench.vault.lock());
    expect(s.seen.ends.map(({ reason, kept, already, rest }) => [reason, kept, already, rest.map(({ id }) => id)])).toEqual([['locked', [], 0, ['m1', 'm2']]]);
    expect(pillOf(s.seen.ends[0])?.message).toBe('Garde interrompue : tu es sorti du Kernel. 0 sur 2 déjà gardés');
    expect(left(s)).toEqual(['m1', 'm2']);
    late.arrive();
  });

  test('sorti entre la réponse et son compte, « déjà » ne se dit qu’après une nouvelle recherche (#26489)', async () => {
    let exits = 0;
    const s = await sheet(async () => photo(), async (bench, session) => {
      await madeWith('sable')?.(bench, session);
      const { library } = bench.vault;
      const { add } = library;
      Object.assign(library, {
        add: async (...given: Parameters<typeof add>) => {
          const outcome = await add(...given);
          if (exits > 0) return outcome;
          exits += 1;
          bench.gateway.items.clear();
          bench.vault.lock();
          return outcome;
        },
      });
    });
    await s.typeCode(CODE);
    await s.until('sorti', () => exits === 1);
    await s.typeCode(CODE);
    await s.says('Gardé dans Images');
    expect(s.host.textContent).not.toContain('Déjà dans ton Kernel');
    expect(s.bench.gateway.items.size).toBe(1);
  });

  const queued = (s: Awaited<ReturnType<typeof sheet>>): string => s.session.adding.store.getState()[0]?.incoming.clientItemId ?? '';

  test('écarté à l’écran du Kernel après un échec, « Réessayer » le relit et le garde : jamais « Gardé » sans rien garder (#26489)', async () => {
    let reads = 0;
    const s = await sheet(async () => ((reads += 1), photo()));
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => Promise.reject(new KernelRefused({ kind: 'unreachable' })));
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    await act(async () => s.session.adding.discard(queued(s)));
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('Gardé dans Images');
    expect([reads, s.bench.gateway.items.size]).toEqual([2, 1]);
  });

  test('écarté de la file pendant qu’il part, il ne se dit pas gardé (#26489)', async () => {
    const s = await sheet(async () => photo());
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => new Promise(() => undefined));
    await s.typeCode(CODE);
    await s.until('en route', () => queued(s) !== '');
    await act(async () => s.session.adding.discard(queued(s)));
    await s.until('la feuille se ferme', () => s.seen.closed === 1);
    expect([s.host.textContent?.includes('Gardé'), s.bench.gateway.items.size]).toEqual([false, 0]);
  });

  test('le premier écarté de la file, le second gardé : la feuille nomme le second (#26489)', async () => {
    const s = await sheet(async () => photo(), undefined, 'u:lea', [picture('m2', 'dune')]);
    const { gateway } = s.bench;
    let answer = (): void => undefined;
    gateway.answer('/api/v1/me/kernel/items', () => {
      const listed = gateway.respond(gateway.seen.at(-1)!);
      return new Promise((done) => (answer = () => done(listed)));
    });
    await s.typeCode(CODE);
    await s.until('en route', () => queued(s) !== '');
    await act(async () => s.session.adding.discard(queued(s)));
    gateway.restore();
    answer();
    await s.says('Gardé dans Images');
    expect([status(s).includes('m2.jpg'), status(s).includes('plage.jpg'), s.bench.gateway.items.size]).toEqual([true, false, 1]);
  });

  test('la fin d’un lot parti sans sa feuille, dans les sept langues (#26489)', async () => {
    const languages = ['fr', 'en', 'es', 'de', 'it', 'pt', 'ar'] as const;
    await Promise.all(languages.map(loadKernelCatalog));
    const said = (kept: readonly KernelFolder[], already: number) => languages.map((language) => keepEndPill({ reason: 'kept', kept, already, rest: [] }, kernelTextOf(language), () => undefined).message);
    expect(said(['IMAGE'], 2)).toEqual([
      'Gardé dans Images · Déjà dans ton Kernel : 2',
      'Kept in Images · Already in your Kernel: 2',
      'Guardado en Imágenes · Ya en tu Kernel: 2',
      'Behalten in Bilder · Schon in deinem Kernel: 2',
      'Conservato in Immagini · Già nel tuo Kernel: 2',
      'Guardado em Imagens · Já no seu Kernel: 2',
      `${kernelTextOf('ar').say('kernel.keep.done', kernelTextOf('ar').say('kernel.category.image'))} · موجود بالفعل في Kernel: ${(2).toLocaleString('ar')}`,
    ]);
    expect(said([], 3)).toEqual(['Déjà dans ton Kernel', 'Already in your Kernel', 'Ya está en tu Kernel', 'Schon in deinem Kernel', 'Già nel tuo Kernel', 'Já está no seu Kernel', 'موجود بالفعل في Kernel']);
    expect(said(['IMAGE', 'VIDEO'], 0)[0]).toBe('2 médias gardés dans le Kernel');
  });

  test('le code d’abord ; dessous, ce qu’on ajoute : vignette, nom, dossier, annoncé dès l’ouverture (#26100)', async () => {
    const s = await sheet(async () => photo());
    await s.shows('[data-kernel-code-form]');
    await s.shows('[data-kernel-keep-line] img');
    const [line, ...others] = lines(s.host);
    expect(others).toEqual([]);
    expect(isBefore(s.host.querySelector('[data-kernel-code-form]'), line)).toBe(true);
    expect(line?.textContent).toContain('plage.jpg');
    expect(line?.textContent).toContain('Images');
    expect(announced(s.host)).toContain('Se range dans Images.');
    expect(s.host.textContent).not.toContain('1 média');
  });

  test('plusieurs médias : leur nombre, puis une ligne chacun, qui part quand il est gardé (#26100)', async () => {
    const late = heldBack();
    const s = await sheet(async () => photo(), undefined, 'u:lea', [...late.items, { id: 'm3', name: 'soir.mp3', category: 'AUDIO', read: async () => photo() }]);
    await s.says('3 médias');
    expect(announced(s.host)).toBe('3 médias');
    expect(lines(s.host).map((line) => line.querySelector('[data-kernel-keep-name]')?.textContent)).toEqual(['plage.jpg', 'mer.mp4', 'soir.mp3']);
    expect(isBefore(s.host.querySelector('[data-kernel-code-form]'), lines(s.host)[0])).toBe(true);
    await s.typeCode(CODE);
    await s.says('1 sur 3 déjà gardés');
    expect(lines(s.host).map((line) => line.dataset.kernelKeepLine)).toEqual(['m2', 'm3']);
    expect(s.host.textContent).not.toContain('3 médias');
  });

  test('un média du lot échoue : ce qui est gardé le reste, l’échec se dit et se reprend', async () => {
    let turn = 0;
    const s = await sheet(async () => photo(), undefined, 'u:lea', second(async () => (turn++ === 0 ? 'offline' : secretFile({ name: 'mer.mp4', mimeType: 'video/mp4' }))));
    await s.typeCode(CODE);
    await s.says('Pas de connexion');
    expect(s.host.textContent).toContain('1 sur 2 déjà gardés');
    await s.press('[data-kernel-action="keep-retry"]');
    await s.says('2 médias gardés dans le Kernel');
    expect(s.bench.gateway.items.size).toBe(2);
  });

  const heldBack = () => {
    let arrive = (): void => undefined;
    const gate = new Promise<void>((resolve) => (arrive = resolve));
    const incoming = secretFile({ name: 'mer.mp4', mimeType: 'video/mp4' });
    return { incoming, arrive: () => arrive(), items: second(() => gate.then(() => incoming)) };
  };
  const begun = async (late: ReturnType<typeof heldBack>) => {
    const s = await sheet(async () => photo(), undefined, 'u:lea', late.items);
    await s.typeCode(CODE);
    await s.says('1 sur 2 déjà gardés');
    await mounter.unmountAll();
    return s;
  };
  const pillOf = (end: KernelKeepEnd | undefined) => (end === undefined ? null : keepEndPill(end, kernelTextOf('fr'), () => undefined));

  const left = (s: Awaited<ReturnType<typeof begun>>): readonly string[] => s.session.leftover.store.getState().map(({ id }) => id);

  test('fermer la feuille laisse finir le lot, qui le dit une fois puis referme le coffre (#24422)', async () => {
    const late = heldBack();
    const s = await begun(late);
    expect(s.bench.vault.store.getState().phase.kind).toBe('open');
    late.arrive();
    await s.until('la fin', () => s.seen.ends.length === 1);
    expect(s.bench.gateway.items.size).toBe(2);
    expect(pillOf(s.seen.ends[0])).toMatchObject({ kind: 'success', message: '2 médias gardés dans le Kernel' });
    expect(s.bench.vault.store.getState().phase.kind).not.toBe('open');
    await s.until('la session révoquée', () => s.bench.gateway.sessions.size === 0);
  });

  test('verrouillé en route : le lot s’arrête, dit ce qui manque, et le reste se reprend', async () => {
    const late = heldBack();
    const s = await begun(late);
    await act(async () => s.bench.vault.lock());
    expect(s.seen.ends.map(({ reason, kept, rest }) => [reason, kept.length, rest.map(({ id }) => id)])).toEqual([['locked', 1, ['m2']]]);
    expect(pillOf(s.seen.ends[0])).toMatchObject({ kind: 'warning', message: 'Garde interrompue : tu es sorti du Kernel. 1 sur 2 déjà gardés', action: { label: 'Réessayer' } });
    late.arrive();
    await act(() => settle(20));
    expect(late.incoming.itemKey()).toBeNull();
    expect([s.bench.gateway.items.size, s.session.adding.store.getState().length]).toEqual([1, 0]);
    expect(left(s)).toEqual(['m2']);
  });

  test('ce qui manque reste à reprendre dans l’onglet : gardé, écarté ou sous un autre compte, il s’oublie (#24422)', async () => {
    const late = heldBack();
    const s = await begun(late);
    await act(async () => s.bench.vault.lock());
    late.arrive();
    const { vault, exit } = s.session.enter();
    await act(async () => void (await vault.unlock(CODE)));
    let resumed = 0;
    const notice = await mounter.mount(
      <KernelTextProvider value={kernelTextOf('fr')}>
        <KernelLeftoverNotice session={s.session} onResume={async () => void (resumed += 1)} />
      </KernelTextProvider>,
    );
    expect(notice.textContent).toContain('1 élément n’a pas été gardé');
    expect(notice.textContent).not.toContain('mer.mp4');
    await mounter.click(notice.querySelector('[data-kernel-action="leftover-retry"]'));
    expect([resumed, left(s)]).toEqual([1, ['m2']]);
    const again = { id: 'm2', name: 'mer.mp4', category: 'IMAGE' as const, read: async () => secretFile({ name: 'mer.mp4', mimeType: 'video/mp4' }) };
    const run = createKernelKeepRun({ session: s.session, owner: 'u:lea', items: [again], onEnd: () => undefined });
    await act(async () => run.allow(true));
    await s.until('le reste gardé', () => left(s).length === 0);
    expect([notice.textContent, s.bench.gateway.items.size]).toEqual(['', 2]);
    await act(async () => s.session.leftover.put([again]));
    await mounter.click(notice.querySelector('[data-kernel-action="leftover-discard"]'));
    expect(left(s)).toEqual([]);
    await act(async () => s.session.leftover.put([again]));
    await s.become('u:tom');
    expect(left(s)).toEqual([]);
    run.detach();
    exit();
  });

  test('un lot déjà entamé sans code (#25160) : la feuille le compte, et la fermer dit ce qui manque', async () => {
    const s = await sheet(async () => photo(), undefined, 'u:lea', [], 'fr', ['VIDEO', 'IMAGE']);
    await s.says('2 sur 3 déjà gardés');
    await mounter.unmountAll();
    expect(s.seen.ends.map(({ kept, rest }) => [kept, rest.map(({ id }) => id)])).toEqual([[['VIDEO', 'IMAGE'], ['m1']]]);
    expect(pillOf(s.seen.ends[0])).toMatchObject({ kind: 'warning', message: '2 sur 3 déjà gardés' });
    expect(left(s)).toEqual(['m1']);
  });

  test('un lot déjà entamé sans code se finit avec le code, et se dit entier', async () => {
    const s = await sheet(async () => photo(), undefined, 'u:lea', [], 'fr', ['VIDEO']);
    await s.typeCode(CODE);
    await s.says('2 médias gardés dans le Kernel');
    expect(s.bench.gateway.items.size).toBe(1);
  });

  test('fermer la feuille n’efface pas l’élément que le reliquat tient (#25160)', async () => {
    const incoming = photo();
    incoming.provenance.startsWithDeposit({ folder: 'IMAGE' } as never);
    const s = await sheet(async () => incoming);
    await act(async () => settle(10));
    await act(async () => s.session.leftover.put([{ id: 'm1', name: 'plage.jpg', category: 'IMAGE', held: { incoming, item: { id: 'm1', name: 'plage.jpg', category: 'IMAGE', read: async () => photo() } }, read: async () => incoming }]));
    await mounter.unmountAll();
    expect(incoming.itemKey()).not.toBeNull();
    await act(async () => s.session.leftover.clear());
    expect(incoming.itemKey()).toBeNull();
  });

  test('l’envoi au code échoue, la feuille se ferme : l’élément que le reliquat tient garde sa clé, et la suite ne le double pas (#25160)', async () => {
    const incoming = photo();
    incoming.provenance.startsWithDeposit({ folder: 'IMAGE' } as never);
    let reads = 0;
    const item: KernelKeepItem = { id: 'm1', name: 'plage.jpg', category: 'IMAGE', read: async () => ((reads += 1), photo()) };
    const s = await sheet(async () => incoming);
    await act(async () => s.session.leftover.put([{ ...item, held: { incoming, item }, read: async () => incoming }]));
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => Promise.reject(new KernelRefused({ kind: 'unreachable' })));
    await s.typeCode(CODE);
    await s.shows('[data-kernel-action="keep-retry"]');
    await mounter.unmountAll();
    expect(incoming.itemKey()).not.toBeNull();
    expect(left(s)).toEqual(['m1']);
    expect(pillOf(s.seen.ends[0])).toMatchObject({ kind: 'warning', action: { label: 'Réessayer' } });
    s.bench.gateway.restore();
    const { vault, exit } = s.session.enter();
    await act(async () => void (await vault.unlock(CODE)));
    const run = createKernelKeepRun({ session: s.session, owner: 'u:lea', items: s.session.leftover.store.getState(), onEnd: () => undefined });
    await act(async () => run.allow(true));
    await s.until('gardé', () => left(s).length === 0);
    expect([reads, s.bench.gateway.items.size]).toEqual([0, 1]);
    run.detach();
    exit();
  });

  test('verrouillé pendant la validation, qui aboutit ensuite : rien ne reste à reprendre, et la reprise ne garde pas le média une seconde fois (#25160)', async () => {
    let reads = 0;
    const s = await sheet(async () => ((reads += 1), photo()));
    const { gateway } = s.bench;
    let answer = (): void => undefined;
    gateway.answer('/api/v1/me/kernel/items', () => {
      const created = gateway.respond(gateway.seen.at(-1)!);
      gateway.answer(`/api/v1/me/kernel/items/${[...gateway.items.keys()].at(-1)}/commit`, () => {
        const committed = gateway.respond(gateway.seen.at(-1)!);
        return new Promise((done) => (answer = () => done(committed)));
      });
      return created;
    });
    await s.typeCode(CODE);
    await s.until('la validation partie', () => [...gateway.items.values()].some(({ state }) => state === 'COMMITTED'));
    await mounter.unmountAll();
    await act(async () => s.bench.vault.lock());
    expect(s.seen.ends.map(({ reason }) => reason)).toEqual(['locked']);
    expect(left(s)).toEqual(['m1']);
    const { vault, exit } = s.session.enter();
    await act(async () => void (await vault.unlock(CODE)));
    const run = createKernelKeepRun({ session: s.session, owner: 'u:lea', items: s.session.leftover.store.getState(), onEnd: () => undefined });
    await act(async () => (answer(), settle(20)));
    await act(async () => (run.allow(true), settle(50)));
    expect([gateway.items.size, reads, left(s), run.left(), s.session.leftover.underWay.getState().size]).toEqual([1, 1, [], [], 0]);
    run.detach();
    exit();
  });

  test('« Écarter » arrête aussi une reprise au code partie sans sa feuille (#25160)', async () => {
    const late = heldBack();
    const s = await begun(late);
    await act(async () => s.session.leftover.put(late.items));
    await act(async () => s.session.leftover.clear());
    late.arrive();
    await act(() => settle(50));
    expect([s.bench.gateway.items.size, late.incoming.itemKey(), left(s)]).toEqual([1, null, []]);
    expect(s.seen.ends.map(({ reason, rest }) => [reason, rest])).toEqual([['kept', []]]);
  });

  test('le nombre de médias gardés s’accorde en arabe', async () => {
    const ar = await loadKernelCatalog('ar').then(() => kernelTextOf('ar'));
    const phrases = [2, 3, 11, 100].map((n) => ar.count('kernel.web.keep.doneMany', n).replace(/[\d٠-٩]+/g, '#'));
    expect(new Set(phrases).size).toBe(4);
    const two = ar.count('kernel.web.keep.doneMany', 2);
    expect(keepEndPill({ reason: 'kept', kept: ['IMAGE', 'VIDEO'], rest: [] }, ar, () => undefined).message).toBe(two);
    const s = await sheet(async () => photo(), undefined, 'u:lea', second(), 'ar');
    await s.typeCode(CODE);
    await s.says(two);
  });

  test('un écran du Kernel ouvert pendant le lot redemande le code', async () => {
    const late = heldBack();
    const s = await begun(late);
    const { vault, exit } = s.session.enter();
    expect([vault.store.getState().readable, s.seen.ends.map(({ reason }) => reason)]).toEqual([[], ['locked']]);
    exit();
  });

  test('un autre compte arrête le lot sans un mot', async () => {
    const late = heldBack();
    const s = await begun(late);
    await s.become('u:tom');
    late.arrive();
    await act(() => settle(20));
    expect([s.seen.ends, late.incoming.itemKey(), s.bench.gateway.items.size]).toEqual([[], null, 1]);
  });

  test('les octets arrivés après la fermeture sont jetés', async () => {
    const incoming = photo();
    let arrive = (_: KernelIncoming): void => undefined;
    await sheet(() => new Promise((resolve) => { arrive = resolve; }));
    await mounter.unmountAll();
    arrive(incoming);
    await settle();
    expect(incoming.itemKey()).toBeNull();
  });
});
