import { beforeAll, describe, expect, test } from 'bun:test';

import type { Conversation } from '@/lib/api/types';
import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';

import { rowConversationActions, rowMenuItems } from './row-actions';
import { rowMenuSections } from './row-menu-sections';

beforeAll(async () => {
  await loadRowMenuCatalog('fr');
});

const conversation = {
  id: 'c-lyon',
  type: 'group',
  title: 'Équipe Lyon',
  isActive: true,
  memberCount: 4,
  participants: [],
  currentUserRole: 'creator',
  isMember: true,
} as unknown as Conversation;

const items = (platformRole: string) =>
  rowMenuItems({
    flags: { isPinned: false, isMuted: false, isArchived: false },
    unread: false,
    language: 'fr',
    canDelete: true,
    more: { details: true, rename: true, organize: true, favorite: undefined, block: null },
    doors: { readingMode: true },
    actions: rowConversationActions({ conversation, viewer: { id: 'u-moi', hasAccount: true, isAnonymous: false, platformRole } }),
  });

describe('rowMenuSections — le menu de ligne se range comme ConversationMenuCatalog d’iOS (#21704)', () => {
  test('cinq sections, dans l’ordre d’iOS, chacune avec ses entrées', () => {
    const sections = rowMenuSections(items('ADMIN'));
    expect(sections.map(({ section, items: entries }) => [section, entries.map((item) => item.id)])).toEqual([
      ['header', ['pin', 'mute', 'read']],
      ['reach', ['details']],
      ['organize', ['readingMode', 'rename', 'manageMembers', 'favorite', 'moveTo']],
      ['more', ['invite', 'archive', 'adminOpen']],
      ['departure', ['leave', 'delete', 'obsolete']],
    ]);
  });

  test('aucune entrée ne se perd ni ne se double', () => {
    const flat = items('ADMIN').map((item) => item.id);
    const sectioned = rowMenuSections(items('ADMIN')).flatMap((section) => section.items.map((item) => item.id));
    expect([...sectioned].sort()).toEqual([...flat].sort());
  });

  test('une section vide disparaît', () => {
    const sections = rowMenuSections(items('USER').filter((item) => item.id !== 'details'));
    expect(sections.some((section) => section.section === 'reach')).toBe(false);
  });
});
