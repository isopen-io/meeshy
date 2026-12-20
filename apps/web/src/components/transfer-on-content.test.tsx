import { act } from 'react';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { Attachment, Message } from '@/lib/api/types';
import type { PlacedMessage } from '@/lib/grouping';
import { downloadProgressStore } from '@/lib/media/download-progress';
import { sendProgressStore } from '@/lib/send/send-progress';
import { localMessage } from '@/test-support/thread-cache';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Attachments } from './attachment-blocks';
import { FocalRow } from './focal-row';

/**
 * #25141 — LE TRANSFERT SE LIT SUR LE CONTENU, À CHAQUE TUILE : vignette image,
 * vidéo, lecteur audio, carte fichier ; en bulle (centré) comme en rangée plate
 * (coin), et en Focal/Script SANS révélation de la rangée (le badge n'est pas
 * dans `.focal-meta`, que le CSS tient à `opacity: 0` au repos).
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

const piece = (id: string, mimeType: string, name: string): Attachment => ({
  ...attachmentDefaults,
  id,
  messageId: 'cm-1',
  fileName: name,
  originalName: name,
  mimeType,
  fileSize: 4_194_304,
  fileUrl: `blob:local/${id}`,
  uploadedBy: 'u-viewer',
  createdAt: '2026-12-20T10:00:00.000Z',
});

const image = (id: string) => piece(id, 'image/jpeg', `${id}.jpg`);
const video = (id: string) => piece(id, 'video/mp4', `${id}.mp4`);
const voice = (id: string) => piece(id, 'audio/mpeg', `${id}.mp3`);
const doc = (id: string) => piece(id, 'application/pdf', `${id}.pdf`);

const html = (attachments: readonly Attachment[], mediaFrame: 'box' | 'tiles') =>
  renderToStaticMarkup(<Attachments attachments={attachments} languages={['fr']} fallbackLanguage="fr" mediaFrame={mediaFrame} isMine />);

const dom = (markup: string): HTMLElement => {
  const host = document.createElement('div');
  host.innerHTML = markup;
  return host;
};

const sending = (id: string, sent = 1_048_576): void => sendProgressStore.getState().reportPiece('cm-1', id, sent, 4_194_304);

describe('le transfert se lit sur chaque sorte de contenu', () => {
  test('une image seule en bulle : anneau centré sur la vignette', () => {
    sending('pending-1');
    const host = dom(html([image('pending-1')], 'box'));
    const badge = host.querySelector('[data-transfer-badge]');
    expect(badge?.getAttribute('data-placement')).toBe('center');
    expect(badge?.closest('[data-attachment="pending-1"]')).not.toBeNull();
    expect(host.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBe('25');
  });

  test('en rangée plate (Focal/Script) : anneau en bas à droite de la vignette', () => {
    sending('pending-1');
    const badge = dom(html([image('pending-1')], 'tiles')).querySelector('[data-transfer-badge]');
    expect(badge?.getAttribute('data-placement')).toBe('corner');
  });

  test('une vidéo : l’anneau est sur la tuile vidéo', () => {
    sending('pending-v');
    const host = dom(html([video('pending-v')], 'box'));
    expect(host.querySelector('[data-attachment="pending-v"] [data-transfer-badge]')).not.toBeNull();
  });

  test('une grille : seule la case dont la pièce part porte un anneau, et chacune le sien', () => {
    sending('pending-a', 1_048_576);
    sending('pending-c', 3_145_728);
    const host = dom(html([image('pending-a'), image('pending-b'), image('pending-c')], 'box'));
    const bars = [...host.querySelectorAll('[role="progressbar"]')].map((bar) => bar.getAttribute('aria-valuenow'));
    expect(bars.sort()).toEqual(['25', '75']);
    const cells = host.querySelectorAll('[data-piece]');
    expect(cells).toHaveLength(3);
    expect(cells[1]!.querySelector('[data-transfer-badge]')).toBeNull();
    expect(cells[0]!.querySelector('[data-transfer-badge]')).not.toBeNull();
  });

  test('un audio : l’anneau est dans la carte du lecteur', () => {
    sending('pending-s');
    const host = dom(html([voice('pending-s')], 'box'));
    expect(host.querySelector('[data-attachment="pending-s"] [data-transfer-badge], [data-attachment-audio="pending-s"] [data-transfer-badge]')).not.toBeNull();
    expect(host.querySelector('[data-transfer-badge]')?.getAttribute('data-placement')).toBe('inline');
  });

  test('un fichier : l’anneau est dans la carte, à côté du poids', () => {
    sending('pending-d');
    const host = dom(html([doc('pending-d')], 'box'));
    const badge = host.querySelector('[data-attachment-file="pending-d"] [data-transfer-badge]');
    expect(badge?.getAttribute('data-placement')).toBe('inline');
  });

  test('un enregistrement en cours se lit sur la MÊME vue, sur une pièce reçue', () => {
    downloadProgressStore.getState().begin('att-9', { total: 4_194_304, cancel: () => undefined });
    downloadProgressStore.getState().report('att-9', 0.4);
    const host = dom(html([image('att-9')], 'box'));
    const bar = host.querySelector('[role="progressbar"]');
    expect(bar?.getAttribute('aria-label')).toBe('Enregistrement en cours');
    expect(bar?.getAttribute('aria-valuenow')).toBe('40');
  });

  test('sans transfert, aucune tuile ne porte d’anneau', () => {
    expect(html([image('p1'), video('p2'), voice('p3'), doc('p4')], 'box')).not.toContain('data-transfer-badge');
  });
});

describe('Focal : visible au repos, sans révéler la rangée', () => {
  const place = (message: Message): PlacedMessage => ({ message, head: true, tail: true, opensDay: null });

  test('l’anneau n’est PAS dans .focal-meta (opacity 0 au repos) mais dans le contenu', () => {
    sending('pending-1');
    const message = localMessage({ id: 'cm-1', senderId: 'u-viewer', content: '', messageType: 'image', attachments: [image('pending-1')] });
    const markup = renderToStaticMarkup(
      <FocalRow
        mode="focal"
        place={place(message)}
        languages={['fr']}
        viewerId="u-viewer"
        ephemeralDeadline={{ state: 'none' }}
        onJumpToMessage={() => undefined}
        onPickLanguage={() => undefined}
        sendProgressKey="cm-1"
      />,
    );
    const host = dom(markup);
    const badge = host.querySelector('[data-transfer-badge]');
    expect(badge).not.toBeNull();
    expect(badge?.closest('.focal-meta')).toBeNull();
    expect(badge?.getAttribute('data-placement')).toBe('corner');
  });
});
