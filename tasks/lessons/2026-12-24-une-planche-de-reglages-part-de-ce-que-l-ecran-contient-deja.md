## Une planche de réglages part de ce que l'écran contient déjà, pas de ce que le lot ajoute

**Date** : 2026-12-24 · **Issues** : #26338

### Le fait

La demande était de « mieux structurer la vue de configuration d'une
conversation, avec des aperçus clairs des configurations ». La planche livrée
montrait dix-sept vues de la durée de vie, des lignes système et des réglages du
groupe. Il y manquait l'affichage (bulles, script), le choix du fond, l'accent,
et toute la partie personnelle : ce que la personne règle pour elle, et le lien
d'amitié avec l'autre. Le porteur a dû les réclamer un par un.

### Pourquoi

J'ai dessiné la FEATURE que je venais de cadrer et je l'ai appelée « les
réglages ». Les réglages existants étaient pourtant dans le code, répartis entre
quatre endroits : la feuille d'informations, l'onglet Options, la feuille « Fond
et accent », la fiche du cercle. Aucun ne parlait de durée de vie, donc aucun
n'est entré dans mon champ. Restructurer une vue commence par savoir ce qu'elle
contient.

Le même jour, une fusion de `dev` a apporté un réglage de plus (« Traduction »,
par conversation). L'inventaire se refait donc au moment où l'on dessine.

> **Quand on demande de restructurer un écran, la première page de la planche est
> l'inventaire** : chaque réglage existant, sur chaque plateforme, avec le fichier
> qui le porte et sa place dans la nouvelle vue. Une ligne sans place est une
> question à poser, jamais un oubli que l'autre découvre.
