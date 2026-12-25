import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { kernelTextOf, loadKernelCatalog } from '@/lib/i18n-kernel';
import { kernelIncoming } from '@/lib/kernel/kernel-incoming';
import { createKernelSession } from '@/lib/kernel/kernel-session';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { CODE, FOLDER_CODE, kernelBench, SECRET_NAME, SECRET_TEXT, secretFile, settle } from '@/test-support/kernel-bench';

import { KernelScreen } from './kernel-screen';

const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await Promise.all([loadKernelCatalog('fr'), loadKernelCatalog('ar')]);
});
afterEach(() => mounter.unmountAll());
afterAll(() => releaseHappyDomIfRegistered());

type Bench = Awaited<ReturnType<typeof kernelBench>>;

async function screen(given?: Bench, language: 'fr' | 'ar' = 'fr') {
  const bench = given ?? (await kernelBench());
  const session = createKernelSession({ createVault: () => bench.vault, identity: () => 'u:lea', watchIdentity: () => () => undefined, watchState: () => () => undefined, document, window });
  const seen = { left: 0, links: 0 };
  const host = await mounter.mount(
    <KernelScreen
      session={session}
      text={kernelTextOf(language)}
      names={['lea', 'Léa Martin']}
      sendPasswordLink={() => {
        seen.links += 1;
        return Promise.resolve(true);
      }}
      onLeave={() => {
        seen.left += 1;
      }}
      readFile={async (file) => kernelIncoming({ source: file, name: file.name, mimeType: file.type })}
    />,
  );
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
  return { bench, host, seen, session, find, shows, says, press, button, typeCode, until };
}

const created = async (): Promise<Bench> => {
  const bench = await kernelBench();
  const phone = bench.another();
  await phone.create(CODE, 'alphanumeric');
  await phone.leave();
  return bench;
};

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
    await s.press('[data-kernel-action="final-continue"]');
    await s.typeCode('faux-code-3');
    await s.says('Ton Kernel a été détruit');
    await s.press('[data-kernel-action="recreate"]');
    await s.shows('[data-kernel-setup="welcome"]');
  });
});

describe('dedans', () => {
  const opened = async (bench?: Bench) => {
    const s = await screen(bench ?? (await created()));
    await s.typeCode(CODE);
    await s.shows('[data-kernel-home]');
    return s;
  };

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

  test('sortir ne laisse à l’écran ni nom ni adresse de contenu', async () => {
    const live = new Set<string>();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (source) => {
      const url = createObjectURL.call(URL, source);
      live.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      live.delete(url);
      revokeObjectURL.call(URL, url);
    };
    try {
      const s = await opened();
      await act(async () => s.session.adding.add([secretFile()]));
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
      Object.assign(URL, { createObjectURL, revokeObjectURL });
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

test('l’écran se rend en arabe', async () => {
  const s = await screen(undefined, 'ar');
  await s.says(kernelTextOf('ar').say('kernel.setup.welcome.title'));
});
