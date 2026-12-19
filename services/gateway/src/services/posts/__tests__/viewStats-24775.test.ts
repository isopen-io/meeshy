/**
 * #24775 — le nombre de vues d'une story, d'un post ou d'un réel ne part qu'à
 * son AUTEUR. Pour tout autre lecteur — ami, inconnu, sans compte, ADMIN non
 * auteur, republieur — chaque compteur de lecture part à 0 et chaque
 * ventilation à `{}` : la clé reste (rétrocompatibilité, #9223), la valeur ne
 * dit plus rien.
 *
 * Les compteurs visés sont ceux que `postCounters.ts` déclare comme compteurs
 * de LECTURE (`POST_COUNTERS`, `POST_BREAKDOWNS`) : un compteur ajouté là est
 * gardé ici sans qu'on y pense. Les compteurs d'ENGAGEMENT publics (j'aime,
 * commentaires, republications, partages, favoris) restent servis à tous.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { POST_BREAKDOWNS, POST_COUNTERS } from '../postCounters';
import { mayReadViewStats, viewStatsOwnerOf, withViewStatsFor } from '../viewStats';

const AUTEUR = '507f1f77bcf86cd799430001';
const LECTEUR = '507f1f77bcf86cd799430002';
const AUTEUR_ORIGINAL = '507f1f77bcf86cd799430003';

const statsPleines = () => ({
  viewCount: 41,
  impressionCount: 120,
  postOpenCount: 9,
  qualifiedViewCount: 7,
  playCount: 5,
  anonymousViewCount: 3,
  anonymousImpressionCount: 11,
  uniqueViewCount: 30,
  anonymousUniqueViewCount: 2,
  openCountByOrigin: { feed: 4 },
  viewCountByProvenance: { direct: 6 },
  listingViewCountByOrigin: { profile: 8 },
});

const engagementPublic = () => ({
  likeCount: 12,
  commentCount: 4,
  repostCount: 2,
  shareCount: 1,
  bookmarkCount: 3,
  reactionCount: 12,
});

const publication = (extra: Record<string, unknown> = {}) => ({
  id: 'p1',
  authorId: AUTEUR,
  type: 'POST',
  author: { id: AUTEUR, username: 'auteur' },
  ...statsPleines(),
  ...engagementPublic(),
  ...extra,
});

const statsMuettes = () => ({
  ...Object.fromEntries(POST_COUNTERS.map((champ) => [champ, 0])),
  ...Object.fromEntries(POST_BREAKDOWNS.map((champ) => [champ, {}])),
});

describe('#24775 — la loi : seul l’auteur lit ses compteurs de lecture', () => {
  it('l’auteur lit ses compteurs tels quels', () => {
    expect(withViewStatsFor(publication(), AUTEUR)).toEqual(publication());
  });

  it('un autre lecteur reçoit chaque compteur de lecture à 0 et chaque ventilation vide — et garde les clés', () => {
    const servie = withViewStatsFor(publication(), LECTEUR);

    expect(servie).toMatchObject(statsMuettes());
    for (const champ of [...POST_COUNTERS, ...POST_BREAKDOWNS]) expect(servie).toHaveProperty(champ);
  });

  it('les compteurs d’engagement publics restent servis à tout lecteur', () => {
    expect(withViewStatsFor(publication(), LECTEUR)).toMatchObject(engagementPublic());
    expect(withViewStatsFor(publication(), undefined)).toMatchObject(engagementPublic());
  });

  it('un lecteur SANS compte ne lit rien', () => {
    expect(withViewStatsFor(publication(), undefined)).toMatchObject(statsMuettes());
    expect(withViewStatsFor(publication(), null)).toMatchObject(statsMuettes());
    expect(withViewStatsFor(publication(), '')).toMatchObject(statsMuettes());
  });

  it('un auteur INCONNU ferme la lecture, même au lecteur qui se dit auteur', () => {
    const sansAuteur = publication({ authorId: undefined, author: undefined });

    expect(withViewStatsFor(sansAuteur, AUTEUR)).toMatchObject(statsMuettes());
    expect(mayReadViewStats({}, AUTEUR)).toBe(false);
  });

  it('la loi ne connaît aucun rôle : un ADMIN non auteur lit ce que lit un lecteur ordinaire', () => {
    const adminNonAuteur = LECTEUR;
    expect(mayReadViewStats(publication(), adminNonAuteur)).toBe(false);
  });

  it('une projection sans `authorId` (le plateau des stories) trouve l’auteur par `author.id`', () => {
    const plateau = publication({ authorId: undefined });

    expect(viewStatsOwnerOf(plateau)).toBe(AUTEUR);
    expect(withViewStatsFor(plateau, AUTEUR)).toMatchObject({ viewCount: 41 });
    expect(withViewStatsFor(plateau, LECTEUR)).toMatchObject({ viewCount: 0 });
  });

  it('`authorId` fait foi devant `author.id`', () => {
    expect(viewStatsOwnerOf({ authorId: AUTEUR, author: { id: LECTEUR } })).toBe(AUTEUR);
  });

  it('n’ajoute aucune clé que la ligne ne portait pas', () => {
    const maigre = { id: 'p1', authorId: AUTEUR, viewCount: 5 };

    expect(withViewStatsFor(maigre, LECTEUR)).toEqual({ id: 'p1', authorId: AUTEUR, viewCount: 0 });
  });

  it('l’ORIGINAL imbriqué d’une republication suit SON auteur, pas celui de la republication', () => {
    const republication = publication({
      repostOf: { id: 'o1', author: { id: AUTEUR_ORIGINAL }, ...statsPleines(), ...engagementPublic() },
    });

    const parRepublieur = withViewStatsFor(republication, AUTEUR);
    const parAuteurOriginal = withViewStatsFor(republication, AUTEUR_ORIGINAL);

    expect(parRepublieur).toMatchObject({ viewCount: 41 });
    expect(parRepublieur.repostOf).toMatchObject({ ...statsMuettes(), ...engagementPublic() });
    expect(parAuteurOriginal).toMatchObject({ viewCount: 0 });
    expect(parAuteurOriginal.repostOf).toMatchObject({ viewCount: 41, impressionCount: 120 });
  });

  it('un original absent ou retiré (`repostOf: null`) reste tel quel', () => {
    expect(withViewStatsFor(publication({ repostOf: null }), LECTEUR)).toMatchObject({ repostOf: null, viewCount: 0 });
  });

  it('est idempotente', () => {
    const une = withViewStatsFor(publication(), LECTEUR);
    expect(withViewStatsFor(une, LECTEUR)).toEqual(une);
  });
});
