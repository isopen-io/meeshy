## Une route idempotente ne REFAIT pas ce que le premier passage n'a pas fait

**Date** : 2026-11-30 · **Lot** : #21086 · **Journal** : `tasks/realtime-sync-audit-2026-11-30-21086.md`

L'idempotence est une bonne propriété, et le dépôt l'a posée pour de bonnes
raisons : `POST /reactions` répond 200 sur `unchanged` plutôt que de réécrire,
`DELETE` répond « already absent » plutôt qu'un 404 que l'outbox iOS traiterait
comme un refus définitif. Les deux commentaires qui l'expliquent sont justes.

Ce qu'aucun des deux ne dit : **le court-circuit d'idempotence est posé AVANT la
diffusion.** Alors, quand le premier passage commet l'écriture puis échoue AVANT
sa sortie, le rejeu ne répare rien — il constate que l'écriture est là et répond
succès sans rien annoncer. La réaction reste en base et n'atteint jamais
personne ; au retrait, les pairs gardent à l'écran une réaction qui n'existe
plus.

> La question à poser à une route idempotente n'est pas **« le rejeu est-il
> sûr ? »** — il l'est — mais **« le rejeu REFAIT-il ce que le premier passage
> n'a pas fait ? »**. Et la réponse est non dès que le court-circuit précède la
> sortie.

Ce qui rend le défaut discret est que les deux moitiés sont irréprochables
séparément : l'idempotence est correcte, la lecture qui tombe est un accident
légitime. C'est leur COMPOSITION qui transforme une panne transitoire en perte
définitive — et une composition n'a pas de site où rougir.

Deux corollaires, tous deux mesurés dans ce lot :

1. **Une écriture commise ne doit pas rendre une erreur.** Le `catch` englobant
   de la route transformait une lecture d'enrichissement en `500` pour une
   réaction présente en base. Un statut d'échec sur une écriture réussie n'est
   pas seulement faux : il ARME le rejeu qui scellera la perte.
2. **La réparation est à l'entrée, pas au rejeu.** Rendre la lecture récupérable
   (servir l'événement sans son champ, et laisser partir les deux sorties) ferme
   le défaut sans toucher à l'idempotence — tandis que déplacer le court-circuit
   après la diffusion aurait fait diffuser un no-op à chaque rejeu.

Et la raison pour laquelle le lot précédent ne l'avait pas vu tient en une
phrase : **il avait rendu la lecture récupérable chez UN émetteur sur cinq.** Le
cliquet voisin demandait « qui ÉMET ? », tous les cinq passaient déjà par la
source unique des audiences, et il était vert. Deux instruments, deux questions :
« qui émet ? » ne dit rien de ce que l'émetteur a dû LIRE pour composer sa
charge.
