import { describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';

import { rowMenuItems } from './row-actions';

describe('rowMenuItems — les libellés BASCULENT avec l’état (#5559 T13)', () => {
  test('épinglée ⇒ "Désépingler" ; non épinglée ⇒ "Épingler"', () => {
    const pinned = rowMenuItems({ flags: { isPinned: true, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(pinned.find((i) => i.id === 'pin')?.label).toBe('Désépingler');

    const unpinned = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(unpinned.find((i) => i.id === 'pin')?.label).toBe('Épingler');
  });

  test('non lue ⇒ "Marquer comme lu" ; lue ⇒ "Marquer comme non lu" (couples iOS)', () => {
    const unread = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: true, language: 'fr' });
    expect(unread.find((i) => i.id === 'read')?.label).toBe('Lu');

    const read = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(read.find((i) => i.id === 'read')?.label).toBe('Non lu');
  });

  test('sourdine ⇒ "Son" ; audible ⇒ "Silence"', () => {
    const muted = rowMenuItems({ flags: { isPinned: false, isMuted: true, isArchived: false }, unread: false, language: 'fr' });
    expect(muted.find((i) => i.id === 'mute')?.label).toBe('Son');

    const unmuted = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(unmuted.find((i) => i.id === 'mute')?.label).toBe('Silence');
  });

  test('archivée ⇒ "Désarchiver" ; non archivée ⇒ "Archiver"', () => {
    const archived = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: true }, unread: false, language: 'fr' });
    expect(archived.find((i) => i.id === 'archive')?.label).toBe('Désarchiver');

    const notArchived = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(notArchived.find((i) => i.id === 'archive')?.label).toBe('Archiver');
  });

  test('chaque item porte son id — le menu ne peut pas mentir sur l’état', () => {
    const items = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(items.map((i) => i.id)).toEqual(['pin', 'mute', 'read', 'archive']);
  });

  test('une archive verrouillée (Global fermée à un mineur, #9928) : aucun « Désarchiver »', () => {
    const items = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: true, archiveLocked: true }, unread: false, language: 'fr' });
    expect(items.map((i) => i.id)).toEqual(['pin', 'mute', 'read']);
  });
});

describe('rowMenuItems — #17243 : la tête du menu, sans appel', () => {
  const flags = { isPinned: false, isMuted: false, isArchived: false };

  test('le menu s’ouvre sur sa tête Épingler · Sourdine · Lu ; l’appel se passe depuis la conversation, plus depuis la ligne', () => {
    const items = rowMenuItems({ flags, unread: false, language: 'fr' });
    expect(items.map((i) => i.id)).toEqual(['pin', 'mute', 'read', 'archive']);
    expect(items.map((i) => i.label)).not.toContain('Appel vocal');
    expect(items.map((i) => i.label)).not.toContain('Appel vidéo');
  });
});

describe('rowMenuItems — le menu parle la langue d’interface du lecteur (#8150)', () => {
  test('en anglais, chaque ligne est anglaise, avec les mots d’iOS (swipe.*)', async () => {
    await loadInterfaceCatalog('en');
    const flags = { isPinned: false, isMuted: false, isArchived: false };
    expect(rowMenuItems({ flags, unread: true, language: 'en' }).map((i) => i.label)).toEqual([
      'Pin',
      'Mute',
      'Read',
      'Archive',
    ]);
    expect(
      rowMenuItems({ flags: { isPinned: true, isMuted: true, isArchived: true }, unread: false, language: 'en' }).map((i) => i.label),
    ).toEqual(['Unpin', 'Sound', 'Unread', 'Unarchive']);
  });
});

describe('rowMenuItems — supprimer depuis la ligne (#7285)', () => {
  const flags = { isPinned: false, isMuted: false, isArchived: false };

  test('un compte voit « Supprimer » en DERNIER, marqué destructif, comme le menu de la liste iOS', () => {
    const items = rowMenuItems({ flags, unread: false, language: 'fr', canDelete: true });
    expect(items.map((i) => i.id)).toEqual(['pin', 'mute', 'read', 'archive', 'delete']);
    expect(items.at(-1)).toEqual({ id: 'delete', label: 'Supprimer', glyph: 'trash', destructive: true });
    expect(items.filter((i) => i.destructive === true).map((i) => i.id)).toEqual(['delete']);
  });

  test('sans compte, aucune suppression n’est offerte', () => {
    expect(rowMenuItems({ flags, unread: false, language: 'fr' }).some((i) => i.id === 'delete')).toBe(false);
  });

  test('« Supprimer » se dit dans chaque langue avec le mot d’iOS (common.delete)', async () => {
    const expected = { en: 'Delete', es: 'Eliminar', pt: 'Excluir', de: 'Löschen', it: 'Elimina', ar: 'حذف' } as const;
    for (const [language, label] of Object.entries(expected) as [keyof typeof expected, string][]) {
      await loadInterfaceCatalog(language);
      expect({ language, label: rowMenuItems({ flags, unread: false, language, canDelete: true }).at(-1)?.label }).toEqual({ language, label });
    }
  });
});

describe('rowMenuItems — le glyphe de « Lu » bascule avec l’état, comme iOS (#21704)', () => {
  test('non lue ⇒ enveloppe ouverte ; lue ⇒ enveloppe fermée à pastille', () => {
    const unread = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: true, language: 'fr' });
    expect(unread.find((i) => i.id === 'read')?.glyph).toBe('envelopeOpen');
    const read = rowMenuItems({ flags: { isPinned: false, isMuted: false, isArchived: false }, unread: false, language: 'fr' });
    expect(read.find((i) => i.id === 'read')?.glyph).toBe('envelopeBadge');
  });
});
