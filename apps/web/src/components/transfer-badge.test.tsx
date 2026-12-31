import { act, Profiler } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { downloadProgressStore } from '@/lib/media/download-progress';
import { abortSend, cancellableUpload, isUploading } from '@/lib/send/send-cancel';
import { sendProgressStore } from '@/lib/send/send-progress';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PieceTransfer, TransferBadge } from './transfer-badge';

/**
 * #25141 — « SI LE CONTENU EST LOURD, LE DÉTAIL DE L'UPLOAD SE FAIT SUR LE
 * CONTENU MÊME, TOUT COMME SON TÉLÉCHARGEMENT » : UNE vue (anneau, %, octets /
 * total, toucher = annuler), lue par pièce.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const envoiAvant = sendProgressStore.getState();
const telechargementAvant = downloadProgressStore.getState();
afterAll(() => {
  sendProgressStore.setState({ fractions: envoiAvant.fractions, pieces: envoiAvant.pieces });
  downloadProgressStore.setState({ entries: telechargementAvant.entries });
});
beforeEach(() => {
  sendProgressStore.setState({ fractions: {}, pieces: {} });
  downloadProgressStore.setState({ entries: {} });
});

let container: HTMLDivElement | undefined;
let root: Root | undefined;
const mount = (node: React.ReactElement): void => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
};
afterEach(() => {
  if (root !== undefined) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

describe('TransferBadge — la vue unique', () => {
  test('un anneau « progressbar » avec sa valeur et son libellé', () => {
    const html = renderToStaticMarkup(<TransferBadge percent={42} label="Envoi en cours" placement="center" />);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="42"');
    expect(html).toContain('aria-label="Envoi en cours"');
  });

  test('en bulle (centre) : « octets / total » sous l’anneau', () => {
    const html = renderToStaticMarkup(<TransferBadge percent={50} sent={2_097_152} total={4_194_304} label="Envoi en cours" placement="center" />);
    expect(html).toContain('2 Mo / 4 Mo');
  });

  test('en coin (Focal/Script) : l’anneau seul, les octets restent dans la valeur dite au lecteur d’écran', () => {
    const html = renderToStaticMarkup(<TransferBadge percent={50} sent={2_097_152} total={4_194_304} label="Envoi en cours" placement="corner" />);
    expect(html).not.toContain('2 Mo / 4 Mo</');
    expect(html).toContain('aria-valuetext="2 Mo / 4 Mo');
  });

  test('un bouton d’annulation NOMMÉ n’existe que si on peut annuler', () => {
    const without = renderToStaticMarkup(<TransferBadge percent={10} label="x" placement="center" />);
    expect(without).not.toContain('<button');
    const withCancel = renderToStaticMarkup(<TransferBadge percent={10} label="x" placement="center" cancelLabel="Annuler l’envoi" onCancel={() => undefined} />);
    expect(withCancel).toContain('<button');
    expect(withCancel).toContain('aria-label="Annuler l’envoi"');
  });

  test('un flux sans longueur est indéterminé : aucune valeur inventée', () => {
    const html = renderToStaticMarkup(<TransferBadge percent={null} label="Enregistrement en cours" placement="center" />);
    expect(html).toContain('role="progressbar"');
    expect(html).not.toContain('aria-valuenow');
  });
});

describe('PieceTransfer — lue par pièce', () => {
  test('rien ne se rend pour une pièce qui ne transfère pas', () => {
    mount(<PieceTransfer attachmentId="pending-1" placement="center" />);
    expect(container!.querySelector('[data-transfer-badge]')).toBeNull();
  });

  test('une pièce en envoi : anneau « Envoi en cours », % et octets', () => {
    sendProgressStore.getState().reportPiece('cm-1', 'pending-1', 1_048_576, 4_194_304);
    mount(<PieceTransfer attachmentId="pending-1" placement="center" />);
    const bar = container!.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-valuenow')).toBe('25');
    expect(bar?.getAttribute('aria-label')).toBe('Envoi en cours');
    expect(container!.textContent).toContain('1 Mo / 4 Mo');
  });

  test('une pièce qui se compresse : un cercle sans valeur, que l’on peut déjà annuler (#26812)', () => {
    sendProgressStore.getState().preparePiece('cm-1', 'pending-1', 4_194_304);
    mount(<PieceTransfer attachmentId="pending-1" placement="center" />);
    const bar = container!.querySelector('[role="progressbar"]');
    expect(bar).not.toBeNull();
    expect(bar?.hasAttribute('aria-valuenow')).toBe(false);
    expect(container!.querySelector('[data-transfer-cancel]')).not.toBeNull();
    act(() => sendProgressStore.getState().reportPiece('cm-1', 'pending-1', 0, 1_048_576));
    expect(container!.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('0');
    expect(container!.textContent).toContain('1 Mo');
  });

  test('la progression avance sans remonter : seule la tuile de CETTE pièce se redessine', () => {
    sendProgressStore.getState().reportPiece('cm-1', 'p-a', 100, 1_000);
    sendProgressStore.getState().reportPiece('cm-1', 'p-b', 100, 1_000);
    const renders: Record<string, number> = { a: 0, b: 0 };
    mount(
      <>
        <Profiler id="a" onRender={() => (renders.a! += 1)}><PieceTransfer attachmentId="p-a" placement="corner" /></Profiler>
        <Profiler id="b" onRender={() => (renders.b! += 1)}><PieceTransfer attachmentId="p-b" placement="corner" /></Profiler>
      </>,
    );
    const before = { ...renders };
    act(() => sendProgressStore.getState().reportPiece('cm-1', 'p-a', 600, 1_000));
    expect(renders.a).toBeGreaterThan(before.a!);
    expect(renders.b).toBe(before.b!);
    expect(container!.querySelectorAll('[role="progressbar"]')[0]?.getAttribute('aria-valuenow')).toBe('60');
  });

  test('toucher l’anneau annule l’envoi de CE message', async () => {
    const run = cancellableUpload('cm-1', (signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ ok: false, failure: { ok: false, status: 0, error: 'x' } }))));
    sendProgressStore.getState().reportPiece('cm-1', 'pending-1', 10, 100);
    mount(<PieceTransfer attachmentId="pending-1" placement="center" />);
    const button = container!.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Annuler l’envoi');
    act(() => button.click());
    await run;
    expect(isUploading('cm-1')).toBe(false);
    expect(abortSend('cm-1')).toBe(false);
  });

  test('annuler depuis la carte d’un fichier (un lien) n’ouvre pas le lien', () => {
    sendProgressStore.getState().reportPiece('cm-1', 'pending-1', 10, 100);
    mount(<a href="#ouvre" onClick={(event) => void event.defaultPrevented}><PieceTransfer attachmentId="pending-1" placement="inline" /></a>);
    const click = new window.MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => void container!.querySelector('button')!.dispatchEvent(click));
    expect(click.defaultPrevented).toBe(true);
  });

  test('un enregistrement montre la MÊME vue, libellé « Enregistrement en cours », et toucher l’annule', () => {
    let cancelled = 0;
    downloadProgressStore.getState().begin('att-9', { total: 2_097_152, cancel: () => (cancelled += 1) });
    downloadProgressStore.getState().report('att-9', 0.5);
    mount(<PieceTransfer attachmentId="att-9" placement="center" />);
    const bar = container!.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('Enregistrement en cours');
    expect(bar?.getAttribute('aria-valuenow')).toBe('50');
    const button = container!.querySelector('button')!;
    expect(button.getAttribute('aria-label')).toBe('Annuler l’enregistrement');
    act(() => button.click());
    expect(cancelled).toBe(1);
  });

  test('le toucher de l’anneau ne se propage pas à la tuile (aucune visionneuse ne s’ouvre)', () => {
    let tapped = 0;
    sendProgressStore.getState().reportPiece('cm-1', 'pending-1', 10, 100);
    mount(<div onClick={() => (tapped += 1)}><PieceTransfer attachmentId="pending-1" placement="center" /></div>);
    act(() => container!.querySelector('button')!.click());
    expect(tapped).toBe(0);
  });
});
