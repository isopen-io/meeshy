import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import { attachmentSrc } from '@/lib/api/media-url';
import { loadOnboardingCatalog } from '@/lib/i18n-onboarding-catalog';
import { loadOnboardingProfileCatalog } from '@/lib/i18n-onboarding-profile-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ProfileCard, type ProfileImageUpload } from './onboarding-profile';
import type { ProfileImageKind } from '@/lib/api/profile';
import type { EntityImageEditProps } from '@/components/entity-image-retouch';

/**
 * « MONTRE-TOI » (#17237) — la carte facultative de l'accueil qui conseille
 * une photo et une bannière : l'image choisie s'affiche AUSSITÔT, l'échec
 * revient à l'état d'avant avec « Réessayer », et le bouton principal dit
 * « Plus tard » tant que rien n'est posé.
 */

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/onboarding' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadOnboardingCatalog('fr'), loadOnboardingProfileCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

type Call = {
  readonly kind: ProfileImageKind;
  readonly file: Blob;
  readonly resolve: (outcome: ProfileImageUpload) => void;
  readonly report: (fraction: number) => void;
};

/** Ce que la retouche rend : une image NEUVE, jamais le fichier choisi. */
const edited = (kind: ProfileImageKind) => new File(['jpeg'], `${kind}-retouche.jpg`, { type: 'image/jpeg' });

/** La retouche de la capture, remplacée par ses deux issues — son vrai
 * comportement est témoigné par `entity-image-retouch.test.tsx`. */
function FakeRetouch({ file, format, onDone, onCancel }: EntityImageEditProps) {
  return (
    <div data-fake-retouch={format} data-fake-source={file.name}>
      <button type="button" data-fake-done onClick={() => onDone(edited(format))} />
      <button type="button" data-fake-cancel onClick={onCancel} />
    </div>
  );
}

type Bench = {
  readonly preview?: () => Promise<string | null>;
  readonly decode?: (src: string) => Promise<void>;
  readonly banner?: string | null;
};

function bench({ preview = async () => 'blob:local', decode, banner = null }: Bench = {}) {
  const calls: Call[] = [];
  const outcomes: ('done' | 'skipped')[] = [];
  const upload = (kind: ProfileImageKind, file: Blob, report: (fraction: number) => void) =>
    new Promise<ProfileImageUpload>((resolve) => {
      calls.push({ kind, file, resolve, report });
    });
  const element = (
    <ProfileCard
      host={{ lang: 'fr', online: true, points: 0 }}
      userId="u-maya"
      name="Maya"
      handle="maya"
      avatar={null}
      banner={banner}
      upload={upload}
      preview={preview}
      {...(decode === undefined ? {} : { decode })}
      editor={FakeRetouch}
      undecodable={async () => false}
      onDone={() => outcomes.push('done')}
      onLater={() => outcomes.push('skipped')}
    />
  );
  return { calls, outcomes, element };
}

const action = (host: ParentNode, id: string) => host.querySelector<HTMLButtonElement>(`[data-onb-action="${id}"]`);
const picker = (host: ParentNode, kind: ProfileImageKind) => host.querySelector<HTMLButtonElement>(`[data-onb-profile-pick="${kind}"]`);
const shown = (host: ParentNode, kind: ProfileImageKind) =>
  host.querySelector<HTMLImageElement>(`[data-onb-profile-pick="${kind}"] img`)?.getAttribute('src') ?? null;

