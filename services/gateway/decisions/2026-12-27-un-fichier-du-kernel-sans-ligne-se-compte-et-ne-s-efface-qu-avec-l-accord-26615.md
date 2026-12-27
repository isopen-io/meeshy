## Un fichier du Kernel que plus aucune ligne ne nomme se compte, et ne s'efface qu'après sept jours et l'accord du porteur (#26615)

**Date** : 2026-12-27

Un élément supprimé perd sa ligne d'abord, ses fichiers ensuite. Une passerelle qui s'arrête entre les deux laisse des fichiers que rien ne cherchait. Ils sont chiffrés et leur clé est partie avec la ligne : ils ne prennent que de la place. L'ordre reste celui-là, l'inverse détruirait le contenu d'un élément encore vivant.

**Ce qui se compte**

- **`KernelSweepJob` parcourt les fichiers une fois par heure**, après le reste. Le disque et le seau se parcourent chacun pour lui-même : la panne de l'un n'arrête pas l'autre.
- **Seule la forme `kernel/<coffre>/<élément>/<n>` se voit.** Le reste n'est ni compté, ni touché.
- **Une ligne garde tout l'élément, quel que soit son état.** Un ajout en cours, une demande en attente de place, un coffre en cours d'effacement gardent donc leurs fichiers.
- **Un passage voit 10 000 dossiers et fichiers au plus**, et le suivant reprend là. Le repère vit en mémoire : un redémarrage recommence le tour.

**Ce qui s'efface**

- **Rien, tant que `KERNEL_ORPHAN_ERASE_ENABLED` ne vaut pas `true`.** Elle est éteinte partout, staging compris. En production, le premier compte se lit au journal, puis le porteur décide.
- **Sept jours de grâce**, comptés du fichier le plus récent de l'élément. Un ajout qui s'arrête vit un jour. Le reste couvre une base remise à la veille : les éléments ajoutés depuis n'y ont plus de ligne, et il faut le temps de s'en apercevoir. Une base plus ancienne que sept jours demande d'éteindre la variable d'abord.
- **La ligne se relit juste avant chaque élément**, par son identifiant et par son emplacement.

**Le doute n'efface rien**

- **Une lecture en panne**, du stockage ou de la base, arrête le passage avant le premier effacement.
- **Deux réponses qui diffèrent.** La base donne les lignes et leur nombre ; s'ils ne concordent pas, aucune n'est crue.
- **Une ligne retrouvée à la relecture** arrête le passage entier. Un identifiant disparu ne revient jamais : c'est le compte qui était faux.
- **Plus d'éléments sans ligne que d'éléments nommés**, depuis le début du tour : c'est la base qui n'est pas la bonne. Il n'y a pas de sortie automatique, quelqu'un doit regarder. Un stockage presque vide peut s'y arrêter aussi ; la place perdue y est petite.

**Un stockage qui refuse**

- **Le fichier refusé attend le tour suivant**, qui le retrouve en parcourant. Il ne laisse pas de trace dans `KernelRefusedFile`, faite pour les fichiers qu'on ne saurait plus nommer.
- **Dix minutes d'effacement par passage au plus.** Le passage suivant continue plus loin au lieu de retenter le même endroit : un seau muet n'arrête pas le tour.

**Le journal** ne porte que des nombres et des codes d'erreur. Jamais un coffre, un élément, un fichier, ni le message d'une erreur, qui peut citer un chemin.

**Preuve.** `kernel-orphan-files-mongo.test.ts` sur un vrai MongoDB et un vrai disque, `kernel-orphan-files.test.ts`, `kernel-shelves.test.ts`.
