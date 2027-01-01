import type { KernelKeptMessageBody } from '@meeshy/shared/types/kernel-kept';
import { KERNEL_DESTROY_AT } from '@meeshy/shared/utils/kernel-attempt-policy';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act, useState } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming, kernelLink } from '@/lib/kernel/kernel-incoming';
import type { KernelLinkTarget } from '@/lib/kernel/kernel-kept';
import type { KernelLinkReader } from '@/lib/kernel/kernel-link-reader';
import type { KernelLinkCard } from '@/lib/kernel/kernel-live-links';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { clearFeedbackPill, feedbackPillStore } from '@/lib/view/feedback-pill';
import { createActMounter } from '@/test-support/act-mount';
import { stubGlobal } from '@/test-support/global-patch';
import { createFakeIntersectionObservers } from '@/test-support/fake-intersection-observer';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, SECRET_NAME, SECRET_TEXT, secretFile, settle } from '@/test-support/kernel-bench';
import { keepMessage, type KeptBytes } from '@/test-support/kernel-kept-bench';

import { KernelScreen } from './kernel-screen';

const FOLDER_DIGITS = '582916';
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all([loadKernelCatalog('fr'), loadKernelCatalog('ar')]);
});
afterEach(() => mounter.unmountAll());
afterEach(() => clearFeedbackPill());
afterAll(() => releaseHappyDomIfRegistered());

type Bench = Awaited<ReturnType<typeof kernelBench>>;

const NO_LINK: KernelLinkReader = { card: async () => ({ state: 'unreachable' }), picture: async () => null };

async function screen(given?: Bench, language: 'fr' | 'ar' = 'fr', linkReader: KernelLinkReader = NO_LINK) {
  const bench = given ?? (await kernelBench());
  let who = 'u:lea';
  let made = 0;
  let heard = (): void => undefined;
  const session = createKernelSession({
    createVault: () => (made++ === 0 ? bench.vault : bench.another()),
    identity: () => who,
    watchIdentity: (listener) => {
      heard = listener;
      return () => undefined;
    },
    watchState: () => () => undefined,
    document,
    window,
  });
  const seen = { left: 0, links: 0, opened: [] as KernelLinkTarget[] };
  const view = (account: string) => (
    <KernelScreen
      session={session}
      account={account}
      text={kernelTextOf(language)}
      names={['lea', 'Léa Martin']}
      sendPasswordLink={() => {
        seen.links += 1;
        return Promise.resolve(true);
      }}
      onLeave={() => {
        seen.left += 1;
      }}
      onOpenLink={(link) => void seen.opened.push(link)}
      onOpenConversation={() => undefined}
      linkReader={linkReader}
      readFile={async (file) => kernelIncoming({ source: file, name: file.name, mimeType: file.type })}
    />
  );
  const Host = () => {
    const [account, setAccount] = useState(who);
    show = setAccount;
    return view(account);
  };
  let show: (account: string) => void = () => undefined;
  const host = await mounter.mount(<Host />);
  const become = (next: string): Promise<void> =>
    act(async () => {
      who = next;
      heard();
      show(next);
    });
  const until = async (fact: string, holds: () => boolean): Promise<void> => {
    for (let turn = 0; turn < 400 && !holds(); turn += 1) await act(() => settle(5));
    if (!holds()) throw new Error(`jamais vu : ${fact} — ${host.textContent}`);
  };
  const find = (selector: string): HTMLElement | null => (host.querySelector(selector) ?? document.querySelector(selector)) as HTMLElement | null;
  const shows = (selector: string): Promise<void> => until(selector, () => find(selector) !== null);
  const says = (phrase: string): Promise<void> => until(phrase, () => (host.textContent ?? '').includes(phrase));
  const press = async (selector: string): Promise<void> => {
    await shows(selector);
    await mounter.click(find(selector));
  };
  const button = async (name: string): Promise<void> => {
    const named = (): HTMLElement | undefined => [...document.querySelectorAll('button')].find((each) => each.textContent?.trim() === name);
    await until(`bouton ${name}`, () => named() !== undefined);
    await mounter.click(named() ?? null);
  };
  const typeCode = async (code: string): Promise<void> => {
    await shows('[data-kernel-code-form] input');
    mounter.type(host, '[data-kernel-code-form] input', code);
    const form = host.querySelector('form');
    await act(async () => void form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  };
  return { bench, host, become, made: () => made, seen, session, find, shows, says, press, button, typeCode, until };
}

const created = async (options: Parameters<typeof kernelBench>[0] = {}): Promise<Bench> => {
  const bench = await kernelBench(options);
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  await phone.leave();
  return bench;
};

const opened = async (bench?: Bench, linkReader?: KernelLinkReader) => {
  const s = await screen(bench ?? (await created()), 'fr', linkReader);
  await s.typeCode(CODE);
  await s.shows('[data-kernel-home]');
  return s;
};

const turn = async (state: DocumentVisibilityState): Promise<void> => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
};
afterEach(() => void Reflect.deleteProperty(document, 'visibilityState'));

describe('créer son Kernel', () => {
  test('présentation, type de code, code, confirmation, accord, catégories, puis l’accueil', async () => {
    const s = await screen();
    await s.press('[data-kernel-action="begin"]');
    await s.shows('[data-kernel-kind="alphanumeric"] input:checked');
    await s.button('Continuer');
    await s.typeCode('martin-2041');
    expect(s.find('[data-kernel-rule="personal"]')?.dataset.met).toBe('false');
    await s.typeCode(CODE);
    await s.says('Confirme ton code');
    await s.typeCode('autre-code-9');
    await s.says('Les deux codes ne correspondent pas');
    await s.typeCode(CODE);
    await s.press('[data-kernel-consent]');
    await s.button('Continuer');
    await s.press('[data-kernel-action="create"]');
    await s.press('[data-kernel-action="open-new"]');
    await s.shows('[data-kernel-home="RECENTS"]');
    expect(s.bench.gateway.state()).toBe('ACTIVE');
  });

  test('avant l’accord, la destruction au dixième échec est écrite', async () => {
    const s = await screen();
    await s.press('[data-kernel-action="begin"]');
    await s.button('Continuer');
    await s.typeCode(CODE);
    await s.typeCode(CODE);
    await s.shows('[data-kernel-setup="consent"]');
    expect(s.host.textContent).toContain(`destruction au ${KERNEL_DESTROY_AT}e`);
  });

  test('sans l’accord, on n’avance pas ; une création qui échoue le dit et se reprend', async () => {
    const s = await screen();
    await s.press('[data-kernel-action="begin"]');
    await s.button('Continuer');
    await s.typeCode(CODE);
    await s.typeCode(CODE);
    await s.button('Continuer');
    await s.shows('[data-kernel-setup="consent"]');
    await s.press('[data-kernel-consent]');
    await s.button('Continuer');
    s.bench.gateway.answer('/api/v1/me/kernel/setup/start', () => s.bench.gateway.refuse(500, 'INTERNAL'));
    await s.press('[data-kernel-action="create"]');
    await s.says('Rien n’a été créé ni enregistré');
    s.bench.gateway.restore();
    await s.button('Réessayer');
    await s.shows('[data-kernel-action="open-new"]');
  });
});

