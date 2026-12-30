import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { loadNotificationRowCatalog } from '@/lib/i18n-notification-row-catalog';
import { decodeNotification, type NotificationRecord } from '@/lib/notifications/record';

import { BannerDetailFooter } from './notification-banner-detail';

await loadNotificationRowCatalog('fr');

const noop = () => undefined;

const served = (context: Record<string, unknown>, content: string): NotificationRecord => {
  const record = decodeNotification({
    id: 'n1',
    type: 'new_message',
    title: 'Awa',
    content,
    actor: { id: 'u-awa', username: 'awa', displayName: 'Awa', avatar: null },
    context: { conversationId: 'c1', conversationType: 'direct', ...context },
    metadata: {},
    state: { isRead: false, createdAt: '2026-10-01T08:00:00.000Z' },
  });
  if (record === null) throw new Error('notification illisible');
  return record;
};

const render = (record: NotificationRecord) => renderToStaticMarkup(<BannerDetailFooter notification={record} accent="#6366f1" language="fr" onDone={noop} onPlayingChange={noop} />);

/** La balise entière qui porte une action : lien pour la carte, bouton sinon. */
const tagOf = (html: string, kind: string): string => html.match(new RegExp(`<\\w+[^>]*data-banner-action="${kind}"[^>]*>`))?.[0] ?? '';

const place = { latitude: 48.8584, longitude: 2.2945, name: 'Tour Eiffel', address: 'Champ de Mars' };

describe('les pastilles d’action de la bannière réagissent à l’appui', () => {
  test('« Ouvrir la carte » (lien) porte l’appui du kit', () => {
    const tag = tagOf(render(served({ contentDetail: { location: place } }, '📍 Tour Eiffel · Champ de Mars')), 'open-map');
    expect(tag.startsWith('<a ')).toBe(true);
    expect(tag).toContain('btn-press');
  });

  test('« Rejoindre » (bouton) porte l’appui du kit', () => {
    const tag = tagOf(render(served({ contentDetail: { invite: { url: 'https://meeshy.me/chat/abc', conversationTitle: 'Équipe', memberCount: 12 } } }, '✉️ Invitation · Équipe')), 'join');
    expect(tag.startsWith('<button ')).toBe(true);
    expect(tag).toContain('btn-press');
  });

  test('« Répondre » (bouton) porte l’appui du kit', () => {
    const tag = tagOf(render(served({ contentDetail: { contact: { name: 'Mamadou' } } }, '👤 Mamadou')), 'reply');
    expect(tag.startsWith('<button ')).toBe(true);
    expect(tag).toContain('btn-press');
  });
});
