import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer, type CommentComposerResult } from './comment-composer';

/**
 * #9670 — **LA LIMITE DU JOUR SE DIT AVEC SON HEURE.** Le port des commentaires
 * rend `dailyLimit` à côté de la clé sans heure ; le composeur dit la phrase
 * datée, rend le texte au champ, et ne la confond pas avec l'échec générique.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;

afterEach(async () => {
  if (root !== undefined) await act(async () => root?.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

async function monter(result: CommentComposerResult): Promise<HTMLDivElement> {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(<CommentComposer language="fr" canWrite onSend={async () => result} />));
  return container;
}

const champ = (host: HTMLElement) => {
  const el = host.querySelector<HTMLTextAreaElement>('[data-comment-field]');
  if (el === null) throw new Error('champ absent');
  return el;
};

async function envoyer(host: HTMLElement, texte: string): Promise<void> {
  await act(async () => champ(host).focus());
  await act(async () => {
    champ(host).value = texte;
    champ(host).dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    champ(host).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  });
}

const avis = (host: HTMLElement) => host.querySelector<HTMLElement>('[data-comment-notice]');

describe('le composeur dit la limite du jour (#9670)', () => {
  test('avec l’heure de reprise : la phrase datée, en refus, et le texte revient au champ', async () => {
    const host = await monter({
      ok: false,
      message: 'post.daily_limit.comment.untimed',
      dailyLimit: { gesture: 'comment', resetAt: '2026-12-07T23:00:00.000Z' },
    });
    await envoyer(host, 'encore un');
    expect(avis(host)?.textContent).toContain('Limite de commentaires atteinte — vos étincelles ne bougent pas. Reprise à ');
    expect(avis(host)?.getAttribute('data-comment-notice-issue')).toBe('refused');
    expect(champ(host).value).toBe('encore un');
  });

  test('sans heure servie : la phrase du jour, jamais « Reprise à »', async () => {
    const host = await monter({ ok: false, message: 'post.daily_limit.comment.untimed', dailyLimit: { gesture: 'comment', resetAt: null } });
    await envoyer(host, 'encore un');
    expect(avis(host)?.textContent).toContain('Limite de commentaires du jour atteinte');
    expect(avis(host)?.textContent).not.toContain('Reprise');
  });
});