describe('ouvrir', () => {
  test('un mauvais code dit ce qui reste, le bon ouvre, verrouiller redemande le code', async () => {
    const s = await screen(await created());
    await s.typeCode('faux-code-3');
    await s.says('Code incorrect.');
    expect(s.host.textContent).toContain('avant une pause de');
    await s.typeCode(CODE);
    await s.shows('[data-kernel-home]');
    await s.press('[data-kernel-action="lock"]');
    await s.shows('[data-kernel-code-form]');
    expect(s.bench.gateway.sessions.size).toBe(0);
  });

  test('en pause, l’heure du prochain essai ; à l’échéance, la saisie revient', async () => {
    const bench = await created();
    bench.gateway.setFailures(2);
    const s = await screen(bench);
    await s.typeCode('faux-code-3');
    await s.says('Ton Kernel est en pause');
    expect(s.find('[data-kernel-action="not-me"]')).toBe(null);
    bench.advance(61 * 60_000);
    await s.shows('[data-kernel-code-form]');
  });

  test('avant le dernier essai, un avertissement plein écran ; l’échec suivant détruit', async () => {
    const bench = await created();
    bench.gateway.setFailures(9);
    const s = await screen(bench);
    await s.says('Un échec de plus détruit définitivement ton Kernel');
    expect(s.find('[data-kernel-code-form]')).toBe(null);
    await s.button('Annuler');
    await s.typeCode('faux-code-3');
    await s.says('Un échec de plus détruit définitivement ton Kernel');
    expect([s.seen.left, bench.gateway.state()]).toEqual([0, 'ACTIVE']);
    await s.press('[data-kernel-action="final-continue"]');
    await s.typeCode('faux-code-3');
    await s.says('Ton Kernel a été détruit');
    await s.press('[data-kernel-action="recreate"]');
    await s.shows('[data-kernel-setup="welcome"]');
  });

  test('des échecs comptés ailleurs sans que rien ne l’annonce : le code tapé ramène l’avertissement, et ne part qu’après l’accord', async () => {
    const bench = await created();
    const s = await screen(bench);
    await s.shows('[data-kernel-code-form]');
    bench.gateway.setFailures(9);
    await s.typeCode('faux-code-3');
    await s.says('Un échec de plus détruit définitivement ton Kernel');
    expect([bench.gateway.paths().includes('POST /unlock/start'), bench.gateway.state()]).toEqual([false, 'ACTIVE']);
    await s.press('[data-kernel-action="final-continue"]');
    await s.typeCode('faux-code-3');
    await s.says('Ton Kernel a été détruit');
  });

  test('de retour sur l’onglet sans réseau, pas de pavé sur un état ancien : « Réessayer » le relit', async () => {
    const bench = await created();
    const s = await screen(bench);
    await s.shows('[data-kernel-code-form]');
    await turn('hidden');
    bench.gateway.setFailures(9);
    bench.gateway.answer('/api/v1/me/kernel', () => bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await turn('visible');
    await s.shows('[data-kernel-action="refresh"]');
    expect(s.find('[data-kernel-code-form]')).toBe(null);
    bench.gateway.restore();
    await s.press('[data-kernel-action="refresh"]');
    await s.says('Un échec de plus détruit définitivement ton Kernel');
  });

  test('la porte d’un dossier n’avertit de rien : son code ne se compte pas (#26902)', async () => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    await owner.setOwnCode(FOLDER_CODE, 'DOCUMENT');
    await owner.leave();
    const s = await opened(bench);
    bench.gateway.setFailures(9);
    await act(() => bench.vault.refresh());
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-action="code-kind"]');
    await s.typeCode('faux-code-3');
    await s.says('Code incorrect');
    expect(s.host.textContent).not.toContain('Un échec de plus détruit définitivement ton Kernel');
    expect([s.find('[data-kernel-home]')?.dataset.kernelHome, bench.gateway.state(), bench.gateway.failures()]).toEqual(['DOCUMENT', 'ACTIVE', 9]);
  });
});

