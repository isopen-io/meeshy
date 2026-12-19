/**
 * #20917 — **le double partagé des audiences APPLIQUE le `select`, relations
 * comprises — et c'est lui-même qu'on mesure ici.**
 *
 * Le double modélisait `where` et `take` (il refuse même un `findMany` NU) et
 * rendait la ligne ENTIÈRE quoi que la production ait projeté. Un tel double ne
 * peut, PAR CONSTRUCTION, pas voir une projection manquante : il ne couvre pas
 * mal cette classe de défaut, il la certifie absente sans la regarder.
 *
 * Coût mesuré (#20906) : trois lectures d'audience lisaient le lien d'entrée
 * d'un invité par un REPLI (`anonymousSession.shareLinkId`) que leur `select`
 * ne demandait pas. Le repli ne se déclenchait donc jamais, un porteur sans
 * compte était vu « sans lien », et il restait admis — les quatre morts du lien
 * comprises. Trois mutations l'ont confirmé : retirer une colonne ne faisait
 * tomber AUCUN témoin, et `tsc` restait muet.
 *
 * ─── Pourquoi un témoin du DOUBLE, et pas seulement des témoins de site ──────
 *
 * Parce que le mode est désormais le DÉFAUT, donc une affirmation que tous les
 * autres harnais héritent sans la vérifier. Un double qui prétend projeter et
 * ne projette pas est pire que le double aveugle d'avant : il rend la classe de
 * défaut invisible ET il la déclare couverte. C'est ce témoin, et lui seul, qui
 * tient la déclaration.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';

import { liveParticipantTable } from '../live-audience-double';
import { type MongoDocument } from '../mongo-where';

const CONV = '507f1f77bcf86cd799439011';

const ligne = (): MongoDocument => ({
  id: 'p-1',
  conversationId: CONV,
  isActive: true,
  userId: 'u-1',
  shareLinkId: null,
  joinedAt: new Date('2026-11-01T00:00:00.000Z'),
  historyVisibleFrom: null,
  anonymousSession: { shareLinkId: 'lnk-1', rights: { canSendMessages: true } },
});

const lire = async (select: Record<string, unknown> | undefined) => {
  const table = liveParticipantTable([ligne()]);
  const [row] = await table.findMany({ where: { conversationId: CONV }, select, take: 50 });
  return row;
};

describe('#20917 — le double applique le `select` comme Prisma', () => {
  it('ne rend QUE les colonnes projetées', async () => {
    const row = await lire({ id: true, userId: true });

    expect(Object.keys(row).sort()).toEqual(['id', 'userId']);
  });

  it('une colonne NON projetée est ABSENTE, pas nulle — la nuance qui décide', async () => {
    const row = await lire({ id: true });

    // `undefined` et `null` ne s'arbitrent pas pareil dans ce dépôt : une loi
    // qui lit `shareLinkId` ne doit pas pouvoir confondre « pas de lien » avec
    // « colonne non demandée ».
    expect('shareLinkId' in row).toBe(false);
    expect(row.shareLinkId).toBeUndefined();
  });

  /**
   * **LE témoin du lot.** Une relation ne vaut jamais `true` : un double qui
   * filtre `select?.[key] === true` la retire TOUJOURS, projetée ou non — donc
   * il ne peut ni la rendre quand elle est demandée, ni en attraper l'absence.
   * C'est la moitié des projections manquantes que la génération précédente de
   * doubles ne voyait pas, et c'est celle qui porte les REPLIS.
   */
  it('projette une RELATION demandée, et n\'en garde que les champs demandés', async () => {
    const row = await lire({
      id: true,
      anonymousSession: { select: { shareLinkId: true } },
    });

    expect(row.anonymousSession).toEqual({ shareLinkId: 'lnk-1' });
  });

  it('une relation NON demandée est absente', async () => {
    const row = await lire({ id: true, shareLinkId: true });

    expect('anonymousSession' in row).toBe(false);
  });

  it('sans `select`, la ligne entière — une lecture qui ne projette rien ne cache rien', async () => {
    const row = await lire(undefined);

    expect(row).toEqual(ligne());
  });

  /**
   * L'échappatoire, et elle est nommée : un harnais qui a besoin de la ligne
   * entière le DIT. Sans ce mode, un harnais légitime n'aurait d'autre recours
   * que de retaper le `select` de la production dans ses fixtures — c'est-à-dire
   * de recopier précisément ce que le témoin devrait vérifier.
   */
  it('`projectRows: false` rend la ligne entière, et c\'est la seule façon de le demander', async () => {
    const table = liveParticipantTable([ligne()], { projectRows: false });

    const [row] = await table.findMany({ where: { conversationId: CONV }, select: { id: true }, take: 50 });

    expect(row).toEqual(ligne());
  });
});
