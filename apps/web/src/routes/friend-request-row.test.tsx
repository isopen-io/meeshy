import { beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';

import { decodeFriendRequest, type FriendRequestRecord } from '@/lib/api/friend-requests';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadCirclesCatalog } from '@/lib/i18n-circles-catalog';

import { FriendRequestRow, requestRowActions, type RequestRowHandlers } from './friend-request-row';

/**
 * LA LIGNE D'UNE DEMANDE (#22118, jumelle web de #22108) — une seule, plate,
 * pour « À répondre » et « En attente » de la vue Amis comme pour les demandes
 * de montée de Mes cercles. Elle ne redit pas « En attente » (le titre de la
 * section le dit) et chacun de ses gestes est un rond de 44 px à glyphe.
 */

beforeAll(async () => {
  await Promise.all([loadInterfaceCatalog('fr'), loadCirclesCatalog('fr')]);
});

const noop = () => undefined;
const NOW = new Date('2026-12-06T12:00:00.000Z');
const handlers: RequestRowHandlers = { onAccept: noop, onReject: noop, onCancel: noop, onRitual: noop };
const { onRitual: _ritual, ...withoutRitual } = handlers;

const person = (id: string, displayName: string) => ({ id, username: id.replace('u-', ''), displayName, avatar: null, isOnline: true });

const request = (overrides: Readonly<Record<string, unknown>> = {}): FriendRequestRecord =>
  decodeFriendRequest({
    id: 'f-1',
    senderId: 'u-ada',
    receiverId: 'u-me',
    status: 'pending',
    message: null,
    createdAt: '2026-12-06T09:00:00.000Z',
    sender: person('u-ada', 'Ada Lovelace'),
    receiver: person('u-me', 'Moi'),
    ...overrides,
  }) as FriendRequestRecord;

const sentRequest = (overrides: Readonly<Record<string, unknown>> = {}) =>
  request({ senderId: 'u-me', receiverId: 'u-grace', sender: person('u-me', 'Moi'), receiver: person('u-grace', 'Grace Hopper'), ...overrides });

const row = (r: FriendRequestRecord, bucket: 'received' | 'sent', h: RequestRowHandlers = handlers, caption: string | null = null) =>
  renderToStaticMarkup(
    <ul>
      <FriendRequestRow language="fr" request={r} bucket={bucket} now={NOW} caption={caption} handlers={h} />
    </ul>,
  );

const buttonOf = (html: string, marker: string) => html.match(new RegExp(`<button[^>]*${marker}[^>]*>[\\s\\S]*?</button>`))?.[0] ?? '';

describe('les gestes par sens', () => {
  test('reçue : refuser puis accepter ; reçue pour Sang : refuser puis le rituel', () => {
    expect(requestRowActions({ bucket: 'received', isBlood: false, canRitual: true })).toEqual(['reject', 'accept']);
    expect(requestRowActions({ bucket: 'received', isBlood: true, canRitual: true })).toEqual(['reject', 'ritual']);
  });

  test('envoyée : annuler ; envoyée pour Sang : le rituel puis annuler', () => {
    expect(requestRowActions({ bucket: 'sent', isBlood: false, canRitual: true })).toEqual(['cancel']);
    expect(requestRowActions({ bucket: 'sent', isBlood: true, canRitual: true })).toEqual(['ritual', 'cancel']);
  });

  test('sans rituel joignable, une demande de Sang garde « accepter », qui l’ouvre chez l’hôte', () => {
    expect(requestRowActions({ bucket: 'received', isBlood: true, canRitual: false })).toEqual(['reject', 'accept']);
    expect(requestRowActions({ bucket: 'sent', isBlood: true, canRitual: false })).toEqual(['cancel']);
  });
});

describe('une demande envoyée ne redit pas « En attente »', () => {
  test('aucune pastille d’état, aucun mot « En attente » sur la ligne', () => {
    const html = row(sentRequest(), 'sent');
    expect(html).not.toContain('data-connection="pendingSent"');
    expect(html).not.toContain('En attente');
  });

  test('« Annuler » est un rond de 44 px à glyphe, nommé pour le lecteur d’écran', () => {
    const cancel = buttonOf(row(sentRequest(), 'sent'), 'data-request-cancel');
    expect(cancel).toContain('size-11');
    expect(cancel).toContain('rounded-full');
    expect(cancel).toContain('btn-press');
    expect(cancel).toContain('<svg');
    expect(cancel).toContain('aria-label="Annuler la demande envoyée à Grace Hopper"');
    expect(cancel).not.toContain('>Annuler<');
  });

  test('la ligne montre le DESTINATAIRE, pas moi', () => {
    const html = row(sentRequest(), 'sent');
    expect(html).toContain('Grace Hopper');
    expect(html).not.toContain('>Moi<');
  });
});

describe('une ligne plate, la même partout', () => {
  test('reçue ou envoyée : aucune carte de verre, aucune pastille de présence', () => {
    [row(request(), 'received'), row(sentRequest(), 'sent')].forEach((html) => {
      expect(html).toMatch(/<li [^>]*data-request="f-1"/);
      expect(html).not.toContain('data-friend-glass');
      expect(html).not.toContain('glass');
      expect(html).not.toContain('data-presence');
    });
  });

  test('reçue : refuser et accepter en ronds de 44 px, le mot de l’expéditeur et l’heure', () => {
    const html = row(request({ message: 'On se connaît !' }), 'received');
    expect(buttonOf(html, 'data-request-reject')).toContain('size-11');
    expect(buttonOf(html, 'data-request-accept')).toContain('aria-label="Accepter la demande de Ada Lovelace"');
    expect(html).toContain('On se connaît !');
    expect(html).toMatch(/datetime="2026-12-06T09:00:00.000Z"/i);
  });

  test('reçue pour Sang : le rituel remplace « accepter »', () => {
    const html = row(request({ targetLevel: 'BLOOD' }), 'received');
    expect(html).not.toContain('data-request-accept');
    expect(buttonOf(html, 'data-request-ritual')).toContain('aria-label="Ouvrir le rituel du Sang avec Ada Lovelace"');
    expect(row(request({ targetLevel: 'BLOOD' }), 'received', withoutRitual)).toContain('data-request-accept');
  });

  test('le cran d’une montée se dit sous le nom', () => {
    expect(row(sentRequest({ targetLevel: 'CLOSE' }), 'sent', handlers, 'Demande envoyée · Proche')).toContain('Demande envoyée · Proche');
  });

  test('la vue Amis et Mes cercles montent cette ligne, et aucune autre ligne de demande ne subsiste', () => {
    const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(read('./discover.tsx')).toContain('<FriendRequestRow');
    expect(read('./discover-circles.tsx')).toContain('<FriendRequestRow');
    expect(read('./discover-parts.tsx')).not.toMatch(/SentRequestRow|ReceivedRequestRow|data-request-cancel/);
    expect(read('./discover-circles-parts.tsx')).not.toMatch(/CircleRequestRow\b.*memo|data-circle-request-action/);
  });
});