describe('le coffre au-dessus du code (#26437)', () => {
  const ITEMS = '/api/v1/me/kernel/items';
  const vaultOf = (s: Awaited<ReturnType<typeof screen>>) => {
    const door = s.find('[data-kernel-vault]');
    return door === null ? null : { stage: door.dataset.kernelVault, openness: Number(door.style.getPropertyValue('--openness')) };
  };
  const held = () => {
    let release = (): void => undefined;
    const until = new Promise<void>((resolve) => (release = resolve));
    return { until, release: () => act(async () => release()) };
  };
  /** Chaque dossier rend sa liste quand on le libère, avec la vraie réponse. */
  const holdFolders = (bench: Bench) => {
    const folders = { IMAGE: held(), VIDEO: held(), DOCUMENT: held(), AUDIO: held() };
    bench.gateway.answer(ITEMS, async () => {
      const request = bench.gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      const category = new URL(request.path, 'https://kernel.test').searchParams.get('category') as keyof typeof folders;
      await folders[category].until;
      return bench.gateway.respond(request);
    });
    return folders;
  };

  test('il reste fermé tant que le serveur n’a pas répondu, et un code faux le secoue sans l’ouvrir', async () => {
    const s = await screen(await created());
    await s.shows('[data-kernel-code-form]');
    expect(vaultOf(s)).toEqual({ stage: 'closed', openness: 0 });
    expect(s.host.textContent).toContain('Coffre fermé');
    expect(s.find('[data-kernel-vault]')?.getAttribute('aria-hidden')).toBe('true');
    expect(s.find('.kernel-refused')).toBeNull();
    await s.typeCode('faux-code-3');
    await s.says('Code incorrect.');
    expect(vaultOf(s)).toEqual({ stage: 'closed', openness: 0 });
    expect(s.find('[data-kernel-vault]')?.closest('.kernel-refused')).not.toBeNull();

    const answer = held();
    s.bench.gateway.answer('/api/v1/me/kernel/unlock/finish', async () => {
      const request = s.bench.gateway.seen.at(-1);
      await answer.until;
      if (request === undefined) throw new Error('attendu');
      return s.bench.gateway.respond(request);
    });
    await s.typeCode(CODE);
    await s.says('Coffre fermé, code en vérification');
    expect(vaultOf(s)).toEqual({ stage: 'checking', openness: 0 });
    await answer.release();
    await s.shows('[data-kernel-home]');
  });

  test('accepté, l’accueil est déjà là et la porte s’ouvre au rythme des dossiers lus, sans rien retenir', async () => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    await owner.library.add(secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg' }));
    await owner.leave();
    const folders = holdFolders(bench);
    const s = await opened(bench);
    expect(vaultOf(s)).toEqual({ stage: 'opening', openness: 0.18 });
    expect(s.find('[data-kernel-tab="DOCUMENT"]')).not.toBeNull();
    await s.until('l’ouverture se dit', () => [...s.host.querySelectorAll('[role="status"]')].some(({ textContent }) => textContent === 'Code accepté, le coffre s’ouvre'));
    await folders.VIDEO.release();
    await s.until('un dossier sur quatre', () => vaultOf(s)?.openness === 0.18 + 0.82 / 4);
    await folders.IMAGE.release();
    await s.shows('[data-kernel-entry]');
    expect(vaultOf(s)).toEqual({ stage: 'opening', openness: 1 });
    expect(s.find('[data-kernel-vault]')?.closest('[data-leaving]')).not.toBeNull();
    await s.until('la porte s’est effacée', () => vaultOf(s) === null);
    await s.until('et ne se redit pas', () => !(s.host.textContent ?? '').includes('Code accepté'));
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-action="back"]');
    await s.shows('[data-kernel-home]');
    expect(vaultOf(s)).toBeNull();
  });

  test('un dossier à code propre montre le coffre fermé, puis l’ouvre sur son contenu', async () => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    await owner.library.add(secretFile());
    await owner.setOwnCode(FOLDER_CODE, 'DOCUMENT');
    await owner.leave();
    const s = await opened(bench);
    await s.until('le coffre du Kernel s’est effacé', () => vaultOf(s) === null);
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-action="code-kind"]');
    expect(vaultOf(s)).toEqual({ stage: 'closed', openness: 0 });
    const folders = holdFolders(bench);
    await s.typeCode(FOLDER_CODE);
    await s.until('la porte entrouverte', () => vaultOf(s)?.stage === 'opening');
    expect(vaultOf(s)?.openness).toBe(0.18);
    await folders.DOCUMENT.release();
    await s.says(SECRET_NAME);
    expect(vaultOf(s)?.openness).toBe(1);
  });
});

describe('les liens gardés (#26059)', () => {
  const POST: KernelLinkTarget = { kind: 'post', id: 'p1', type: 'POST' };
  const STORY: KernelLinkTarget = { kind: 'post', id: 's1', type: 'STORY' };
  const COMMUNITY: KernelLinkTarget = { kind: 'community', id: 'c1' };
  const shown = (title: string, excerpt = ''): KernelLinkCard => ({ state: 'shown', title, excerpt, picture: null, ends: null });
  const keeping = async (...links: readonly KernelLinkTarget[]): Promise<Bench> => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    for (const link of links) await owner.library.add(kernelLink(link, 'titre gardé'));
    await owner.leave();
    return bench;
  };
  /** Ce que le serveur dit de chaque lien, une réponse après l'autre. */
  const reading = (answers: Readonly<Record<string, readonly KernelLinkCard[]>>): KernelLinkReader => {
    const rest = new Map(Object.entries(answers).map(([id, cards]) => [id, [...cards]]));
    return { card: async ({ id }) => rest.get(id)?.shift() ?? { state: 'unreachable' }, picture: async () => null };
  };
  const cardOf = (s: Awaited<ReturnType<typeof screen>>): HTMLElement | null => s.find('[data-kernel-link]');
  const { FakeIntersectionObserver, emitAll, reset } = createFakeIntersectionObservers();
  let restore = (): void => undefined;
  beforeAll(() => void (restore = stubGlobal(globalThis, 'IntersectionObserver', FakeIntersectionObserver)));
  afterEach(() => reset());
  afterAll(() => restore());
  const enter = async (s: Awaited<ReturnType<typeof screen>>, tab: string): Promise<void> => {
    await s.press(`[data-kernel-tab="${tab}"]`);
    await s.shows('[data-kernel-link="reading"]');
    await act(async () => emitAll(1));
  };

  test('la carte montre ce que la publication dit aujourd’hui ; la toucher l’ouvre', async () => {
    const s = await opened(await keeping(POST), reading({ p1: [shown('Léa Martin', 'Au port ce matin')] }));
    await enter(s, 'PUBLICATIONS');
    await s.says('Léa Martin');
    expect(cardOf(s)?.textContent).toContain('Publication · Au port ce matin');
    expect([...(cardOf(s)?.querySelectorAll('[dir="auto"].truncate') ?? [])].map((part) => part.textContent)).toEqual(['Léa Martin', 'Au port ce matin']);
    expect(s.host.textContent).not.toContain('titre gardé');
    await s.press('[data-kernel-link="shown"]');
    expect(s.seen.opened).toEqual([POST]);
  });

  test('supprimée, elle le dit, ne s’ouvre plus, et se retire', async () => {
    const s = await opened(await keeping(POST), reading({ p1: [{ state: 'deleted' }] }));
    await enter(s, 'PUBLICATIONS');
    await s.says('Publication supprimée');
    expect(cardOf(s)?.tagName).toBe('DIV');
    await s.press('[data-kernel-action="select"]');
    await s.press('[data-kernel-link="deleted"]');
    await s.press('[data-kernel-action="delete-selected"]');
    await s.until('la question', () => (document.body.textContent ?? '').includes('Retirer ce lien du Kernel ? La publication, elle, ne change pas.'));
    await s.press('[data-confirm-dialog="kernel-delete"] [data-confirm="confirm"]');
    // #26081 : comme sur iPhone, un étage vidé garde sa puce et dit comment y garder quelque chose.
    await s.says('« Ajouter au Kernel » sur une publication ou une story garde son lien ici');
    expect([s.find('[data-kernel-home]')?.dataset.kernelHome, s.bench.gateway.items.size]).toEqual(['PUBLICATIONS', 0]);
  });

  test('sans réseau : ni supprimée ni perdue, « Réessayer » relit', async () => {
    const s = await opened(await keeping(STORY), reading({ s1: [{ state: 'unreachable' }, shown('Léa Martin')] }));
    await enter(s, 'PUBLICATIONS');
    await s.says('Impossible de charger');
    expect(s.host.textContent).not.toContain('supprimée');
    await s.press('[data-kernel-link="unreachable"]');
    await s.says('Léa Martin');
    expect(s.seen.opened).toEqual([]);
  });

  test('plus d’accès à une communauté : indisponible', async () => {
    const s = await opened(await keeping(COMMUNITY), reading({ c1: [{ state: 'unavailable' }] }));
    await enter(s, 'COMMUNITIES');
    await s.says('Communauté indisponible');
  });
});

