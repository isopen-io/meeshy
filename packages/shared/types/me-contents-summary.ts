import { z } from 'zod';

/**
 * « MES CONTENUS » — les trois comptes de la fiche de SOI (#19398, planche
 * `profil-vue-finale/src/Moi-Actions.dc.html`) : messages favoris, publications
 * enregistrées, packs de « Mes packs ». `GET /api/v1/users/me/contents/summary`.
 *
 * Chaque compte est celui que la liste correspondante rendrait au même instant
 * (un favori sur un message supprimé, une publication devenue invisible au
 * titulaire ou un pack retiré ne comptent pas). De SOI seulement : jamais
 * ajouté à la fiche d'un autre lecteur.
 *
 * `ownedPacks` est le nombre de packs que « Mes packs » liste : la vitrine
 * (`GET /packs/shop`) réduite aux packs INSTALLÉS — un pack gratuit installé
 * compte, un pack acheté puis retiré ne compte pas.
 */
export const meContentsSummarySchema = z.object({
  starredMessages: z.number().int().min(0),
  bookmarkedPosts: z.number().int().min(0),
  ownedPacks: z.number().int().min(0),
});

export type MeContentsSummary = z.infer<typeof meContentsSummarySchema>;
