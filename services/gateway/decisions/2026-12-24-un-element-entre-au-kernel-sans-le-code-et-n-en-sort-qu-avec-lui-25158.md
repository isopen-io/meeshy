## Un élément entre au Kernel sans le code et n'en sort qu'avec lui (#25158)

**Date** : 2026-12-24

La spécification fait foi : `docs/superpowers/specs/2026-12-24-kernel-depot-sans-code-design.md`, § 6. Ce qui suit est ce qu'il ne faut pas défaire dans la passerelle.

- **Une ligne du Kernel vient d'un dépôt ou du code, et se reconnaît à `depositKeyId`.** Présent : dépôt non converti. La validation du code refuse une telle ligne ; elle la rendrait « gardée » sans clé pour la lire.
- **Le code gagne toujours.** Un ajout avec code remplace un dépôt en cours ; un dépôt ne touche jamais un ajout avec code. Tout refus d'un dépôt laisse donc une sortie, sauf le quota, qui vaut pour les deux chemins.
- **Un `_id` ne porte qu'une clé de contenu.** Reprendre avec un autre sceau crée une ligne neuve, sous un préfixe neuf. C'est ce qui permet à une part en retard de rester en place sans rien abîmer.
- **La ligne se supprime avant ses fichiers**, sous la condition lue, et les fichiers seulement si la ligne est bien partie.
- **Une paire par dossier et par époque.** La première écriture gagne, il n'y en a pas de seconde, et chaque appareil reçoit celle que la base porte. Deux lignes pour un même dossier : ce dossier n'a pas de dépôt.
- **Le jeton de dépôt n'ouvre rien.** Il écrit, valide ou abandonne UN élément du compte authentifié, et l'état du coffre se relit à chaque appel.
- **La boîte compte aussi les dépôts en cours, à leur taille déclarée.** Sinon vingt déclarations sans un octet rempliraient le quota, et avec lui le parcours du code.
- **Les anciens clients ne voient aucune ligne `DEPOSITED`** (en-tête `X-Kernel-Deposits: 1`). Une notification le leur dit, au plus une fois par jour ; elle n'empêche jamais d'ouvrir.
- **`KERNEL_DEPOSIT_ENABLED` était fermé par défaut** (ouvert depuis le 2026-12-31, #26565) et ne coupe que la création : ce qui est déposé reste lisible et retirable. Avant de l'ouvrir, rejouer la migration nommée des index du Kernel et vérifier qu'aucune instance plus ancienne ne sert l'environnement.
- **On revient en arrière par l'interrupteur, pas par l'image.** Une image d'avant n'est possible qu'après `node dist/src/services/kernel/kernelDepositRollbackCli.js`, qui efface les dépôts en cours et sort en erreur tant qu'il reste un élément déposé.

**Preuve de concurrence.** `kernel-deposit-mongo.test.ts` tourne contre un vrai `mongod` 8.0 en jeu de réplicas (`describeWithMongod`). Retirer la condition d'une des écritures y fait rougir un témoin. Sans le binaire, la suite se saute en local et échoue en CI.

**Reste dû** : un audit cryptographique tiers avant la production, et la confirmation des deux valeurs du quota (10 000 éléments, 20 Gio) par le porteur.
