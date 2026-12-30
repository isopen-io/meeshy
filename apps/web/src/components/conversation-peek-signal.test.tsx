import { act, Profiler, type ReactElement } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { peekingStore } from '@/lib/api/conversation-peeking';
import type { ConversationFlags } from '@/lib/api/preferences';
import type { Conversation } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import { loadRowMenuCatalog } from '@/lib/i18n-row-menu-catalog';
import { PEEKING_TEXTS } from '@/lib/interface-catalogs/peeking-texts';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';
import { loadPeekingTexts, peekSentence } from '@/lib/view/use-peek-spoken';
import { CommunityConversationRow } from '@/routes/communities-parts';
import { ConversationChoice, ConversationPicker } from '@/routes/share-link-form';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Avatar } from './avatar';
import { ConversationAvatar } from './conversation-avatar';
import { LensRow } from './lens-row';
import type { RecipientRow } from './send-sheet-model';
import { RecentTile, RecipientLine, SelectedChip } from './send-sheet-parts';

/**
 * 👀 LÀ OÙ LES CONVERSATIONS SE LISTENT (#26258) — sur l'avatar de la
 * conversation épiée, directe ou groupe de toute taille, le temps de l'épiage,
 * et dit une seule fois au lecteur d'écran.
 */

const VIEWER = 'u-viewer';
const PLAIN: ConversationFlags = { isPinned: false, isMuted: false, isArchived: false };
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounter = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered({ url: 'http://localhost/' });
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all([loadInterfaceCatalog('fr'), loadRowMenuCatalog('fr'), loadPeekingTexts(), loadLinkFamiliesCatalog('fr')]);
});
afterEach(() => {
  mounter.unmountAll();
  peekingStore.getState().clear();
});
afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const person = (id: string, displayName: string) => ({
  id: `p-${id}`,
  conversationId: 'c-1',
  userId: id,
  displayName,
  type: 'user',
  role: 'member',
  language: 'fr',
  isActive: true,
  isOnline: false,
  joinedAt: new Date('2026-01-01'),
  user: { id, username: id },
});

const conversation = (type: 'direct' | 'group', overrides: Partial<Conversation> = {}): Conversation =>
  ({
    id: 'c-1',
    type,
    status: 'active',
    isActive: true,
    memberCount: type === 'direct' ? 2 : 4_000,
    participants: type === 'direct' ? [person('u-nour', 'Nour Haddad')] : [person('u-nour', 'Nour Haddad'), person('u-ali', 'Ali Ben')],
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    unreadCount: 0,
    title: 'Équipe Lyon',
    lastMessageAt: new Date('2026-11-13T09:00:00.000Z'),
    ...overrides,
  }) as unknown as Conversation;

const row = (listed: Conversation, onOpenDetails?: (id: string) => void): ReactElement => (
  <LensRow
    conversation={listed}
    languages={['fr']}
    viewerId={VIEWER}
    flags={PLAIN}
    unreadCount={0}
    onRowAction={() => undefined}
    {...(onOpenDetails === undefined ? {} : { onOpenDetails })}
  />
);

const peek = (userIds: readonly string[], conversationId = 'c-1') => act(() => peekingStore.getState().replace(conversationId, userIds));
const badges = (host: Element) => host.querySelectorAll('[data-avatar-peek]').length;
const spoken = (host: Element) => [...host.querySelectorAll('[data-peek-spoken]')].map((node) => node.textContent);

