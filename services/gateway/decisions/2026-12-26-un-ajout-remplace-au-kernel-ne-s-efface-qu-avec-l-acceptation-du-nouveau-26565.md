## Un ajout remplacé au Kernel ne s'efface qu'avec l'acceptation du nouveau, et la file d'un coffre a une limite (#26565)

**Date** : 2026-12-26

À régler avant d'allumer l'ajout sans code. Le détail est dans `docs/superpowers/specs/2026-12-24-kernel-depot-sans-code-design.md`, § 6.2 et § 6.4.

**Remplacer**

- **Effacer et accepter sont une seule transaction.** Avant, l'ancienne ligne et ses parts partaient dès que la nouvelle commençait à attendre sa place. Refusée ensuite, elle laissait tout à renvoyer.
- **En attendant, la nouvelle ligne porte un identifiant provisoire.** L'index unique `[vaultId, clientItemId]` ne laisse le vrai qu'à une ligne, et c'est l'ancienne qui le garde. Un champ de plus au schéma aurait demandé une migration ; un `clientItemId` avec deux-points ne peut venir d'aucun appareil, donc rien ne trouve cette ligne avant son acceptation.
- **L'ancienne ne compte pas contre celle qui la remplace.** Le quota d'un remplacement reste la différence des deux.
- **Une passerelle plus ancienne ne casse rien.** Elle voit l'ancienne ligne, qu'elle remplace à sa façon ; la nouvelle échoue alors à s'accepter, se retire, et la demande relit.

**La file**

- **300 demandes sans réponse par compte et par passerelle**, une file pour les dépôts, une pour les ajouts avec code. C'est ce qu'un compte peut commencer de dépôts en une heure : au-delà, attendre ne servirait à rien. Les apps, elles, ajoutent un élément à la fois. Les 250 demandes simultanées des témoins passent.
- **On compte de l'arrivée à la réponse.** Pas à partir du tour : une base qui ne répond plus retient les demandes dans la lecture du coffre, bien avant. Pas jusqu'à la fin du tour : elles s'accumuleraient de cinq secondes en cinq secondes. D'où un compte par personne, seul connu à l'arrivée ; elle n'a qu'un coffre.
- **Au-delà : `503 KERNEL_UNAVAILABLE`, `Retry-After: 2`.** Les apps installées lisent déjà ce refus et passent au code.

**La pause**

- **Elle se relit au moment d'accepter**, avec le réglage et l'époque. Une demande peut attendre dans la file le temps que des codes faux ferment le coffre.

**Preuve.** `kernel-deposit-mongo.test.ts` sur un vrai MongoDB, `kernel-turns.test.ts`. `KERNEL_DEPOSIT_ENABLED` reste éteint. Les deux index uniques (#22266) restent à poser sur le staging avant de l'allumer.