describe('les messages gardés (#26081)', () => {
  type Kept = readonly [body: Partial<KernelKeptMessageBody>, files?: readonly KeptBytes[], version?: number];
  const keeping = async (...messages: readonly Kept[]): Promise<Bench> => {
    const bench = await created();
    const vault = bench.another();
    await vault.unlock(CODE);
    for (const message of messages) await keepMessage({ gateway: bench.gateway, vault }, ...message);
    await vault.leave();
    return bench;
  };
  const inside = async (...messages: readonly Kept[]) => {
    const s = await opened(await keeping(...messages));
    await s.press('[data-kernel-tab="CONVERSATIONS"]');
    await s.shows('[data-kernel-entry]');
    return s;
  };
  const HELLO = { content: 'Hello', language: 'en', translations: [{ language: 'fr', text: 'Bonjour' }] } as const;
  const text = { ...HELLO, translations: [...HELLO.translations] };
  const from = (conversationId: string, conversationTitle?: string) => ({ conversationId, messageId: 'm', wasE2EE: false, ...(conversationTitle === undefined ? {} : { conversationTitle }) });

  test('rangés par conversation d’origine : qui, et ce qui est dit ; ce qui ne se lit pas le dit et ne s’ouvre pas', async () => {
    const s = await inside([{ text }], [{ ref: from('c-2', 'Famille'), author: { displayName: 'Moussa' }, messageType: 'image' }, [{ mimeType: 'image/jpeg', bytes: 'x' }]], [{}, [], 9]);
    const groups = [...s.host.querySelectorAll('[data-kernel-group]')].map((group) => group.textContent);
    expect(groups).toHaveLength(3);
    expect(groups[0]).toMatch(/^FamilleMoussa.*· Photo$/);
    expect(groups[1]).toMatch(/^ConversationAwa.*· Hello$/);
    expect(groups[2]).toMatch(/^AutresMets Meeshy à jour pour le lire/);
    expect([...s.host.querySelectorAll('[data-kernel-entry]')].map(({ tagName }) => tagName)).toEqual(['BUTTON', 'BUTTON', 'DIV']);
  });

  test('à côté d’une date, un extrait garde son propre sens d’écriture : trop long, il se coupe par sa fin', async () => {
    const s = await inside([{ text }]);
    expect([...s.host.querySelectorAll('[data-kernel-entry] [dir="auto"].truncate')].map((part) => part.textContent)).toEqual(['Awa', 'Hello']);
  });

  test('un message s’ouvre en entier, sans rien demander d’autre que ses pièces', async () => {
    const s = await inside([{ text, editedAt: '2026-12-20T08:31:00.000Z', quote: { kind: 'message', author: 'Moussa', text: 'Tu viens ?' }, forward: { author: 'Inès' } }]);
    const asked = s.bench.gateway.seen.length;
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-viewer]');
    const read = s.find('[data-kernel-viewer]')?.textContent ?? '';
    for (const said of ['Awa', 'Hello', 'Moussa', 'Tu viens ?', 'Transféré de Inès', 'Envoyé le 20 déc. 2026', 'Modifié le 20 déc. 2026', 'Copie gardée le 23 déc. 2026']) expect(read).toContain(said);
    expect(s.bench.gateway.seen.slice(asked).filter(({ path }) => path.includes('/parts/'))).toEqual([]);
    await s.press('[data-kernel-action="close-viewer"]');
    await s.shows('[data-kernel-home="CONVERSATIONS"]');
  });

  test('l’original d’abord ; la traduction gardée est à un geste, et l’original aussi', async () => {
    const s = await inside([{ text }]);
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-kept-text]');
    expect(s.find('[data-kernel-kept-text]')?.textContent).toBe('Hello');
    await s.button('Voir en français');
    expect([s.find('[data-kernel-kept-text]')?.textContent, s.find('[data-kernel-kept-text]')?.getAttribute('lang')]).toEqual(['Bonjour', 'fr']);
    await s.button('Voir l’original');
    expect(s.find('[data-kernel-kept-text]')?.textContent).toBe('Hello');
  });

  test('ses pièces se lisent sur place ; un genre inconnu se télécharge', async () => {
    const s = await inside([{ messageType: 'image' }, [{ mimeType: 'image/jpeg', bytes: 'photo', name: 'plage.jpg', caption: { text: 'Hier' } }, { mimeType: 'audio/mp4', bytes: 'voix', transcript: { text: 'On se voit demain' } }, { role: 'hologram', mimeType: 'image/png', bytes: '3d', name: 'scene.holo' }]]);
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-shown="image"]');
    await s.shows('[data-kernel-shown="audio"]');
    const read = s.find('[data-kernel-viewer]')?.textContent ?? '';
    for (const said of ['Hier', 'On se voit demain', 'scene.holo']) expect(read).toContain(said);
    expect([...s.host.querySelectorAll('[data-kernel-piece]')].map((piece) => piece.querySelector('[data-kernel-shown]') !== null)).toEqual([true, true, false]);
    expect(s.find('[data-kernel-action="download"]')?.getAttribute('download')).toBe('scene.holo');
  });

  test('une pièce qui ne vient pas : le message se lit quand même, et « Réessayer » la redemande', async () => {
    const s = await inside([{ text }, [{ mimeType: 'image/jpeg', bytes: 'photo' }]]);
    s.bench.gateway.answer(`/api/v1/me/kernel/items/${[...s.bench.gateway.items.keys()][0]}/parts/0`, () => s.bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await s.press('[data-kernel-entry]');
    await s.says('Impossible d’ouvrir ce fichier');
    expect(s.find('[data-kernel-kept-text]')?.textContent).toBe('Hello');
    s.bench.gateway.restore();
    await s.button('Réessayer');
    await s.shows('[data-kernel-shown="image"]');
  });

  test('un sondage, un lieu, un sticker et une réponse à une humeur se lisent', async () => {
    const poll = { question: 'On part quand ?', options: [{ text: 'Samedi', votes: 3, mine: true }, { text: 'Dimanche', mine: false }], closedAt: '2026-12-21T08:30:00.000Z' };
    const place = { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel', address: 'Paris' };
    const s = await inside([{ messageType: 'poll', poll }], [{ messageType: 'location', place }], [{ messageType: 'sticker', sticker: { emoji: '👋' } }], [{ text, quote: { kind: 'mood', author: 'Moussa', emoji: '🎉' } }]);
    const expected = [['Réponse à une humeur', 'Moussa', '🎉', 'Hello'], ['👋'], ['Tour Eiffel', 'Paris'], ['On part quand ?', 'Sondage terminé', 'Samedi', '3', 'Ton choix', 'Dimanche']];
    for (const [rank, phrases] of expected.entries()) {
      await s.shows('[data-kernel-entry]');
      await mounter.click([...s.host.querySelectorAll<HTMLElement>('[data-kernel-entry]')][rank] ?? null);
      await s.shows('[data-kernel-viewer]');
      const read = s.find('[data-kernel-viewer]')?.textContent ?? '';
      for (const said of phrases) expect(read).toContain(said);
      await s.press('[data-kernel-action="close-viewer"]');
    }
  });

  test('supprimé depuis sa lecture : la question le dit, et l’étage vidé garde sa puce (#26081)', async () => {
    const s = await inside([{ text }]);
    await s.press('[data-kernel-entry]');
    await s.press('[data-kernel-action="delete-shown"]');
    await s.until('la question', () => (document.body.textContent ?? '').includes('Enlever ce message du Kernel ?'));
    await s.press('[data-confirm-dialog="kernel-delete"] [data-confirm="confirm"]');
    await s.says('Appuie longuement sur un message pour le garder ici');
    expect([s.find('[data-kernel-home]')?.dataset.kernelHome, s.bench.gateway.items.size]).toEqual(['CONVERSATIONS', 0]);
  });

  test('illisible, il se retire quand même par la sélection', async () => {
    const s = await inside([{}, [], 9]);
    await s.press('[data-kernel-action="select"]');
    await s.press('[data-kernel-entry]');
    await s.press('[data-kernel-action="delete-selected"]');
    await s.press('[data-confirm-dialog="kernel-delete"] [data-confirm="confirm"]');
    await s.until('retiré', () => s.bench.gateway.items.size === 0);
  });
});