describe('la ligne de la liste', () => {
  test('un direct épié porte 👀 et dit qui ; l’épiage fini, plus rien', async () => {
    const host = await mounter.mount(row(conversation('direct')));
    expect(badges(host)).toBe(0);
    peek(['u-nour']);
    expect(badges(host)).toBe(1);
    expect(host.querySelector('[data-avatar-peek]')?.getAttribute('data-drawn-glyph')).toBe('👀');
    expect(spoken(host)).toEqual(['Nour Haddad épie la conversation']);
    peek([]);
    expect(badges(host)).toBe(0);
    expect(spoken(host)).toEqual([]);
  });

  test('un groupe de quatre mille membres aussi, par ses deux portes, tant qu’UN membre l’épie', async () => {
    for (const onOpenDetails of [undefined, () => undefined]) {
      const host = await mounter.mount(row(conversation('group'), onOpenDetails));
      peek(['u-nour', 'u-ali']);
      expect(spoken(host)).toEqual(['Nour Haddad et Ali Ben épient la conversation']);
      peek(['u-ali']);
      expect(badges(host)).toBe(1);
      expect(spoken(host)).toEqual(['Ali Ben épie la conversation']);
      peek([]);
      mounter.unmountAll();
    }
  });

  test('la ligne d’à côté ne porte rien et ne se redessine pas', async () => {
    let drawn: readonly string[] = [];
    const watched = (id: string) => (
      <Profiler id={id} onRender={() => (drawn = [...drawn, id])}>
        {row(conversation('group', { id }))}
      </Profiler>
    );
    const host = await mounter.mount(
      <ul>
        {watched('c-1')}
        {watched('c-2')}
      </ul>,
    );
    drawn = [];
    peek(['u-nour'], 'c-2');
    expect(host.querySelector('[data-row="c-1"] [data-avatar-peek]')).toBeNull();
    expect(host.querySelector('[data-row="c-2"] [data-avatar-peek]')).not.toBeNull();
    expect(new Set(drawn)).toEqual(new Set(['c-2']));
  });
});

describe('les autres listes de conversations', () => {
  const community = { id: 'c-1', title: 'Salon', avatar: null, description: null, memberCount: 3 } as unknown as Parameters<typeof CommunityConversationRow>[0]['conversation'];
  const linked = { id: 'c-1', title: 'Équipe Lyon' };

  test('la communauté', async () => {
    const host = await mounter.mount(<CommunityConversationRow language="fr" conversation={community} />);
    peek(['u-inconnu']);
    expect([badges(host), spoken(host)]).toEqual([1, ['Quelqu’un épie la conversation']]);
  });

  test('le choix d’une conversation pour un lien', async () => {
    const picker = await mounter.mount(<ConversationPicker language="fr" conversations={[linked, { id: 'c-2', title: 'Autre' }]} onPick={() => undefined} onClose={() => undefined} />);
    const chosen = await mounter.mount(<ConversationChoice language="fr" conversation={linked} invalid={false} onOpen={() => undefined} />);
    peek(['u-1', 'u-2', 'u-3']);
    expect(document.querySelectorAll('[data-link-pick="c-1"] [data-avatar-peek]').length).toBe(1);
    expect(document.querySelectorAll('[data-link-pick="c-2"] [data-avatar-peek]').length).toBe(0);
    expect(spoken(chosen)).toEqual(['3 personnes épient la conversation']);
    expect(picker).toBeDefined();
  });

  test('la feuille d’envoi : la ligne et la tuile le montrent et le disent ; la puce, trop petite, non', async () => {
    const recipient: RecipientRow = {
      key: 'conversation:c-1',
      target: { kind: 'conversation', conversationId: 'c-1', label: 'Nour Haddad' },
      label: 'Nour Haddad',
      initials: 'NH',
      color: '#6366f1',
      isGroup: false,
      encrypted: false,
    };
    const host = await mounter.mount(
      <ul>
        <RecipientLine row={recipient} on={false} inert={false} onToggle={() => undefined} />
        <RecentTile row={recipient} on={false} inert={false} ariaLabel="Choisir Nour Haddad" onToggle={() => undefined} />
        <SelectedChip row={recipient} ariaLabel="Retirer Nour Haddad" onRemove={() => undefined} />
      </ul>,
    );
    peek(['u-nour']);
    expect(badges(host)).toBe(2);
    expect([...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'))).toEqual([
      'Nour Haddad, Nour Haddad épie la conversation',
      'Choisir Nour Haddad, Nour Haddad épie la conversation',
      'Retirer Nour Haddad',
    ]);
  });
});

