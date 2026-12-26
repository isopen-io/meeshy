## La place d'un coffre du Kernel se compte deux fois, et s'attend (#25158)

**Date** : 2026-12-26

Les plafonds du Kernel (dépôts en cours, boîte, quota) doivent rester exacts quand plusieurs créations arrivent ensemble, d'une ou de plusieurs passerelles. Le détail est dans `docs/superpowers/specs/2026-12-24-kernel-depot-sans-code-design.md`, § 6.2 et § 6.6. Voici pourquoi c'est fait ainsi.

- **On compte les lignes, on ne tient pas de compteur.** Un compteur sur le coffre ferait de chaque création une écriture en conflit avec l'ouverture, et il dériverait à chaque ligne effacée ailleurs. Une ligne effacée rend sa place d'elle-même.
- **On compte avant d'écrire, puis après.** Avant, pour ne rien écrire qui ne tiendrait pas. Après, parce que deux demandes simultanées ne se voient qu'une fois écrites. Un ajout avec code ne garde que le second compte tant que le plafond est loin (#26563).
- **Seul ce qui est admis fait refuser.** Une ligne en attente peut se retirer l'instant d'après : refuser à cause d'elle laisserait une place vide. L'ordre des identifiants départage celles qui attendent. Si l'attente dure, la réponse demande de recommencer (`503`) ; « plein » enverrait la personne retirer des éléments pour rien (#26564).
- **Un retrait qui échoue ne change pas la réponse.** L'appelant lit le refus d'origine, le journal du serveur garde la panne (#26564).
- **L'attente se lit dans `depositTokenHash`, sans champ nouveau.** Une ligne en attente ne porte alors l'empreinte d'aucun jeton, donc n'ouvre rien : il n'y a pas de garde de plus à ne pas oublier.
- **Elle est datée.** Une demande arrêtée en chemin laisse sa ligne. Dix secondes : elle ne s'admet plus. Vingt : elle ne compte plus. Les deux délais diffèrent pour qu'une admission commencée à temps finisse sans qu'une autre ait déjà pris sa place.
- **`state` l'emporte sur l'attente.** Une passerelle plus ancienne peut valider une ligne sans effacer son attente ; gardée, elle compte et se rend.
- **Une file par coffre épargne la base, elle ne garantit rien.** Elle vit dans une passerelle ; entre deux, le recompte décide. Les dépôts et les ajouts avec code ont chacun la leur : le propriétaire n'attend pas derrière des dépôts.
- **Les dépôts en cours ne comptent pas contre un ajout avec code.** Le propriétaire ne les voit pas et ne peut pas les retirer. Le prix accepté : gardés ensuite, ils peuvent porter le coffre au-delà du quota, au plus de ce qu'admet la boîte.
- **Le jour ne paie que ce que l'heure accepte.** Sinon une demande refusée consommerait quand même le budget du jour.
- **Les dépôts n'ouvrent pas sans leurs deux index uniques.** Ce décompte ne protège pas d'un même identifiant écrit deux fois : l'index, si. La passerelle le vérifie et ne le crée jamais (#22266).

**Preuve.** `kernel-room.test.ts`, `kernel-deposit-limits.test.ts`, `kernel-deposit-two-gateways.test.ts`, et sur un vrai MongoDB `kernel-deposit-mongo.test.ts`.