async function pick(host: ParentNode, kind: ProfileImageKind) {
  const input = host.querySelector<HTMLInputElement>(`[data-onb-profile-input="${kind}"]`);
  if (input === null) throw new Error(`champ ${kind} absent`);
  const file = new File(['x'], `${kind}.jpg`, { type: 'image/jpeg' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await settle();
  return file;
}

/** Choisir une image, puis « Terminé » dans la retouche : rend l'image retouchée. */
async function choose(host: ParentNode, kind: ProfileImageKind) {
  await pick(host, kind);
  const done = document.querySelector<HTMLButtonElement>(`[data-fake-retouch="${kind}"] [data-fake-done]`);
  if (done === null) throw new Error(`retouche ${kind} absente`);
  await click(done);
  await settle();
}

describe('« Montre-toi » — le conseil et l’aperçu', () => {
  test('la carte conseille, montre les deux bénéfices et nomme ses cibles pour le lecteur d’écran', async () => {
    const { element } = bench();
    const host = await mount(element);
    expect(host.querySelector('[data-onb-card]')?.getAttribute('data-onb-card')).toBe('profile');
    expect(host.textContent).toContain('Montre-toi');
    expect(host.textContent).toContain('Un visage et une bannière : on te reconnaît plus vite.');
    expect(host.textContent).not.toContain('demandes de contact');
    expect(host.textContent).not.toContain('Plus de visibilité');
    expect(host.textContent).not.toContain('Plus de contacts');
    expect(host.querySelector('.onb-profile-perks')).toBeNull();
    expect(host.textContent).toContain('@maya');
    expect(picker(host, 'banner')?.getAttribute('aria-label')).toBe('Choisir une bannière');
    expect(picker(host, 'avatar')?.getAttribute('aria-label')).toBe('Choisir une photo de profil');
  });

  test('rien de posé : le bouton principal dit « Plus tard » et vaut « passée », sans second « Plus tard »', async () => {
    const { element, outcomes } = bench();
    const host = await mount(element);
    expect(action(host, 'profile.continue')?.textContent).toBe('Plus tard');
    expect(action(host, 'profile.later')).toBeNull();
    await click(action(host, 'profile.continue'));
    expect(outcomes).toEqual(['skipped']);
  });
});

describe('« Montre-toi » — le téléversement optimiste', () => {
  test('la bannière choisie s’affiche AUSSITÔT, puis l’image servie ; « Continuer » vaut « faite »', async () => {
    const { element, calls, outcomes } = bench();
    const host = await mount(element);
    await choose(host, 'banner');
    expect(calls.map((call) => ({ kind: call.kind, name: (call.file as File).name }))).toEqual([{ kind: 'banner', name: 'banner-retouche.jpg' }]);
    expect(shown(host, 'banner')).toBe('blob:local');
    expect(host.querySelector('[data-onb-profile-pending="banner"]')).not.toBeNull();
    expect(action(host, 'profile.continue')?.textContent).toBe('Continuer');
    await act(async () => calls[0]?.resolve({ status: 'saved', url: 'https://cdn/banner.jpg' }));
    await settle();
    expect(shown(host, 'banner')).toBe('https://cdn/banner.jpg');
    expect(host.querySelector('[data-onb-profile-pending]')).toBeNull();
    await click(action(host, 'profile.continue'));
    expect(outcomes).toEqual(['done']);
  });

  test('#26814 — l’image choisie reste jusqu’au décodage de l’image servie : la carte ne clignote pas', async () => {
    for (const kind of ['banner', 'avatar'] as const) {
      const decoding: { readonly src: string; readonly done: () => void }[] = [];
      const { element, calls } = bench({ decode: (src) => new Promise((done) => decoding.push({ src, done })) });
      const host = await mount(element);
      await choose(host, kind);
      const served = `/api/v1/attachments/file/2026%2F12%2Fu-maya%2F${kind}.jpg`;
      await act(async () => calls[0]?.resolve({ status: 'saved', url: served }));
      await settle();
      expect(decoding.map(({ src }) => src)).toEqual([attachmentSrc(served)]);
      expect(shown(host, kind)).toBe('blob:local');
      expect(action(host, 'profile.continue')?.textContent).toBe('Continuer');
      await act(async () => decoding[0]?.done());
      await settle();
      expect(shown(host, kind)).toBe(attachmentSrc(served));
      expect(host.querySelector('[data-onb-profile-pending]')).toBeNull();
    }
  });

  test('#26814 — une seconde image choisie pendant le décodage de la première garde sa place', async () => {
    const decoding: (() => void)[] = [];
    const previews = ['blob:une', 'blob:deux'];
    const { element, calls } = bench({ preview: async () => previews.shift() ?? null, decode: () => new Promise((done) => decoding.push(done)) });
    const host = await mount(element);
    await choose(host, 'avatar');
    await act(async () => calls[0]?.resolve({ status: 'saved', url: 'https://cdn/une.jpg' }));
    await settle();
    await choose(host, 'avatar');
    expect(shown(host, 'avatar')).toBe('blob:deux');
    await act(async () => decoding[0]?.());
    await settle();
    expect(shown(host, 'avatar')).toBe('blob:deux');
  });

  test('#26814 — une bannière déjà posée s’affiche à l’adresse de la passerelle, pas à celle de la page', async () => {
    const { element } = bench({ banner: '2026/12/u-maya/banner.jpg' });
    const host = await mount(element);
    expect(shown(host, 'banner')).toBe(attachmentSrc('2026/12/u-maya/banner.jpg'));
  });

  test('#26812 — le cercle du kit tourne pendant la préparation, puis suit la part montée', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await choose(host, 'avatar');
    const ring = () => host.querySelector('[data-onb-profile-pending="avatar"] [data-kit-progress-ring]')?.getAttribute('data-form');
    expect(ring()).toBe('indeterminate');
    await act(async () => calls[0]?.report(0.5));
    expect(ring()).toBe('determinate');
  });

  test('#26812 — une image dont l’aperçu tarde est déjà en route : le voile n’attend pas la vérification', async () => {
    const { element, calls } = bench({ preview: () => new Promise<string | null>(() => undefined) });
    const host = await mount(element);
    await choose(host, 'avatar');
    expect(host.querySelector('[data-onb-profile-pending="avatar"]')).not.toBeNull();
    expect(calls).toHaveLength(0);
  });

  test('une fois une image posée, « Plus tard » reste offert et vaut « passée »', async () => {
    const { element, calls, outcomes } = bench();
    const host = await mount(element);
    await choose(host, 'avatar');
    await act(async () => calls[0]?.resolve({ status: 'saved', url: 'https://cdn/a.jpg' }));
    await settle();
    expect(shown(host, 'avatar')).toBe('https://cdn/a.jpg');
    await click(action(host, 'profile.later'));
    expect(outcomes).toEqual(['skipped']);
  });

  test('l’échec rend l’état d’avant, le dit, et « Réessayer » renvoie le MÊME fichier', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await choose(host, 'avatar');
    const file = calls[0]?.file;
    expect(shown(host, 'avatar')).toBe('blob:local');
    await act(async () => calls[0]?.resolve({ status: 'failed' }));
    await settle();
    expect(shown(host, 'avatar')).toBeNull();
    expect(action(host, 'profile.continue')?.textContent).toBe('Plus tard');
    const alert = host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Ton image n’a pas été enregistrée.');
    await click(action(host, 'profile.retry'));
    expect(calls.map((call) => call.file)).toEqual([file, file]);
    expect(shown(host, 'avatar')).toBe('blob:local');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  test('deux appuis rapides sur « Réessayer » ne lancent qu’un seul téléversement, et le bouton se désactive pendant l’envoi', async () => {
    const resolvers: Array<(url: string | null) => void> = [];
    let deferPreview = false;
    const preview = (): Promise<string | null> =>
      deferPreview
        ? new Promise<string | null>((resolve) => {
            resolvers.push(resolve);
          })
        : Promise.resolve('blob:local');
    const { element, calls } = bench({ preview });
    const host = await mount(element);
    await choose(host, 'avatar');
    const file = calls[0]?.file;
    await act(async () => calls[0]?.resolve({ status: 'failed' }));
    await settle();
    const retry = action(host, 'profile.retry');
    if (retry === null) throw new Error('« Réessayer » absent');
    expect(retry.disabled).toBe(false);
    /* Deux appuis dans le même geste, pendant que l’aperçu n’a pas encore
       répondu : le second ne doit pas ouvrir un second envoi. */
    deferPreview = true;
    act(() => {
      retry.click();
      retry.click();
    });
    expect(calls).toHaveLength(1);
    await act(async () => {
      resolvers.forEach((resolve) => resolve('blob:local'));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.file)).toEqual([file, file]);
    /* Pendant l’envoi, « Réessayer » est désactivé, ou déjà parti. */
    expect(action(host, 'profile.retry')?.disabled ?? true).toBe(true);
    expect(host.querySelector('[data-onb-profile-status]')?.textContent).toBe('Envoi…');
    await act(async () => calls[1]?.resolve({ status: 'saved', url: 'https://cdn/retry.jpg' }));
    await settle();
    expect(shown(host, 'avatar')).toBe('https://cdn/retry.jpg');
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  test('pendant l’envoi, une région polie annonce « Envoi… », et l’annonce se tait à la fin (#17240)', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    const status = () => host.querySelector('[data-onb-profile-status]');
    expect(status()?.getAttribute('role')).toBe('status');
    expect(status()?.getAttribute('aria-live')).toBe('polite');
    expect(status()?.textContent).toBe('');
    await choose(host, 'avatar');
    expect(status()?.textContent).toBe('Envoi…');
    await act(async () => calls[0]?.resolve({ status: 'saved', url: 'https://cdn/a.jpg' }));
    await settle();
    expect(status()?.textContent).toBe('');
  });

  test('un envoi annulé rend l’état d’avant sans message d’erreur', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await choose(host, 'banner');
    await act(async () => calls[0]?.resolve({ status: 'cancelled' }));
    await settle();
    expect(shown(host, 'banner')).toBeNull();
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('« Montre-toi » — l’image passe par la retouche de la capture (#17256)', () => {
  test('choisir une photo ouvre la retouche AU FORMAT de l’avatar, et rien ne part avant « Terminé »', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await pick(host, 'avatar');
    const editor = document.querySelector<HTMLElement>('[data-fake-retouch]');
    expect(editor?.dataset.fakeRetouch).toBe('avatar');
    expect(editor?.dataset.fakeSource).toBe('avatar.jpg');
    expect(calls).toEqual([]);
    expect(host.querySelector('[data-onb-profile-pending]')).toBeNull();
  });

  test('seule l’image RETOUCHÉE part, jamais le fichier choisi', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await choose(host, 'avatar');
    expect(calls.map((call) => ({ kind: call.kind, name: (call.file as File).name }))).toEqual([{ kind: 'avatar', name: 'avatar-retouche.jpg' }]);
    expect(document.querySelector('[data-fake-retouch]')).toBeNull();
  });

  test('Annuler la retouche n’envoie rien et ne pose rien', async () => {
    const { element, calls } = bench();
    const host = await mount(element);
    await pick(host, 'banner');
    await click(document.querySelector<HTMLButtonElement>('[data-fake-cancel]'));
    await settle();
    expect(document.querySelector('[data-fake-retouch]')).toBeNull();
    expect(calls).toEqual([]);
    expect(shown(host, 'banner')).toBeNull();
    expect(action(host, 'profile.continue')?.textContent).toBe('Plus tard');
  });

  test('toucher l’avatar n’ouvre jamais le sélecteur de la bannière', async () => {
    const { element } = bench();
    const host = await mount(element);
    const opened: string[] = [];
    host.querySelectorAll<HTMLInputElement>('[data-onb-profile-input]').forEach((input) =>
      input.addEventListener('click', (event) => {
        event.preventDefault();
        opened.push(input.dataset.onbProfileInput ?? '');
      }),
    );
    await click(picker(host, 'avatar'));
    expect(opened).toEqual(['avatar']);
    await pick(host, 'avatar');
    expect([...document.querySelectorAll<HTMLElement>('[data-fake-retouch]')].map((editor) => editor.dataset.fakeRetouch)).toEqual(['avatar']);
  });
});
