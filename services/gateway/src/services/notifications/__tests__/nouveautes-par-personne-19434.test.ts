/**
 * #19434 — je peux être prévenu des nouveautés d'UNE personne, en exception au
 * cran que son auteur a choisi par cercle.
 *
 * L'exception est MA ligne (`RelationFeatureSetting`, `ownerId` = moi, `otherId` =
 * l'auteur, `newsNotify`). `true` me prévient même hors du cran de l'auteur, tant
 * que la loi m'y laisse (Connaissance au moins, aucun blocage, comptes vivants) et
 * que la publication m'est visible ; `false` me tait même dans son cran. Elle ne
 * vaut que pour la famille « publication » : l'activité des autres (B, C) garde
 * son propre réglage.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import type { RelationAudienceChoice, CircleNotifyKey } from '@meeshy/shared/utils/relation-levels';

jest.mock('../../../utils/logger', () => require('../../../__tests__/helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../utils/logger-enhanced', () =>
  require('../../../__tests__/helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

import { createFriendContentNotificationsBatch, type FriendContentFanoutParams } from '../fanout/friend-content';
import { createStoryCommentNotificationsBatch } from '../fanout/story-comment';
import {
  AUTEUR, COMMENTATEUR, SANG, PROCHE, AMI, CONNAISSANCE, CO_MEMBRE, INCONNU, SANG_BLOQUE,
  POST, COMMENT, monde, type World,
} from '../../../__tests__/helpers/circle-world';

const publier = async (world: World, over: Partial<FriendContentFanoutParams> = {}) => {
  const m = monde(world);
  await createFriendContentNotificationsBatch(m.deps, {
    postId: POST,
    authorId: AUTEUR,
    contentType: 'POST',
    visibility: 'PUBLIC',
    communityId: null,
    ...over,
  });
  return m.notified();
};

const suivre = (lecteur: string, valeur: boolean, auteur = AUTEUR): Record<string, Record<string, boolean>> => ({
  [lecteur]: { [auteur]: valeur },
});

const reglage = (key: CircleNotifyKey, choice: RelationAudienceChoice): World['settings'] => ({ [AUTEUR]: { [key]: choice } });

describe('#19434 — « Notifications de ses nouveautés » sur la fiche d’une personne', () => {
  it('une Connaissance qui suit l’auteur est prévenue, hors du cran par défaut (Proche)', async () => {
    const recipients = await publier({ newsNotify: suivre(CONNAISSANCE, true) });
    expect(recipients.sort()).toEqual([CONNAISSANCE, PROCHE, SANG].sort());
  });

  it('un Proche qui a tu l’auteur n’est plus prévenu, alors que le cran le prévient', async () => {
    const recipients = await publier({ newsNotify: suivre(PROCHE, false) });
    expect(recipients).toEqual([SANG]);
  });

  it('suivre vaut pour chaque publication : story, réel, humeur et republication', async () => {
    const world: World = { newsNotify: suivre(AMI, true) };
    expect(await publier(world, { contentType: 'STORY' })).toContain(AMI);
    expect(await publier(world, { contentType: 'REEL' })).toContain(AMI);
    expect(await publier(world, { contentType: 'MOOD' })).toContain(AMI);
    expect(await publier(world, { isRepost: true })).toContain(AMI);
  });

  it('suivre passe même le « Personne » de l’auteur : c’est le lecteur qui l’a demandé', async () => {
    const recipients = await publier({ settings: reglage('circlePublicationPost', 'NOBODY'), newsNotify: suivre(AMI, true) });
    expect(recipients).toEqual([AMI]);
  });

  it('se taire passe même un cran Public', async () => {
    const recipients = await publier({ settings: reglage('circlePublicationPost', 'PUBLIC'), newsNotify: suivre(CONNAISSANCE, false) });
    expect(recipients).not.toContain(CONNAISSANCE);
    expect(recipients).toContain(AMI);
  });

  it('suivre n’ouvre rien à qui n’a aucun lien : un inconnu ni un simple co-membre de communauté ne sont prévenus', async () => {
    const recipients = await publier({ newsNotify: { ...suivre(INCONNU, true), ...suivre(CO_MEMBRE, true) } });
    expect(recipients).not.toContain(INCONNU);
    expect(recipients).not.toContain(CO_MEMBRE);
  });

  it('le blocage reste prioritaire : un bloqué qui suit n’est jamais prévenu', async () => {
    expect(await publier({ newsNotify: suivre(SANG_BLOQUE, true) })).not.toContain(SANG_BLOQUE);
  });

  it('un compte supprimé qui suivait n’est pas prévenu', async () => {
    expect(await publier({ newsNotify: suivre(CONNAISSANCE, true), deleted: [CONNAISSANCE] })).not.toContain(CONNAISSANCE);
  });

  it('suivre ne contourne pas l’audience : une Connaissance ne voit pas un post FRIENDS, elle n’en est pas prévenue', async () => {
    expect(await publier({ newsNotify: suivre(CONNAISSANCE, true) }, { visibility: 'FRIENDS' })).not.toContain(CONNAISSANCE);
  });

  it('une publication PRIVATE ne prévient aucun suiveur', async () => {
    expect(await publier({ newsNotify: suivre(AMI, true) }, { visibility: 'PRIVATE' })).toEqual([]);
  });

  it('l’exception d’un autre auteur ne joue pas', async () => {
    expect(await publier({ newsNotify: suivre(CONNAISSANCE, true, COMMENTATEUR) })).not.toContain(CONNAISSANCE);
  });

  it('les exclusions de l’appelant gardent le dernier mot (l’auteur republié reçoit `post_repost`)', async () => {
    expect(await publier({ newsNotify: suivre(AMI, true) }, { excludeUserIds: [AMI] })).not.toContain(AMI);
  });

  it('réglages par personne illisibles (base en panne) : rien ne part — un « ne plus me prévenir » ne se perd pas', async () => {
    expect(await publier({ newsNotify: suivre(PROCHE, false), newsNotifyDown: true })).toEqual([]);
  });

  it('une foule de suiveurs n’évince jamais le Sang ni le Proche de la borne', async () => {
    const foule = Object.fromEntries(
      Array.from({ length: 1200 }, (_, i) => [`62${String(i).padStart(22, '0')}`, { [AUTEUR]: true }])
    );
    const recipients = await publier({ newsNotify: foule });
    expect(recipients).toEqual(expect.arrayContaining([SANG, PROCHE]));
  });

  it('suivre ne passe pas le « Personne » d’un auteur mineur déclaré', async () => {
    const recipients = await publier({
      settings: reglage('circlePublicationPost', 'NOBODY'),
      newsNotify: suivre(AMI, true),
      minors: [AUTEUR],
    });
    expect(recipients).toEqual([]);
  });

  it('chez un auteur mineur, se taire reste entendu', async () => {
    expect(await publier({ newsNotify: suivre(PROCHE, false), minors: [AUTEUR] })).not.toContain(PROCHE);
  });

  it('l’exception ne touche que les publications : l’activité relayée (commentaire d’une story) garde son réglage', async () => {
    const m = monde({ newsNotify: suivre(CONNAISSANCE, true) });
    await createStoryCommentNotificationsBatch(m.deps, {
      postId: POST,
      commentId: COMMENT,
      storyAuthorId: AUTEUR,
      commenterId: COMMENTATEUR,
      commentExcerpt: 'bravo',
      postType: 'STORY',
      visibility: 'PUBLIC',
      communityId: null,
    });
    expect(m.notified()).not.toContain(CONNAISSANCE);
  });
});
