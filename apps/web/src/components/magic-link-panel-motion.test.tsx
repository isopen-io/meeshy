import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { ApiResult } from '@/lib/api/http';
import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { MagicLinkPanel, type MagicLinkPanelDeps } from './magic-link-panel';

/**
 * LE PANNEAU DU LIEN MAGIQUE CHANGE D'ÉTAPE EN FONDU (#18322) — comme
 * `withAnimation(MeeshyAnimation.springDefault)` de `MagicLinkView.swift` :
 * « Recevoir un lien » fait entrer l'écran « e-mail envoyé » en fondu, et
 * Annuler fait revenir la saisie de même. La première peinture, elle, n'est
 * pas un changement d'étape : elle ne joue rien. Un refus entre en glissant
 * depuis le haut.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const depsAnswering = (reply: ApiResult<{ expiresInSeconds: number }>): MagicLinkPanelDeps => ({
  request: (async () => reply) as MagicLinkPanelDeps['request'],
  clock: { subscribe: () => () => undefined },
  now: () => 1000,
});

const form = (host: ParentNode) => host.querySelector('form') as HTMLFormElement;

describe('MagicLinkPanel — le passage d’une étape à l’autre est animé', () => {
  test('à l’ouverture, la saisie paraît sans mouvement', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={depsAnswering({ ok: true, status: 200, data: { expiresInSeconds: 600 } })} />);
    expect(form(host).hasAttribute('data-layer-motion')).toBe(false);
  });

  test('« Recevoir un lien » fait entrer « e-mail envoyé » en fondu, Annuler fait revenir la saisie de même', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={depsAnswering({ ok: true, status: 200, data: { expiresInSeconds: 600 } })} />);
    mounter.type(host, '#magic-link-email', 'reader@example.com');
    await mounter.submit(host);
    await mounter.settle();

    const sent = [...host.querySelectorAll('h2')].find((title) => title.textContent === translate('fr', 'emailSent.title'));
    expect(sent?.closest('[data-layer-motion]')).not.toBeNull();

    const cancel = [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === translate('fr', 'magicLink.cancel'));
    await mounter.click(cancel ?? null);
    expect(form(host).hasAttribute('data-layer-motion')).toBe(true);
  });

  test('un refus entre en glissant depuis le haut', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={depsAnswering({ ok: false, status: 500, error: 'boom' })} />);
    mounter.type(host, '#magic-link-email', 'reader@example.com');
    await mounter.submit(host);
    await mounter.settle();

    const refusal = host.querySelector('[role="alert"]') as HTMLElement;
    expect(refusal.hasAttribute('data-layer-motion')).toBe(true);
    expect(refusal.style.getPropertyValue('--layer-shift')).toMatch(/^0 -/);
  });
});

describe('MagicLinkPanel — l’attente montée par l’hôte, et ce qui y paraît (#25365)', () => {
  const sent = { deadline: { startedAt: 1000, expiresInSeconds: 600 }, pendingSessionToken: null };
  const expired = { deadline: { startedAt: 1000 - 601_000, expiresInSeconds: 600 }, pendingSessionToken: null };
  const ok = depsAnswering({ ok: true, status: 200, data: { expiresInSeconds: 600 } });
  const named = (host: ParentNode, key: Parameters<typeof translate>[1]) =>
    [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === translate('fr', key)) ?? null;

  test('l’attente que l’hôte monte (la connexion) entre en fondu', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} initialEmail="reader@example.com" sent={sent} />);
    const title = [...host.querySelectorAll('h2')].find((node) => node.textContent === translate('fr', 'emailSent.title'));
    expect(title?.closest('[data-layer-motion]')).not.toBeNull();
  });

  test('« Renvoyer » et « Annuler » répondent au doigt', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} initialEmail="reader@example.com" sent={sent} />);
    expect(named(host, 'magicLink.resend')?.className).toContain('btn-press-fade');
    expect(named(host, 'magicLink.cancel')?.className).toContain('btn-press');
  });

  test('« Lien expiré » glisse depuis le haut, comme tout refus', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} initialEmail="reader@example.com" sent={expired} />);
    const alert = [...host.querySelectorAll<HTMLElement>('[role="alert"]')].find((node) => node.textContent === translate('fr', 'magicLink.linkExpired'));
    expect(alert?.hasAttribute('data-layer-motion')).toBe(true);
    expect(alert?.style.getPropertyValue('--layer-shift')).toBe('0 -6px');
  });

  test('sans titre (l’écran plein le porte déjà), la phrase seule, le (i) après son dernier mot', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} titled={false} />);
    expect(host.querySelector('h2')).toBeNull();
    const lead = host.querySelector('[data-magic-link-lead]');
    expect(lead?.textContent).toContain(translate('fr', 'magicLink.lead'));
    expect(lead?.querySelector('button')).not.toBeNull();
  });

  test('sans titre, le (i) garde sa cible de 44 px sans écarter les lignes de la phrase', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} titled={false} />);
    const info = host.querySelector<HTMLElement>('[data-magic-link-lead] button');
    expect(info?.style.marginBlock).toBe('-12px');
  });

  test('avec titre (la connexion, l’inscription), le h2 reste', async () => {
    const host = await mounter.mount(<MagicLinkPanel deps={ok} />);
    expect(host.querySelector('h2')?.textContent).toContain(translate('fr', 'magicLink.title'));
  });
});

describe('MagicLinkPanel — « Renvoyer » montre son résultat (#25365)', () => {
  const expired = { deadline: { startedAt: 1000 - 601_000, expiresInSeconds: 600 }, pendingSessionToken: null };
  const resend = (host: ParentNode) =>
    [...host.querySelectorAll('button')].find((button) => button.textContent?.trim() === translate('fr', 'magicLink.resend')) ?? null;

  test('un renvoi refusé se dit sur l’écran d’attente', async () => {
    const host = await mounter.mount(
      <MagicLinkPanel deps={depsAnswering({ ok: false, status: 500, error: 'boom' })} initialEmail="reader@example.com" sent={expired} />,
    );
    await mounter.click(resend(host));
    await mounter.settle();
    const alerts = [...host.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
    expect(alerts.some((text) => text !== translate('fr', 'magicLink.linkExpired') && (text ?? '').length > 0)).toBe(true);
  });

  test('pendant le renvoi, le bouton est occupé et tourne une roue', async () => {
    const pending: MagicLinkPanelDeps = { request: (() => new Promise(() => undefined)) as MagicLinkPanelDeps['request'], clock: { subscribe: () => () => undefined }, now: () => 1000 };
    const host = await mounter.mount(<MagicLinkPanel deps={pending} initialEmail="reader@example.com" sent={expired} />);
    await mounter.click(resend(host));
    const button = [...host.querySelectorAll('button')].find((node) => node.getAttribute('aria-label') === translate('fr', 'magicLink.resend.label'));
    expect(button?.getAttribute('aria-busy')).toBe('true');
    expect(button?.querySelector('[data-auth-busy], [role="progressbar"]')).not.toBeNull();
  });
});
