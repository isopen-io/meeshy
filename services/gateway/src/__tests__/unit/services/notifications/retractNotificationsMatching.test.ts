/**
 * #23359 — UN seul geste « filtre puis retrait » pour les notifications de paire que la passerelle
 * retire par un chemin JSON (`actor.id`) : l'alerte de proximité entre Sangs, le téléphone
 * injoignable, l'inactivité et la question de bien-être. Les lignes TROUVÉES sont supprimées puis
 * annoncées (l'ensemble supprimé et l'ensemble annoncé sont les mêmes) ; une panne de la base LÈVE,
 * une panne de l'annonce non. Jugé sur des documents (`notificationRawStore`), pas sur une copie du filtre.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { retractNotificationsMatching } from '../../../../services/notifications/retractNotificationsMatching';
import type { RetractedNotification } from '../../../../services/notifications/retractedNotifications';
import { notificationRawStore, type StoredNotification } from '../../../helpers/notification-raw-store';

const LECTEUR = '6900000000000000000000b1';
const AUTRE_LECTEUR = '6900000000000000000000b2';
const EMETTEUR = '6900000000000000000000e1';

const ligne = (id: string, userId: string, actorId: string, pushSent = true): StoredNotification => ({
  id, userId, type: 'device_unreachable', actor: { id: actorId }, delivery: { pushSent },
});

const annonceur = () => {
  const annonces: RetractedNotification[][] = [];
  return { annonces, announceNotificationsRetracted: async (rows: readonly RetractedNotification[]) => { annonces.push([...rows]); } };
};

const chezLecteur = { type: 'device_unreachable', userId: { $oid: LECTEUR }, 'actor.id': EMETTEUR };

describe('#23359 — retractNotificationsMatching', () => {
  it('supprime les lignes que le filtre désigne, et annonce exactement celles-là', async () => {
    const store = notificationRawStore([ligne('n1', LECTEUR, EMETTEUR), ligne('n2', LECTEUR, EMETTEUR, false), ligne('n3', AUTRE_LECTEUR, EMETTEUR)]);
    const a = annonceur();

    await expect(retractNotificationsMatching(store.prisma as never, a, { filter: chezLecteur })).resolves.toBe(2);

    expect(store.rows().map((row) => row.id)).toEqual(['n3']);
    expect(a.annonces).toEqual([[{ id: 'n1', userId: LECTEUR, pushSent: true }, { id: 'n2', userId: LECTEUR, pushSent: false }]]);
  });

  it('rien trouvé : rien supprimé, rien annoncé', async () => {
    const store = notificationRawStore([ligne('n3', AUTRE_LECTEUR, EMETTEUR)]);
    const a = annonceur();

    await expect(retractNotificationsMatching(store.prisma as never, a, { filter: chezLecteur })).resolves.toBe(0);
    expect(store.rows()).toHaveLength(1);
    expect(a.annonces).toEqual([]);
  });

  it('la ligne que le geste vient d’écrire est révoquée sans lire `pushSent`, et annoncée même si un autre retrait l’a déjà supprimée', async () => {
    const store = notificationRawStore([ligne('ecrite', LECTEUR, EMETTEUR, false)]);
    const a = annonceur();
    await retractNotificationsMatching(store.prisma as never, a, { filter: chezLecteur, written: { id: 'ecrite', userId: LECTEUR } });
    expect(a.annonces).toEqual([[{ id: 'ecrite', userId: LECTEUR, pushSent: true }]]);

    const b = annonceur();
    await expect(retractNotificationsMatching(store.prisma as never, b, { filter: chezLecteur, written: { id: 'ecrite', userId: LECTEUR } })).resolves.toBe(0);
    expect(b.annonces).toEqual([[{ id: 'ecrite', userId: LECTEUR, pushSent: true }]]);
  });

  it('une panne de la base LÈVE ; une panne de l’annonce non, et la ligne est partie', async () => {
    const enPanne = { notification: { findRaw: async () => { throw new Error('mongo injoignable'); }, deleteMany: async () => ({ count: 0 }) } };
    await expect(retractNotificationsMatching(enPanne as never, null, { filter: chezLecteur })).rejects.toThrow('mongo injoignable');

    const store = notificationRawStore([ligne('n1', LECTEUR, EMETTEUR)]);
    const muet = { announceNotificationsRetracted: async () => { throw new Error('socket tombé'); } };
    await expect(retractNotificationsMatching(store.prisma as never, muet, { filter: chezLecteur })).resolves.toBe(1);
    expect(store.rows()).toEqual([]);
  });

  it('sans annonceur, les lignes partent en silence', async () => {
    const store = notificationRawStore([ligne('n1', LECTEUR, EMETTEUR)]);
    await expect(retractNotificationsMatching(store.prisma as never, null, { filter: chezLecteur })).resolves.toBe(1);
    expect(store.rows()).toEqual([]);
  });
});

describe('#23359 — un seul site lit les lignes à retirer', () => {
  const source = (relative: string) => readFileSync(join(__dirname, '../../../../services', relative), 'utf8');

  it.each(['bloodLocation/bloodProximityRetraction.ts', 'phoneReachability/phoneReachabilityDeps.ts'])(
    '%s délègue au helper partagé au lieu de relire et supprimer lui-même',
    (relative) => {
      const text = source(relative);
      expect(text).toContain('retractNotificationsMatching');
      expect(text).not.toMatch(/notification\.findRaw\(/);
      expect(text).not.toMatch(/retractedNotificationOf\(/);
    },
  );
});