describe('le dessin', () => {
  const face = { initials: 'EL', color: '#6366f1' } as const;

  test('en haut, du côté de la fin de lecture, à la cote de la loi partagée ; muet pour le lecteur d’écran', async () => {
    const host = await mounter.mount(<ConversationAvatar conversationId="c-1" size={44} {...face} />);
    peek(['u-nour']);
    const badge = host.querySelector<HTMLElement>('[data-avatar-peek]');
    const law = resolveAvatarAdornments({ nominal: 44 }).peek;
    expect(badge?.getAttribute('aria-hidden')).toBe('true');
    expect(badge?.style.width).toBe(`${law.diameter}px`);
    expect(badge?.getAttribute('style')).toContain('inset-inline-start');
    expect(badge?.style.left).toBe('');
  });

  test('sous le plancher de la loi, rien ne se peint', async () => {
    const host = await mounter.mount(<ConversationAvatar conversationId="c-1" size={24} {...face} />);
    peek(['u-nour']);
    expect(badges(host)).toBe(0);
  });

  test('sous un contour, une seule fois, et HORS du cadre (#20532)', async () => {
    const ring = BUILTIN_RING_PACKS[0]!.items[0]!;
    const host = await mounter.mount(<ConversationAvatar conversationId="c-1" size={52} ring={ring} {...face} />);
    peek(['u-nour']);
    expect(badges(host)).toBe(1);
    const law = resolveAvatarAdornments({ nominal: 52, outerRadius: 26 }).peek;
    const top = Number.parseFloat(host.querySelector<HTMLElement>('[data-avatar-peek]')?.style.top ?? '');
    expect(top).toBeCloseTo(law.center.y - law.diameter / 2, 3);
    expect(Math.SQRT2 * (26 - (top + law.diameter / 2)) - law.diameter / 2).toBeGreaterThan(26);
  });

  test('il arrive en se montrant et part en diminuant ; déjà là au premier rendu, il ne bouge pas', async () => {
    const host = await mounter.mount(<ConversationAvatar conversationId="c-1" size={44} {...face} />);
    peek(['u-nour']);
    expect(host.querySelector('[data-avatar-peek]')?.classList.contains('presence-dot-enter')).toBe(true);
    peek([]);
    expect(host.querySelector('[data-avatar-peek-leaving]')?.classList.contains('presence-dot-leave')).toBe(true);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(host.querySelector('[data-avatar-peek-leaving]')).toBeNull();
    peek(['u-nour']);
    const second = await mounter.mount(<ConversationAvatar conversationId="c-1" size={44} {...face} />);
    expect(second.querySelector('[data-avatar-peek]')?.classList.contains('presence-dot-enter')).toBe(false);
  });

  test('l’avatar d’une personne n’en porte jamais', async () => {
    const host = await mounter.mount(<Avatar size={44} {...face} />);
    peek(['u-nour']);
    expect(badges(host)).toBe(0);
  });
});

describe('la phrase, dans les sept langues', () => {
  test('nomme un ou deux épieurs, compte au-delà ou quand un nom manque', () => {
    for (const [language, own] of Object.entries(PEEKING_TEXTS) as [keyof typeof PEEKING_TEXTS, (typeof PEEKING_TEXTS)['fr']][]) {
      expect(peekSentence(own, language, ['Nour'])).toContain('Nour');
      expect(peekSentence(own, language, ['Nour', 'Ali'])).toMatch(/Nour.*Ali/);
      expect(peekSentence(own, language, [undefined])).toBe(own.someone);
      const counted = peekSentence(own, language, ['Nour', undefined]);
      expect(counted).toContain(new Intl.NumberFormat(language).format(2));
      expect([counted, peekSentence(own, language, ['Nour', 'Ali'])].join()).not.toMatch(/[{}]/);
    }
    expect(new Set(Object.values(PEEKING_TEXTS).map((own) => own.someone)).size).toBe(7);
  });
});
