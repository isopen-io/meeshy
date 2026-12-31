## L'export hors du Kernel s'ouvre au rang Ambassadeur, ou dès le rôle de modérateur de la plateforme (#26949)

**Date** : 2026-12-31 — demande du porteur, précisée le même jour : « au moins modérateur de la plateforme, donc modo, admin, bigboss ».

**Décision.** Un compte exporte hors du Kernel à partir du rang **Ambassadeur** du jeu (Orateur, Oracle, Légende et Mythe compris), ou s'il est au moins modérateur de la plateforme (`MODERATOR`, `ADMIN`, `BIGBOSS`). `AUDIT` et `ANALYST` suivent leur rang.

- **Une loi** : `mayExportKernel({ rank, role })` (`packages/shared/utils/kernel-export.ts`).
- **Un verdict servi** : `mayExport` dans `GET /me/kernel`, dans les trois états du coffre. Les clients le lisent et ne recalculent rien : ni le rang ni le rôle ne se relisent sur l'appareil.
- **Fermé par défaut** : une lecture en échec, une réponse muette ou une passerelle plus ancienne ferment l'export.
- **Absent, jamais grisé.** Aucun texte n'explique le rang requis.

**Ce qu'est un export** : une copie lisible qui sort de Meeshy. Sur iOS, « Exporter » (menu, sélection, galerie, visionneuse) et « Enregistrer dans la galerie ». Sur le web, « Télécharger ». Android n'en a aucun ; s'il en gagne un, il lit `mayExport`.

**Ce qui ne change pas** : envoyer, poser dans une scène ou transférer dans Meeshy (décision du 2026-12-24).

**Limite.** Le contenu se déchiffre sur l'appareil : c'est une règle de produit, pas une protection. Une app déjà installée garde son bouton jusqu'à sa mise à jour.
