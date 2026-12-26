## Un ajout avec code au Kernel ne compte le coffre qu'une fois, sans nouvel index (#26563)

**Date** : 2026-12-26

Pour rester exact, le quota se comptait avant d'écrire, puis après : un ajout lisait deux fois toutes les lignes du coffre.

**Ce qui change**

- **Le premier compte ne se fait plus que près du plafond.** Le second, après l'écriture, décide seul : lui voit les demandes simultanées. Un ajout devancé par d'autres sait le plafond proche ; il compte et attend alors avant de réécrire. Dans un coffre plein, l'ajout écrit donc sa ligne puis la retire, ce qui reste plus rapide qu'avant.
- **Un dépôt sans code garde ses deux comptes.** Le premier décide si la demande paie un jeton : refusée avant d'écrire, elle ne paie rien.
- **Un compte est une somme, plus un rangement par palier de taille.** Le même filtre, un seul groupe : quatre fois moins cher pour la base. La somme de Prisma est exacte au-delà de 32 bits (40 tirages comparés sur un vrai MongoDB, et le témoin « au palier près » du quota de 20 Gio).

**Pas d'index couvrant.** Essayé : `{ vaultId, epoch, state, cipherSize }`. Les comptes typés de Prisma relisent quand même chaque document, et l'ajout ne gagne rien (70 ms contre 75). Il ne sert qu'à une requête écrite à la main (12 ms contre 34 par compte), avec une migration de production qui attend l'accord du porteur. À rouvrir si le p95 du staging ne suffit pas.

**Mesures.** `POST /me/kernel/items`, même banc avant (`edbaa378695`) et après, joué deux fois chacun en alternance. MongoDB 9.0.9 local, manifestes de 6 000 caractères, machine partagée : ordres de grandeur. Médiane / p95 en millisecondes, premier et second passage.

| Coffre | Un ajout, avant | Un ajout, après | Vingt ensemble, avant | Vingt ensemble, après | Documents lus par ajout |
|---|---|---|---|---|---|
| 0 | 50 / 72 puis 35 / 44 | 25 / 46 puis 31 / 59 | 743 / 1 335 puis 481 / 882 | 300 / 452 puis 364 / 565 | 4 → 4 |
| 2 000 | 137 / 212 puis 111 / 152 | 35 / 51 puis 53 / 65 | 1 453 / 2 651 puis 1 216 / 2 315 | 377 / 645 puis 472 / 786 | 4 004 → 2 004 |
| 9 800 | 377 / 423 puis 357 / 407 | 75 / 94 puis 75 / 102 | 4 055 / 7 420 puis 3 512 / 6 463 | 745 / 1 357 puis 823 / 1 386 | 19 604 → 9 804 |
| 10 000, refusé | 357 / 385 puis 303 / 396 | 107 / 148 puis 116 / 139 | 3 517 / 6 508 puis 3 406 / 6 476 | 1 450 / 6 532 puis 1 116 / 2 042 | 20 000 → 20 006 |

Un ajout : 30 mesures. Vingt ensemble : 6 vagues, 120 mesures. Au premier passage, une vague de refus a duré 27 s ; 30 autres vagues n'ont pas dépassé 2,5 s, et la cause n'est pas établie.

**Reste.** Le coût suit toujours la taille du coffre. Le p95 du staging n'est pas mesuré.

**Preuve.** `kernel-deposit-mongo.test.ts` : un ajout ne parcourt le coffre qu'une fois, le quota se tient au palier près, et les témoins de simultanéité restent inchangés.
