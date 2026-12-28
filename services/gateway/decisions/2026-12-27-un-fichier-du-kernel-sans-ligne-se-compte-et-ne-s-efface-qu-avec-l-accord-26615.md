## Un fichier du Kernel que plus aucune ligne ne nomme se compte, et ne s'efface qu'après sept jours et l'accord du porteur (#26615)

**Date** : 2026-12-27

Un élément supprimé perd sa ligne d'abord, ses fichiers ensuite. Une passerelle qui s'arrête entre les deux laisse des fichiers que rien ne cherchait. Ils sont chiffrés et leur clé est partie avec la ligne : ils ne prennent que de la place. L'ordre reste celui-là, l'inverse détruirait le contenu d'un élément encore vivant.

**Ce qui se compte**

- **`KernelSweepJob` parcourt les fichiers une fois par heure**, après le reste. Le disque et le seau se parcourent chacun pour lui-même : la panne de l'un n'arrête pas l'autre.
- **Seule la forme `kernel/<coffre>/<élément>/<n>` se voit.** Le reste n'est ni compté, ni touché.
- **Une ligne garde tout l'élément, quel que soit son état.** Un ajout en cours, une demande en attente de place, un coffre en cours d'effacement gardent donc leurs fichiers.
- **Un passage voit 10 000 dossiers et fichiers au plus**, et le suivant reprend là. Le repère vit en mémoire : un redémarrage recommence le tour.
- **Une ligne du journal dit ce qu'elle vaut.** Tant que le tour n'est pas fini, elle porte `round: partial` et `soFar`, ce qui est compté jusque-là. La dernière porte `round: complete` et `total`, le compte de tout le support. Aucune ligne : ce support n'a pas de fichier du Kernel.
- **Un fichier que le stockage a déjà refusé se compte à part** (`refused`). `KernelRefusedFile` le suit et le retente à son rythme (#26095) : ce balayage ne l'efface pas, et ne le compte ni dans `orphans` ni dans `files`.

**Ce qui s'efface**

- **Rien par ce balayage, tant que `KERNEL_ORPHAN_ERASE_ENABLED` ne vaut pas `true`.** Elle est éteinte partout, staging compris. En production, le porteur décide sur la ligne `round: complete` de chaque support, jamais sur une ligne `partial`. Un stockage de plusieurs tranches demande autant d'heures sans redémarrage.
- **Sept jours de grâce**, comptés du fichier le plus récent de l'élément. Un ajout qui s'arrête vit un jour. Le reste couvre une base remise à la veille : les éléments ajoutés depuis n'y ont plus de ligne, et il faut le temps de s'en apercevoir.
- **Ce que la grâce ne protège pas** : elle se compte de l'écriture du fichier, pas de la disparition de la ligne. Un élément ancien dont la ligne serait perdue par erreur part au premier passage, qui a lieu dès le démarrage de la passerelle, si moins de la moitié du tour est dans ce cas. La variable s'éteint donc avant toute restauration de la base, quel que soit l'âge de la sauvegarde ; c'est écrit à côté d'elle et dans `docs/BACKUP_SYSTEM.md`.
- **La ligne se relit juste avant chaque élément**, par son identifiant et par son emplacement.

**Le seau a déjà un autre balayage**

- **`sweepBucket` (`mediaBucketSweep.ts`, #11267) ne lit pas cette variable.** Là où le miroir du seau est appliqué (`MEDIA_S3_MIRROR_FOLLOW=on` en staging, ou en production avec l'accord donné au miroir), il efface chaque heure du seau tout objet sans ligne après 24 heures, `kernel/` compris. C'était vrai avant ce lot.
- **Donc, sur un tel seau**, le compte `bucket` reste proche de zéro, et les sept jours n'y protègent rien. Ils ne valent que pour le disque, et pour un seau sans ce miroir.
- **À trancher, dans une issue à part** : `sweepBucket` laisse `kernel/` à ce balayage, ou les deux délais restent et s'assument.

**Le doute n'efface rien**

- **Une lecture en panne**, du stockage, des lignes ou des fichiers déjà refusés, arrête le passage avant le premier effacement.
- **Deux réponses qui diffèrent.** La base donne les lignes et leur nombre ; s'ils ne concordent pas, aucune n'est crue.
- **Une ligne retrouvée à la relecture** arrête le passage entier. Un identifiant disparu ne revient jamais : c'est le compte qui était faux.
- **Plus d'éléments sans ligne que d'éléments nommés**, depuis le début du tour : c'est la base qui n'est pas la bonne. Il n'y a pas de sortie automatique, quelqu'un doit regarder. Un stockage presque vide peut s'y arrêter aussi ; la place perdue y est petite.

**Un stockage qui refuse**

- **Un fichier refusé par ce balayage attend le tour suivant**, qui le retrouve en parcourant. Il ne laisse pas de trace dans `KernelRefusedFile`, faite pour les fichiers qu'on ne saurait plus nommer.
- **Dix minutes d'effacement par passage au plus.** Le passage suivant continue plus loin au lieu de retenter le même endroit : un seau muet n'arrête pas le tour.

**Le journal** ne porte que des nombres et des codes d'erreur. Jamais un coffre, un élément, un fichier, ni le message d'une erreur, qui peut citer un chemin.

**Preuve.** `kernel-orphan-files-mongo.test.ts` sur un vrai MongoDB et un vrai disque, `kernel-orphan-files.test.ts`, `kernel-shelves.test.ts`. Le balayage du seau : `mediaBucketSweep.test.ts`, « retire celles d'un élément effacé ». La variable et la restauration : `kernel-orphan-erase-off-everywhere.test.ts`.
