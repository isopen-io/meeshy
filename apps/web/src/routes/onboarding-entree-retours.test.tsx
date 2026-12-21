import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { act } from 'react';

import type { OnboardingSuggestion } from '@meeshy/shared/types/onboarding';
import type { FriendActionOutcome } from '@/lib/api/friend-actions';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadOnboardingCatalog, translateOnboarding } from '@/lib/i18n-onboarding-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { FriendsCard, GlobalCard, LanguagesCard } from './onboarding-cards';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, rerender, unmountAll, click } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/onboarding' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadOnboardingCatalog('fr'), loadInterfaceCatalog('fr')]);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => unmountAll());

const host = { lang: 'fr' as const, online: true, points: 0 };
const text = (key: 'onboarding.offline') => translateOnboarding('fr', key);

const aicha: OnboardingSuggestion = { id: 'u-aicha', displayName: 'Aïcha', username: 'aicha', avatarUrl: null, languages: ['fr'] };

function deferred() {
  let settle: (outcome: FriendActionOutcome) => void = () => undefined;
  const promise = new Promise<FriendActionOutcome>((resolve) => {
    settle = resolve;
  });
  return { promise, settle: (outcome: FriendActionOutcome) => act(async () => settle(outcome)) };
}

const addButton = (root: ParentNode) => root.querySelector<HTMLButtonElement>('[data-onb-person="u-aicha"] [data-onb-action="friends.add"]');

describe('premiers pas, « Ajouter » répond avant le réseau (#25365)', () => {
  test('réseau en attente : le bouton dit déjà « Ajouté » ; succès : la demande compte', async () => {
    const pending = deferred();
    const sent: string[] = [];
    const root = await mount(
      <FriendsCard host={host} suggestions={[aicha]} alreadySent={[]} reward={5} add={() => pending.promise} onSent={(id) => sent.push(id)} onDone={() => undefined} onLater={() => undefined} />,
    );
    await click(addButton(root));
    expect(addButton(root)?.getAttribute('aria-pressed')).toBe('true');
    expect(addButton(root)?.disabled).toBe(false);
    await pending.settle('done');
    expect(sent).toEqual(['u-aicha']);
  });

  test('échec : le bouton revient et la ligne dit l’échec', async () => {
    const pending = deferred();
    const root = await mount(
      <FriendsCard host={host} suggestions={[aicha]} alreadySent={[]} reward={5} add={() => pending.promise} onSent={() => undefined} onDone={() => undefined} onLater={() => undefined} />,
    );
    await click(addButton(root));
    await pending.settle('failed');
    expect(addButton(root)?.getAttribute('aria-pressed')).toBe('false');
    expect(root.querySelector('.onb-person-error')).not.toBeNull();
  });

  test('un double appui n’envoie qu’une demande', async () => {
    const pending = deferred();
    let calls = 0;
    const root = await mount(
      <FriendsCard host={host} suggestions={[aicha]} alreadySent={[]} reward={5} add={() => ((calls += 1), pending.promise)} onSent={() => undefined} onDone={() => undefined} onLater={() => undefined} />,
    );
    await click(addButton(root));
    await click(addButton(root));
    expect(calls).toBe(1);
  });
});

describe('premiers pas, les notes de résultat glissent (#25365)', () => {
  test('l’échec d’enregistrement des langues entre en mouvement', async () => {
    const root = await mount(
      <LanguagesCard host={host} initialPrimary="fr" initialSecondary={null} save={async () => 'failed'} onDone={() => undefined} onLater={() => undefined} />,
    );
    await click(root.querySelector<HTMLElement>('.onb-chips button'));
    await click(root.querySelector<HTMLElement>('[data-onb-action="languages.confirm"]'));
    const alert = root.querySelector<HTMLElement>('.onb-error[role="alert"]');
    expect(alert?.hasAttribute('data-layer-motion')).toBe(true);
    expect(alert?.style.getPropertyValue('--layer-shift')).toBe('0 -6px');
  });
});

describe('premiers pas, « Continuer » ne compte que les demandes accusées', () => {
  test('une demande encore en vol puis refusée : « Continuer » remet à plus tard', async () => {
    const pending = deferred();
    const outcomes: string[] = [];
    const root = await mount(
      <FriendsCard
        host={host}
        suggestions={[aicha]}
        alreadySent={[]}
        reward={5}
        add={() => pending.promise}
        onSent={() => undefined}
        onDone={() => outcomes.push('done')}
        onLater={() => outcomes.push('later')}
      />,
    );
    await click(addButton(root));
    expect(addButton(root)?.getAttribute('aria-pressed')).toBe('true');
    expect(root.querySelector('[data-onb-action="friends.later"]')).not.toBeNull();
    await click(root.querySelector<HTMLElement>('[data-onb-action="friends.continue"]'));
    await pending.settle('failed');
    expect(outcomes).toEqual(['later']);
  });

  test('accusée : le compteur monte et « Continuer » valide l’étape', async () => {
    const pending = deferred();
    const outcomes: string[] = [];
    const root = await mount(
      <FriendsCard
        host={host}
        suggestions={[aicha]}
        alreadySent={[]}
        reward={5}
        add={() => pending.promise}
        onSent={() => undefined}
        onDone={() => outcomes.push('done')}
        onLater={() => outcomes.push('later')}
      />,
    );
    await click(addButton(root));
    expect(root.querySelector('.onb-friends-count')?.textContent).toContain('0');
    await pending.settle('done');
    expect(root.querySelector('.onb-friends-count')?.textContent).toContain('1');
    await click(root.querySelector<HTMLElement>('[data-onb-action="friends.continue"]'));
    expect(outcomes).toEqual(['done']);
  });
});

describe('premiers pas, le salut hors ligne ne le dit qu’une fois', () => {
  const card = (online: boolean, send: (content: string) => Promise<'sent' | 'failed' | 'offline'>) => (
    <GlobalCard
      host={{ ...host, online }}
      available
      alreadySent={false}
      reward={5}
      name="Maya"
      languagesLabel="français"
      pick={() => 0}
      send={send}
      onReward={() => undefined}
      onDone={() => undefined}
      onLater={() => undefined}
    />
  );

  test('coupé pendant l’envoi : une seule note, et rien ne reste au retour du réseau', async () => {
    const send = async () => 'offline' as const;
    const root = await mount(card(true, send));
    await click(root.querySelector<HTMLElement>('[data-onb-action="global.send"]'));
    await rerender(root, card(false, send));
    expect(root.querySelectorAll('.onb-note').length).toBe(1);
    expect(root.querySelector('.onb-error')).toBeNull();
    await rerender(root, card(true, send));
    expect(root.querySelector('.onb-note')).toBeNull();
    expect(root.querySelector('.onb-error')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-onb-action="global.send"]')?.disabled).toBe(false);
  });

  test('le réseau tombe sans que l’appareil le sache : le geste ne reste pas muet', async () => {
    const root = await mount(card(true, async () => 'offline'));
    await click(root.querySelector<HTMLElement>('[data-onb-action="global.send"]'));
    expect(root.querySelector('.onb-error[role="alert"]')?.textContent).toBe(text('onboarding.offline'));
  });

  test('un vrai échec se dit dans l’alerte', async () => {
    const root = await mount(card(true, async () => 'failed'));
    await click(root.querySelector<HTMLElement>('[data-onb-action="global.send"]'));
    expect(root.querySelector('.onb-error[role="alert"]')?.textContent?.length).toBeGreaterThan(0);
  });
});