describe('dedans', () => {
  test('après le code, le focus vient à l’accueil ; après une visionneuse ou le code d’un dossier aussi', async () => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    await owner.library.add(secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg' }));
    await owner.library.add(secretFile());
    await owner.setOwnCode(FOLDER_CODE, 'DOCUMENT');
    await owner.leave();
    const s = await opened(bench);
    const isOnHome = (): boolean => document.activeElement !== null && document.activeElement === s.find('[data-kernel-home]');
    expect(isOnHome()).toBe(true);
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-viewer]');
    s.find('[data-kernel-action="close-viewer"]')?.focus();
    await s.press('[data-kernel-action="close-viewer"]');
    expect(isOnHome()).toBe(true);
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-action="code-kind"]');
    await s.shows('[data-kernel-code-form] input');
    s.find('[data-kernel-code-form] input')?.focus();
    await s.typeCode(FOLDER_CODE);
    await s.shows('[data-kernel-entry]');
    expect(isOnHome()).toBe(true);
  });

  test('ce qu’un lot arrêté n’a pas gardé se propose à l’accueil', async () => {
    const s = await opened();
    expect(s.find('[data-kernel-leftover]')).toBeNull();
    await act(async () => s.session.leftover.put([{ id: 'm2', name: 'mer.mp4', category: 'IMAGE', read: async () => 'offline' }]));
    expect(s.find('[data-kernel-leftover]')?.textContent).toContain('1 élément n’a pas été gardé');
  });

  test('un dossier JAMAIS lu dont la liste échoue dit la panne : ni « Rien ici », ni « Ajouter »', async () => {
    const s = await screen(await created());
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await s.typeCode(CODE);
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.shows('[data-load-problem]');
    expect(s.find('[data-kernel-home]')?.textContent).not.toMatch(/Rien ici|Ajouter/);
  });

  test('la durée d’une vidéo et le rang d’un document retenu se disent au lecteur d’écran', async () => {
    const s = await opened();
    const film = kernelIncoming({ source: new Blob(['film']), name: 'mer.mp4', mimeType: 'video/mp4', durationMs: 83_000 });
    await act(async () => s.session.adding.add([film, secretFile()], 'u:lea'));
    await s.press('[data-kernel-tab="VIDEO"]');
    await s.shows('[data-kernel-entry]');
    const said = (): string | undefined => document.getElementById(s.find('[data-kernel-entry]')?.getAttribute('aria-describedby') ?? '')?.textContent ?? undefined;
    expect(said()).toBe('1:23');
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-action="select"]');
    await s.press('[data-kernel-entry]');
    expect(s.find('[data-kernel-entry] .sr-only')?.textContent).toBe('numéro 1');
  });

  const SHOWN = [['mer.mp4', 'video/mp4', 'video'], ['voix.mp3', 'audio/mpeg', 'audio'], ['note.txt', 'text/plain', 'text'], ['plage.jpg', 'image/jpeg', 'image']] as const;
  SHOWN.forEach(([name, mimeType, family]) =>
    test(`${family} : « Télécharger » est offert${family === 'text' ? '' : ', et illisible ici, il prend toute la place'}`, async () => {
      const s = await opened();
      await act(async () => s.session.adding.add([secretFile({ name, mimeType })], 'u:lea'));
      await s.press(`[data-kernel-tab="${family === 'text' ? 'DOCUMENT' : family.toUpperCase()}"]`);
      await s.press('[data-kernel-entry]');
      await s.shows(`[data-kernel-shown="${family}"]`);
      expect(s.find('[data-kernel-action="download-shown"]')).not.toBeNull();
      if (family === 'text') return;
      await act(async () => void s.find(`[data-kernel-shown="${family}"]`)?.dispatchEvent(new Event('error')));
      expect([s.find('[data-kernel-shown]') === null, s.find('[data-kernel-action="download-shown"]') === null, s.find('[data-kernel-action="download"]')?.getAttribute('download')]).toEqual([true, true, name]);
    }),
  );

  test('un fichier choisi se range, se lit, puis se supprime pour de bon', async () => {
    const s = await opened();
    const picker = s.host.querySelector<HTMLInputElement>('[data-kernel-picker]');
    Object.defineProperty(picker, 'files', { value: [new File([SECRET_TEXT], 'note.txt', { type: 'text/plain' })] });
    await act(async () => void picker?.dispatchEvent(new Event('change', { bubbles: true })));
    await s.shows('[data-kernel-home="DOCUMENT"]');
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-shown="text"]');
    await s.until('le texte en clair', () => s.find('[data-kernel-shown="text"]')?.textContent === SECRET_TEXT);
    await s.press('[data-kernel-action="delete-shown"]');
    await s.until('confirmation', () => (document.querySelector('[data-confirm-dialog="kernel-delete"]')?.textContent ?? '').includes('Supprimer définitivement 1 élément'));
    const confirm = [...document.querySelectorAll<HTMLElement>('[data-confirm-dialog="kernel-delete"] button')].find((each) => each.textContent?.trim() === 'Supprimer');
    await mounter.click(confirm ?? null);
    await s.says('Rien ici pour l’instant');
    expect(s.bench.gateway.items.size).toBe(0);
  });

  const choose = async (s: Awaited<ReturnType<typeof opened>>, files: readonly File[]): Promise<void> => {
    const picker = s.host.querySelector<HTMLInputElement>('[data-kernel-picker]');
    Object.defineProperty(picker, 'files', { value: files, configurable: true });
    await act(async () => void picker?.dispatchEvent(new Event('change', { bubbles: true })));
  };
  const said = (): string | undefined => feedbackPillStore.getState().current?.message;
  /** Ouvert sur un Kernel qui tient déjà « port ». */
  const openedOnPort = async (): ReturnType<typeof opened> => {
    const s = await opened();
    await act(async () => s.session.adding.add([secretFile({ text: 'port' })], 'u:lea'));
    await s.until('rangé', () => s.bench.gateway.items.size === 1 && s.session.adding.store.getState().length === 0);
    return s;
  };

  test('un fichier choisi qui est déjà là le dit, une fois le lot fini ; un nouveau se voit sans un mot (#26489)', async () => {
    const s = await opened();
    await choose(s, [new File(['port'], 'port.txt', { type: 'text/plain' })]);
    await s.shows('[data-kernel-entry]');
    await act(() => settle(20));
    expect(said()).toBeUndefined();
    await choose(s, [new File(['port'], 'copie.txt', { type: 'text/plain' })]);
    await s.until('dit', () => said() === 'Déjà dans ton Kernel');
    await choose(s, [new File(['port'], 'encore.txt', { type: 'text/plain' }), new File(['dune'], 'dune.txt', { type: 'text/plain' })]);
    await s.until('compté', () => said() === 'Gardé dans Documents · Déjà dans ton Kernel : 1');
    expect([s.bench.gateway.items.size, s.host.querySelectorAll('[data-kernel-entry]').length]).toEqual([2, 2]);
  });

  test('sorti du Kernel avant la fin, ou sous un autre compte, rien ne se dit (#26489)', async () => {
    const s = await openedOnPort();
    const { gateway } = s.bench;
    const held: { answer?: () => void } = {};
    // La réponse attend le changement de compte : rapide, elle dirait « déjà » avant lui, et à raison.
    gateway.answer('/api/v1/me/kernel/items', () => new Promise((done) => (held.answer = done.bind(null, gateway.respond(gateway.seen.at(-1)!)))));
    await choose(s, [new File(['port'], 'copie.pdf', { type: 'application/pdf' })]);
    await s.until('cherché', () => held.answer !== undefined);
    await s.become('u:tom');
    held.answer?.();
    await act(() => settle(50));
    expect(said()).toBeUndefined();
  });

  test('l’écran quitté, ce qui se range ensuite ne se dit plus par-dessus un autre (#26489)', async () => {
    const s = await openedOnPort();
    await act(async () => s.bench.vault.lock());
    await choose(s, [new File(['port'], 'copie.pdf', { type: 'application/pdf' })]);
    expect(s.session.adding.store.getState().length).toBe(1);
    await mounter.unmountAll();
    const { vault } = s.session.enter();
    await vault.unlock(CODE);
    await s.until('déjà là', () => s.session.adding.store.getState().length === 0);
    await settle(20);
    expect([said(), s.bench.gateway.items.size]).toEqual([undefined, 1]);
  });

  test('sorti du Kernel au milieu du lot, ce qui y était se cherche de nouveau avant de se dire (#26489)', async () => {
    const s = await openedOnPort();
    const holdsCopy = (list: ReturnType<typeof s.session.adding.store.getState>): boolean => list.some(({ incoming }) => incoming.name === 'copie.txt');
    const stop = s.session.adding.store.subscribe((now, before) => {
      if (holdsCopy(before) && !holdsCopy(now)) void s.bench.vault.lock();
    });
    await choose(s, [new File(['port'], 'copie.txt', { type: 'application/pdf' }), new File(['dune'], 'dune.txt', { type: 'text/plain' })]);
    await s.shows('[data-kernel-code-form]');
    stop();
    await s.until('redonné', () => s.session.adding.store.getState().map(({ incoming }) => incoming.name).join() === 'dune.txt,copie.txt');
    await s.typeCode(CODE);
    await s.until('compté', () => said() === 'Gardé dans Documents · Déjà dans ton Kernel : 1');
    expect([s.bench.gateway.items.size, s.session.adding.store.getState()]).toEqual([2, []]);
  });

  test('un clic droit ouvre la sélection en cochant l’élément, un toucher en coche un autre (#24423)', async () => {
    const s = await opened();
    await act(async () => s.session.adding.add([secretFile({ name: 'a.pdf', text: 'a' }), secretFile({ name: 'b.pdf', text: 'b' })], 'u:lea'));
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.until('deux fichiers', () => s.host.querySelectorAll('[data-kernel-entry]').length === 2);
    const [first, second] = [...s.host.querySelectorAll('[data-kernel-entry]')];
    await act(async () => void first?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })));
    expect([...s.host.querySelectorAll('[aria-pressed="true"]')]).toEqual([first]);
    expect(s.host.querySelector('[data-kernel-viewer]')).toBeNull();
    await mounter.click(second as HTMLElement);
    expect(s.host.querySelectorAll('[aria-pressed="true"]').length).toBe(2);
    expect([first, second].map((cell) => cell?.querySelector('[data-kernel-rank]')?.textContent)).toEqual(['1', '2']);
    await mounter.click(first as HTMLElement);
    expect([first, second].map((cell) => cell?.querySelector('[data-kernel-rank]')?.textContent)).toEqual([undefined, '1']);
  });

  test('une photo affichée se télécharge aussi, une fois dit que le fichier sort du Kernel', async () => {
    const saved: (readonly [string, string])[] = [];
    const rendre = stubGlobal(HTMLAnchorElement.prototype, 'click', function (this: HTMLAnchorElement) {
      saved.push([this.download, this.href.slice(0, 5)]);
    });
    try {
      const s = await opened();
      await act(async () => s.session.adding.add([secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg' })], 'u:lea'));
      await s.press('[data-kernel-entry]');
      await s.press('[data-kernel-action="download-shown"]');
      const dialog = (): HTMLElement | null => s.find('[data-confirm-dialog="kernel-download"]');
      expect([dialog()?.textContent?.includes('Le fichier sort du Kernel'), saved]).toEqual([true, []]);
      await mounter.click([...(dialog()?.querySelectorAll('button') ?? [])].find((each) => each.textContent?.trim() === 'Télécharger') ?? null);
      expect(saved).toEqual([['plage.jpg', 'blob:']]);
    } finally {
      rendre();
    }
  });

  test('sans le droit d’exporter, aucun téléchargement : ni à côté d’un contenu montré, ni à la place d’un aperçu absent (#26949)', async () => {
    const s = await opened(await created({ mayExport: false }));
    await act(async () => s.session.adding.add([secretFile({ name: 'plage.jpg', mimeType: 'image/jpeg' }), secretFile()], 'u:lea'));
    await s.press('[data-kernel-tab="IMAGE"]');
    await s.press('[data-kernel-entry]');
    await s.shows('[data-kernel-shown="image"]');
    expect([s.find('[data-kernel-action="delete-shown"]') === null, s.find('[data-kernel-action="download-shown"]')]).toEqual([false, null]);
    await s.press('[data-kernel-action="close-viewer"]');
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.press('[data-kernel-entry]');
    await s.until('l’aperçu indisponible', () => s.find('[data-kernel-viewer]')?.textContent?.includes('Aperçu indisponible') === true);
    expect([s.find('[data-kernel-viewer] a[download]'), s.find('[data-kernel-viewer] a[href^="blob:"]')]).toEqual([null, null]);
  });

  test('un dossier qui ne se relit pas garde ce qu’il montrait et le dit', async () => {
    const s = await opened();
    await act(async () => s.session.adding.add([secretFile()], 'u:lea'));
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.shows('[data-kernel-entry]');
    s.bench.gateway.answer('/api/v1/me/kernel/items', () => s.bench.gateway.refuse(502, 'BAD_GATEWAY'));
    await act(() => s.bench.vault.library.loadEntries('DOCUMENT'));
    expect([s.find('[data-kernel-entry]') === null, s.find('[data-load-problem]') === null]).toEqual([false, false]);
    s.bench.gateway.restore();
    await s.press('[data-kernel-action="load-retry"]');
    await s.until('la panne levée', () => s.find('[data-load-problem]') === null);
  });

  test('sortir ne laisse à l’écran ni nom ni adresse de contenu', async () => {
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
    try {
      const s = await opened();
      await act(async () => s.session.adding.add([secretFile()], 'u:lea'));
      await s.press('[data-kernel-tab="DOCUMENT"]');
      await s.press('[data-kernel-entry]');
      await s.shows('[data-kernel-action="download"]');
      expect(live.size).toBeGreaterThan(0);
      expect(document.body.textContent).toContain(SECRET_NAME);
      await act(async () => s.bench.vault.lock());
      await s.shows('[data-kernel-code-form]');
      expect(live.size).toBe(0);
      expect(document.body.innerHTML).not.toContain(SECRET_NAME);
      expect(document.body.innerHTML).not.toContain('blob:');
    } finally {
      rendreRetrait();
      rendreCreation();
    }
  });

  test('un dossier à code propre demande son code ; ailleurs, il ne montre rien', async () => {
    const bench = await created();
    const owner = bench.another();
    await owner.unlock(CODE);
    await owner.library.add(secretFile());
    expect(await owner.setOwnCode(FOLDER_CODE, 'DOCUMENT')).toBe(null);
    await owner.leave();
    const s = await opened(bench);
    expect(document.body.textContent).not.toContain(SECRET_NAME);
    await s.press('[data-kernel-tab="DOCUMENT"]');
    await s.says('Saisis le code du dossier Documents');
    await s.press('[data-kernel-action="code-kind"]');
    await s.typeCode(FOLDER_CODE);
    await s.says(SECRET_NAME);
  });

  test('changer le code : l’ancien n’ouvre plus, le nouveau ouvre', async () => {
    const s = await opened();
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-setting="code"]');
    await s.typeCode('montagne-58-vent');
    await s.shows('[data-kernel-new-code="confirm"]');
    await s.typeCode('montagne-58-vent');
    await s.shows('[data-kernel-settings="home"]');
    const other = s.bench.another();
    expect((await other.unlock(CODE)).kind).toBe('wrong');
    expect((await other.unlock('montagne-58-vent')).kind).toBe('opened');
  });

  test('détruire demande le mot et le mot de passe du compte', async () => {
    const s = await opened();
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-setting="destroy"]');
    const submit = (): HTMLButtonElement | null => s.host.querySelector('[data-kernel-destroy] button[type="submit"]');
    mounter.type(s.host, '[data-kernel-destroy] input[type="text"]', 'SUPPRIMER');
    expect(submit()?.disabled).toBe(true);
    mounter.type(s.host, '[data-kernel-destroy] input[type="password"]', 'mot-de-passe');
    expect(submit()?.disabled).toBe(false);
    await act(async () => void s.host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await s.says('Ton Kernel a été détruit');
  });
});

