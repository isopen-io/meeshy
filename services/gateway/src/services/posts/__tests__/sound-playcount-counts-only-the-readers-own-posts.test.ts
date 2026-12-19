/**
 * LE TOTAL DE LECTURES D'UN SON NE COMPTE QUE LES PUBLICATIONS DU LECTEUR
 * (#24840, suivi de #24775).
 *
 * Un son public naît de chaque vidéo ou audio publiée. La somme des `viewCount`
 * des publications qui l'utilisent se réduisait, pour un son à usage unique, au
 * compteur EXACT du réel source — que `withViewStatsFor` tait partout ailleurs ;
 * et, le son réutilisé, la différence de deux lectures isolait encore les vues
 * d'autrui. La règle est la loi elle-même appliquée publication par
 * publication : `playCount` additionne les vues des publications DONT LE
 * LECTEUR EST L'AUTEUR, et rien d'autre. `postCount` (le nombre de
 * publications publiques, que la page du son liste) reste servi à tous.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { loadSoundStats } from '../soundStats';
import { withViewStatsFor } from '../viewStats';

const SON = 'dddddddddddddddddddddddd';
const REEL = 'eeeeeeeeeeeeeeeeeeeeeeee';
const REPRISE = 'ffffffffffffffffffffffff';
const AUTEUR = '507f1f77bcf86cd799430001';
const LECTEUR = '507f1f77bcf86cd799430002';

function prismaOf(posts: ReadonlyArray<{ id: string; authorId: string; viewCount: number }>) {
  return {
    soundUsage: { findMany: jest.fn<any>(async () => posts.map((p) => ({ soundId: SON, postId: p.id }))) },
    post: {
      findMany: jest.fn<any>(async (args: any) =>
        posts.map((p) => Object.fromEntries(Object.entries(p).filter(([k]) => args.select[k] !== undefined)))),
    },
  };
}

describe('loadSoundStats — le total de lectures d’un son suit la loi des compteurs de lecture', () => {
  it('ne rend pas, à un non-auteur, le compteur que la loi tait sur la publication elle-même', async () => {
    const reel = { id: REEL, authorId: AUTEUR, viewCount: 4321 };
    const stats = await loadSoundStats(prismaOf([reel]) as never, [SON], { viewerId: LECTEUR });
    const servieAuLecteur = withViewStatsFor(reel, LECTEUR);

    expect(servieAuLecteur.viewCount).toBe(0);
    expect(stats.get(SON)?.playCount).not.toBe(reel.viewCount);
    expect(stats.get(SON)).toEqual({ postCount: 1, playCount: 0 });
  });

  it('l’auteur du réel source lit ses propres vues', async () => {
    const stats = await loadSoundStats(prismaOf([{ id: REEL, authorId: AUTEUR, viewCount: 4321 }]) as never, [SON], { viewerId: AUTEUR });

    expect(stats.get(SON)).toEqual({ postCount: 1, playCount: 4321 });
  });

  it('réutiliser le son n’isole pas les vues d’autrui par différence : seules les SIENNES entrent', async () => {
    const posts = [
      { id: REEL, authorId: AUTEUR, viewCount: 4321 },
      { id: REPRISE, authorId: LECTEUR, viewCount: 12 },
    ];
    const stats = await loadSoundStats(prismaOf(posts) as never, [SON], { viewerId: LECTEUR });

    expect(stats.get(SON)).toEqual({ postCount: 2, playCount: 12 });
  });

  it('fail-closed : sans lecteur identifié, aucune vue', async () => {
    const stats = await loadSoundStats(prismaOf([{ id: REEL, authorId: AUTEUR, viewCount: 4321 }]) as never, [SON], { viewerId: null });

    expect(stats.get(SON)).toEqual({ postCount: 1, playCount: 0 });
  });
});
