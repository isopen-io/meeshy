import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadModerationVisibilityCatalog } from '@/lib/i18n-moderation-visibility-catalog';
import { reasonRuleOf } from '@/lib/view/content-removal';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ModerationVisibilitySheet } from './moderation-visibility-sheet';

/** #26974 — le niveau d'abord, PUIS la raison : obligatoire pour MODERATOR et ADMIN, facultative pour ADMIN (l’auteur toujours prévenu) et pour BIGBOSS (prévenu si elle est écrite). */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadModerationVisibilityCatalog('fr')]);
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
const mounter = createActMounter();
afterEach(() => mounter.unmountAll());

const OPTIONAL = 'Avec un motif, l’auteur est prévenu. Sans motif, il ne l’est pas.';
const TOLD = 'L’auteur sera prévenu, avec ou sans motif.';
const REQUIRED = 'L’auteur sera prévenu du motif.';

const open = async (role: string) => {
  const journal: (readonly [string, string | null] | 'cancel')[] = [];
  const host = await mounter.mount(
    <ModerationVisibilitySheet audiences={['CLOSE', 'PRIVATE']} reasonRule={reasonRuleOf(role)} onConfirm={(visibility, reason) => journal.push([visibility, reason])} onCancel={() => journal.push('cancel')} />,
  );
  const choices = [...host.querySelectorAll('[data-moderation-audience-name]')].map((row) => row.textContent);
  await mounter.click(host.querySelector('[data-moderation-audience="CLOSE"]'));
  const accept = () => host.querySelector<HTMLButtonElement>('[data-content-removal="confirm"]');
  return { journal, host, choices, accept };
};

describe('ModerationVisibilitySheet', () => {
  test('les niveaux offerts portent leur nom ; en choisir un ouvre la raison, sans rien envoyer', async () => {
    const { choices, host, accept, journal } = await open('BIGBOSS');
    expect(choices).toEqual(['Proches', 'Privé']);
    expect(host.textContent).toContain('Visibilité : Proches');
    expect(accept()?.textContent).toBe('Accepter');
    expect(journal).toEqual([]);
  });

  test('BIGBOSS accepte sans raison, et lit quand l’auteur est prévenu', async () => {
    const { host, accept, journal } = await open('BIGBOSS');
    expect(host.textContent).toContain(OPTIONAL);
    expect(host.textContent).not.toContain(REQUIRED);
    await mounter.click(accept());
    expect(journal).toEqual([['CLOSE', null]]);
  });

  test('BIGBOSS : une raison trop courte bloque, elle n’est jamais ignorée ; complète, elle part', async () => {
    const { host, accept, journal } = await open('BIGBOSS');
    mounter.type(host, '[data-content-removal-reason]', ' ab ');
    expect(accept()?.disabled).toBe(true);
    expect(host.querySelector('[data-content-removal-bounds]')?.textContent).toContain('Au moins 3');
    mounter.type(host, '[data-content-removal-reason]', ' Hors sujet ');
    await mounter.click(accept());
    expect(journal).toEqual([['CLOSE', 'Hors sujet']]);
  });

  test('ADMIN accepte sans raison, et lit que l’auteur sera prévenu de toute façon ; trop courte, elle bloque', async () => {
    const { host, accept, journal } = await open('ADMIN');
    expect(host.textContent).toContain('facultatif');
    expect(host.textContent).toContain(TOLD);
    expect(host.textContent).not.toContain(OPTIONAL);
    mounter.type(host, '[data-content-removal-reason]', 'ab');
    expect(accept()?.disabled).toBe(true);
    mounter.type(host, '[data-content-removal-reason]', '');
    await mounter.click(accept());
    expect(journal).toEqual([['CLOSE', null]]);
  });

  test('MODERATOR écrit la raison, et sait que l’auteur la lira', async () => {
    const { host, accept, journal } = await open('MODERATOR');
    expect(host.textContent).toContain(REQUIRED);
    expect(host.textContent).not.toContain('facultatif');
    expect(accept()?.disabled).toBe(true);
    mounter.type(host, '[data-content-removal-reason]', 'ab');
    expect(accept()?.disabled).toBe(true);
    mounter.type(host, '[data-content-removal-reason]', 'Hors sujet');
    await mounter.click(accept());
    expect(journal).toEqual([['CLOSE', 'Hors sujet']]);
  });

  test('« Annuler » n’envoie rien', async () => {
    const { host, journal } = await open('BIGBOSS');
    await mounter.click(host.querySelector('[data-content-removal="cancel"]'));
    expect(journal).toEqual(['cancel']);
  });
});