describe('un compte sans mot de passe est mené à en créer un, dès l’ouverture (#26091)', () => {
  const account = (hasPassword: boolean) => ({ user: { id: 'lea', security: { hasPassword } } });

  test('ni mot à taper ni mot de passe inventé ; le lien part au geste, et le retour sur l’onglet relit le compte', async () => {
    const s = await opened();
    const { gateway } = s.bench;
    gateway.answer('/api/v1/me', () => gateway.ok(account(false)));
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-setting="destroy"]');
    await s.says('Crée d’abord le tien');
    expect(s.find('[data-kernel-destroy] input')).toBeNull();
    expect(s.seen.links).toBe(0);
    await s.button('Créer un mot de passe');
    expect(s.seen.links).toBe(1);
    await s.says('Un courriel pour créer ton mot de passe');
    gateway.answer('/api/v1/me', () => gateway.ok(account(true)));
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await s.shows('[data-kernel-destroy] input[type="password"]');
  });

  test('une passerelle qui ne le dit qu’à l’effacement y mène aussi', async () => {
    const s = await opened();
    const { gateway } = s.bench;
    gateway.answer('/api/v1/me/kernel/destroy', () => gateway.refuse(409, 'PASSWORD_NOT_SET'));
    await s.press('[data-kernel-action="settings"]');
    await s.press('[data-kernel-setting="destroy"]');
    mounter.type(s.host, '[data-kernel-destroy] input[type="text"]', 'SUPPRIMER');
    mounter.type(s.host, '[data-kernel-destroy] input[type="password"]', 'inventé');
    await act(async () => void s.host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await s.button('Créer un mot de passe');
    expect(s.seen.links).toBe(1);
  });

  test('un compte qui en a un, ou une réponse qui ne le dit pas, garde le formulaire', async () => {
    for (const reply of [account(true), { user: { id: 'lea' } }]) {
      const s = await opened();
      const { gateway } = s.bench;
      gateway.answer('/api/v1/me', () => gateway.ok(reply));
      await s.press('[data-kernel-action="settings"]');
      await s.press('[data-kernel-setting="destroy"]');
      await s.until('le compte lu', () => gateway.seen.some(({ path }) => path.startsWith('/api/v1/me?')));
      await act(() => settle(5));
      expect(s.find('[data-kernel-destroy] input[type="password"]')).not.toBeNull();
      await mounter.unmountAll();
    }
  });
});

