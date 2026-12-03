## Une carte ne dit jamais « rien ici » : ce qui n'existe pas ne se monte pas

**Date** : 2026-12-03 · **Domaine** : iOS, carte unifiée (#21420, après #21388 et #21397)

### Ce qui s'est passé

La carte unifiée a été livrée avec des états vides posés dessus : « personne ne te partage sa position », « aucune
publication par ici », un squelette de rail, une personne attendue absente. Un lot suivant (#21397) leur a même ajouté
des boutons. Le porteur les a tous refusés : sur une carte, il n'y a pas d'état vide.

Dans le même retour : la densité peinte en carrés nets, atténuée à 30 % côté amis, ne se lisait pas comme le dégradé de
l'ancienne carte ; et ma propre position n'était qu'un point muet, sans fiche.

### La règle

1. **Une carte est déjà un contenu.** La règle « états vide / chargement / erreur dessinés » vaut pour une liste, dont
   le vide est un écran blanc. Une carte sans épingle montre encore la carte : y poser une carte « rien ici » cache ce
   qu'il y a à voir. Sans personne localisée : ni rail, ni liste, ni fiche. Les erreurs gardent leur bannière.
2. **Une couche ne s'atténue que derrière ce qui la recouvre.** Seule sur la carte, la densité reste pleine.
3. **Une densité se peint en nappe**, par halos qui se fondent, pas en cellules à bords nets.
4. **Ce qui me représente a sa propre fiche**, faite de mes réglages (qui me voit, à quelle précision, jusqu'à quand,
   ce qui part avec), jamais la fiche d'un ami sans ses boutons.

### Comment l'appliquer

Avant de dessiner un état vide, demander ce que l'écran montre encore sans lui. S'il reste un contenu (carte, scène,
lecteur), l'état vide est en trop.
