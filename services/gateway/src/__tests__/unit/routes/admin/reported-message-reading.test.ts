/**
 * Ce que l'administration lit d'un message signalé (#26371) : la loi seule. Les
 * deux portes qui la consultent sont jouées sur un MongoDB réel dans
 * `unit/message-lifetime/administration-on-mongo.test.ts`.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import { reportedMessageReading, reportedMessageReadingSelect, reportExcerpt } from '../../../../routes/admin/reported-message-reading';

const NOW = new Date('2026-12-24T10:00:00.000Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);

type Message = Parameters<typeof reportedMessageReading>[0]['message'];
const message = (over: Partial<Message> = {}): Message => ({
  isViewOnce: false, isBlurred: false, effectFlags: 0, expiresAt: null, isEncrypted: false, encryptionMode: null, deletedAt: null, ...over,
});
const reading = (over: Partial<Message>, reportStatus: string | null, conversation?: { deletedAt: Date | null; purgeAfter: Date | null }) =>
  reportedMessageReading({ message: message(over), conversation, reportStatus, now: NOW });

const SWEPT = { lifetimeEndsAt: minutes(-1), lifetimeAnnouncedAt: NOW, deletedAt: NOW };
const OBSOLETE = { deletedAt: NOW, purgeAfter: minutes(2_880) };

describe('ce que l’administration lit d’un message signalé', () => {
  it.each<[string, Partial<Message>]>([
    ['sans durée de vie', {}],
    ['dont la durée court encore', { lifetimeEndsAt: minutes(1) }],
    ['en attente de réception', { lifetimeEndsAt: null }],
  ])('un message encore servi, %s : son texte, signalement ouvert ou clos', (_name, over) => {
    expect([reading(over, 'pending'), reading(over, 'resolved'), reading(over, null)]).toEqual(['whole', 'whole', 'whole']);
  });

  it.each<[string, Partial<Message>, { deletedAt: Date | null; purgeAfter: Date | null } | undefined]>([
    ['échu et balayé', SWEPT, undefined],
    ['échu, pas encore balayé', { lifetimeEndsAt: NOW }, undefined],
    ['échu sans être encore retiré (une flamme)', { lifetimeEndsAt: minutes(-1), lifetimeAnnouncedAt: NOW }, undefined],
    ['tu par l’obsolescence de sa conversation', { deletedAt: NOW }, OBSOLETE],
    ['échu, puis sa conversation est devenue obsolète', SWEPT, { deletedAt: minutes(5), purgeAfter: minutes(2_885) }],
  ])('%s : un extrait tant que le signalement est ouvert, rien ensuite', (_name, over, conversation) => {
    expect(['pending', 'under_review'].map((status) => reading(over, status, conversation))).toEqual(['excerpt', 'excerpt']);
    expect(['resolved', 'rejected', 'dismissed', 'statut-inconnu', null].map((status) => reading(over, status, conversation)))
      .toEqual(['none', 'none', 'none', 'none', 'none']);
  });

  it.each<[string, Partial<Message>, { deletedAt: Date | null; purgeAfter: Date | null } | undefined]>([
    ['retiré, sans durée de vie', { deletedAt: NOW }, undefined],
    ['retiré avant son échéance', { deletedAt: minutes(-2), lifetimeEndsAt: minutes(-1) }, undefined],
    ['retiré, puis marqué par le balayage', { deletedAt: minutes(-2), lifetimeEndsAt: minutes(-1), lifetimeAnnouncedAt: NOW }, undefined],
    ['retiré avant l’obsolescence de sa conversation', { deletedAt: minutes(-2) }, OBSOLETE],
    ['retiré, conversation supprimée sans purge programmée', { deletedAt: NOW }, { deletedAt: NOW, purgeAfter: null }],
  ])('%s : rien, même signalement ouvert', (_name, over, conversation) => {
    expect(reading(over, 'pending', conversation)).toBe('none');
  });

  it.each<[string, Partial<Message>]>([
    ['à vue unique', { isViewOnce: true }],
    ['flouté', { isBlurred: true }],
    ['chiffré', { isEncrypted: true }],
    ['chiffré par le serveur', { encryptionMode: 'server' }],
    ['éphémère consommé', { expiresAt: minutes(-1) }],
  ])('%s : rien, qu’il soit servi ou échu', (_name, protection) => {
    expect([reading(protection, 'pending'), reading({ ...SWEPT, ...protection }, 'pending')]).toEqual(['none', 'none']);
  });

  it('demande à la base chaque colonne qu’elle lit', () => {
    expect(Object.keys(reportedMessageReadingSelect).sort()).toEqual([
      'deletedAt', 'effectFlags', 'encryptionMode', 'expiresAt', 'isBlurred', 'isEncrypted', 'isViewOnce', 'lifetimeAnnouncedAt', 'lifetimeEndsAt',
    ]);
  });

  it('l’extrait s’arrête à cent vingt signes, et un texte vide n’en a pas', () => {
    expect(reportExcerpt(`  ${'x'.repeat(121)}  `)).toBe(`${'x'.repeat(120)}…`);
    expect(reportExcerpt('x'.repeat(120))).toBe('x'.repeat(120));
    expect([reportExcerpt('   '), reportExcerpt(null), reportExcerpt(undefined)]).toEqual([null, null, null]);
  });
});