test('l’écran se rend en arabe', async () => {
  const s = await screen(undefined, 'ar');
  await s.says(kernelTextOf('ar').say('kernel.setup.welcome.title'));
});

describe('un secret en cours de saisie s’oublie quand l’onglet se masque', () => {
  const typed = (s: Awaited<ReturnType<typeof screen>>, selector: string): string => (s.find(selector) as HTMLInputElement | null)?.value ?? 'absent';

  test('le code du Kernel, que les gestionnaires de mots de passe ignorent aussi', async () => {
    const s = await screen(await created());
    const field = '[data-kernel-code-form] input';
    await s.shows(field);
    mounter.type(s.host, field, CODE);
    expect(typed(s, field)).toBe(CODE);
    expect(s.find(field)?.getAttribute('autocomplete')).toBe('one-time-code');
    expect(s.find(field)?.hasAttribute('data-1p-ignore')).toBe(true);
    await turn('hidden');
    await turn('visible');
    await s.shows(field);
    expect(typed(s, field)).toBe('');
  });

  test('le mot de passe du compte, dans la destruction', async () => {
    const bench = await created();
    bench.gateway.setFailures(4);
    const s = await screen(bench);
    await s.typeCode('faux-code-3');
    await s.press('[data-kernel-action="not-me"]');
    const field = '[data-kernel-destroy] input[type="password"]';
    await s.shows(field);
    mounter.type(s.host, field, 'mot-de-passe');
    expect(typed(s, field)).toBe('mot-de-passe');
    await turn('hidden');
    expect(typed(s, field)).toBe('');
  });

  test('un code de dossier posé dont ni la réponse ni le statut ne sont revenus : l’écran cesse de le dire « pas posé » dès qu’il le sait', async () => {
    const s = await screen();
    const { gateway } = s.bench;
    await s.press('[data-kernel-action="begin"]');
    await s.button('Continuer');
    await s.typeCode(CODE);
    await s.typeCode(CODE);
    await s.press('[data-kernel-consent]');
    await s.button('Continuer');
    await s.press('[data-kernel-folder="VIDEO"]');
    await s.press('[data-kernel-action="create"]');
    gateway.answer('/api/v1/me/kernel/code/finish', () => {
      const request = gateway.seen.at(-1);
      if (request === undefined) throw new Error('attendu');
      gateway.respond(request);
      gateway.answer('/api/v1/me/kernel', () => gateway.refuse(502, 'BAD_GATEWAY'));
      return gateway.refuse(502, 'BAD_GATEWAY');
    });
    const message = document.body.appendChild(document.createElement('textarea'));
    for (const digit of FOLDER_DIGITS) await act(async () => void message.dispatchEvent(new KeyboardEvent('keydown', { key: digit, bubbles: true })));
    message.remove();
    expect(s.host.querySelector('[data-kernel-dots]')?.getAttribute('data-kernel-dots')).toBe('0');
    for (const digit of FOLDER_DIGITS) await s.press(`[data-kernel-key="${digit}"]`);
    await s.shows('[data-kernel-setup="folder-confirm"]');
    for (const digit of FOLDER_DIGITS) await s.press(`[data-kernel-key="${digit}"]`);
    await s.says('Vidéos s’ouvrent encore avec le code du Kernel');
    gateway.restore();
    await turn('hidden');
    await turn('visible');
    await s.shows('[data-kernel-code-form]');
    expect(s.host.textContent).not.toContain('s’ouvrent encore avec le code du Kernel');
  });

  test('créé puis refermé avant de poser un code de dossier : l’écran nomme le dossier resté sous le code du Kernel', async () => {
    const s = await screen();
    await s.press('[data-kernel-action="begin"]');
    await s.button('Continuer');
    await s.typeCode(CODE);
    await s.typeCode(CODE);
    await s.press('[data-kernel-consent]');
    await s.button('Continuer');
    await s.press('[data-kernel-folder="VIDEO"]');
    await s.press('[data-kernel-action="create"]');
    for (let turnOf = 0; turnOf < 2; turnOf += 1) {
      for (const digit of FOLDER_DIGITS) await s.press(`[data-kernel-key="${digit}"]`);
      if (turnOf === 0) await s.shows('[data-kernel-setup="folder-confirm"]');
      if (turnOf === 0) s.bench.gateway.answer('/api/v1/me/kernel/setup/finish', async () => {
        const request = s.bench.gateway.seen.at(-1);
        if (request === undefined) throw new Error('attendu');
        await turn('hidden');
        return s.bench.gateway.respond(request);
      });
    }
    await s.shows('[data-kernel-action="unposed-understood"]');
    expect(s.host.textContent).toContain('Vidéos s’ouvrent encore avec le code du Kernel');
    expect(s.bench.gateway.sessions.size).toBe(0);
    await turn('visible');
    await s.press('[data-kernel-action="unposed-understood"]');
    await s.shows('[data-kernel-code-form]');
  });
});

test('un autre compte remonte tout l’écran : l’ancien coffre part avec lui', async () => {
  const s = await screen();
  await s.press('[data-kernel-action="begin"]');
  await s.shows('[data-kernel-kind]');
  await s.become('u:tom');
  await s.shows('[data-kernel-action="begin"]');
  expect(s.made()).toBe(2);
});
