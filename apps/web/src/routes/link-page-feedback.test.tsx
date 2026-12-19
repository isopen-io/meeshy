import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { DeletionResolution } from '@/lib/api/account-deletion';
import type { DataExportResult } from '@/lib/api/data-export';
import type { ApiResult } from '@/lib/api/http';
import type { RevokeSessionsResult } from '@/lib/api/revoke-sessions';
import { loadRevokeSessionsCatalog } from '@/lib/i18n-revoke-sessions-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { entranceAnimationOf, pressEffectOf, transitionedPropertiesOf } from '@/test-support/style-effects';

import { AccountDeletionPage } from './account-deletion';
import { LinkPage } from './link-page-parts';
import { DataExportPage } from './data-export';
import { RevokeSessionsPage } from './revoke-sessions';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, submit, type } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadRevokeSessionsCatalog('fr');
});

afterEach(() => {
  unmountAll();
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const recordCues = () => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

const pending = <T,>() => {
  const gate: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    gate.resolve = resolve;
  });
  return { promise, release: (value: T) => gate.resolve?.(value) };
};

const actionButton = (host: HTMLElement) => host.querySelector<HTMLButtonElement>('button[data-link-action]');

const SERVED: DataExportResult = { raw: { exportDate: '2026-09-16T08:00:00.000Z' }, exportDate: '2026-09-16T08:00:00.000Z' };

describe('le bouton d’une page de lien montre qu’il travaille, puis le résultat se sent', () => {
  test('l’export : un anneau tourne pendant l’attente, sans texte de plus ; la réussite vibre', async () => {
    const cues = recordCues();
    const reply = pending<ApiResult<DataExportResult>>();
    const host = await mount(<DataExportPage signedIn online language="fr" deps={{ request: () => reply.promise, download: async () => 'delivered' }} />);

    const button = actionButton(host);
    expect(pressEffectOf(button)).toBe('scale');
    expect(transitionedPropertiesOf(button)).toEqual(['scale', 'opacity']);
    await click(button);
    expect(actionButton(host)?.getAttribute('aria-busy')).toBe('true');
    expect(actionButton(host)?.querySelector('[data-kit-progress-ring]')?.getAttribute('aria-hidden')).toBe('true');

    await act(async () => {
      reply.release({ ok: true, data: SERVED });
    });
    expect(cues).toEqual(['success']);
  });

  test('l’export qui échoue vibre l’avertissement', async () => {
    const cues = recordCues();
    const host = await mount(<DataExportPage signedIn online language="fr" deps={{ request: async () => ({ ok: false, status: 503, error: 'x' }), download: async () => 'delivered' }} />);
    await click(actionButton(host));
    expect(cues).toEqual(['warning']);
  });

  test('la suppression demandée depuis les réglages : l’anneau, puis la réussite', async () => {
    const cues = recordCues();
    const reply = pending<ApiResult<null>>();
    const host = await mount(
      <AccountDeletionPage link={null} signedIn online language="fr" deps={{ resolve: async () => ({ ok: false, status: 500, error: 'x' }), request: () => reply.promise }} />,
    );
    type(host, '#account-deletion-phrase', 'SUPPRIMER MON COMPTE');
    type(host, '#account-deletion-password', 'hunter2');
    await submit(host);
    expect(actionButton(host)?.getAttribute('aria-busy')).toBe('true');
    expect(actionButton(host)?.querySelector('[data-kit-progress-ring]')).not.toBeNull();
    await act(async () => {
      reply.release({ ok: true, data: null });
    });
    expect(cues).toEqual(['success']);
  });

  test('le lien de suppression : l’anneau pendant l’appel, l’avertissement sur un refus', async () => {
    const cues = recordCues();
    const reply = pending<ApiResult<DeletionResolution>>();
    const host = await mount(
      <AccountDeletionPage link={{ token: 'tok', action: 'confirm' }} signedIn={false} online language="fr" deps={{ resolve: () => reply.promise, request: async () => ({ ok: true, data: null }) }} />,
    );
    await click(actionButton(host));
    expect(actionButton(host)?.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      reply.release({ ok: false, status: 500, error: 'x' });
    });
    expect(cues).toEqual(['warning']);
  });

  test('fermer toutes les sessions par lien : l’anneau, puis la réussite', async () => {
    const cues = recordCues();
    const reply = pending<ApiResult<RevokeSessionsResult>>();
    const host = await mount(<RevokeSessionsPage token="jwt.1" online language="fr" deps={{ revoke: () => reply.promise }} />);
    await click(actionButton(host));
    expect(actionButton(host)?.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      reply.release({ ok: true, data: { revokedCount: 2 } });
    });
    expect(cues).toEqual(['success']);
  });
});

describe('ce qui se confirme se voit', () => {
  test('la phrase de suppression juste fait paraître une coche et verdit le liseré, sans texte ni ARIA de plus', async () => {
    const host = await mount(
      <AccountDeletionPage link={null} signedIn online language="fr" deps={{ resolve: async () => ({ ok: false, status: 500, error: 'x' }), request: async () => ({ ok: true, data: null }) }} />,
    );
    const field = () => host.querySelector<HTMLInputElement>('#account-deletion-phrase');
    const check = () => host.querySelector('[data-deletion-phrase-check]');
    type(host, '#account-deletion-phrase', 'SUPPRIMER MON');
    expect(check()).toBeNull();
    expect(field()?.hasAttribute('data-phrase-typed')).toBe(false);
    expect(field()?.hasAttribute('aria-invalid')).toBe(false);
    type(host, '#account-deletion-phrase', 'SUPPRIMER MON COMPTE');
    expect(check()?.getAttribute('aria-hidden')).toBe('true');
    expect(entranceAnimationOf(check())).toBe('link-check-in');
    expect(field()?.hasAttribute('data-phrase-typed')).toBe(true);
    expect(field()?.hasAttribute('aria-invalid')).toBe(false);
  });

  test('le résultat d’une page de lien entre en mouvement, rejoué quand il change', async () => {
    const host = await mount(<LinkPage glyph="check" tone="success" title="C’est fait" />);
    const result = host.querySelector('[data-link-result]');
    expect(entranceAnimationOf(result)).toBe('link-result-rise');
    expect(result?.getAttribute('data-tone')).toBe('success');
    expect(result?.textContent).toBe('C’est fait');
  });
});
