## Un témoin que mon lot rend ROUGE nomme peut-être la moitié manquante de sa règle

*2026-12-19 — #25021, dans les heures qui suivent #24930.*

**Le fait**

#24930 a fait entrer la suppression d'un commentaire dans la file durable, pour
qu'un réseau coupé ne la perde plus. Son transport enfilait sur **n'importe
quelle** erreur levée par l'appel REST. Deux témoins de `dev` en sont devenus
rouges :

| témoin | ce qu'il stubbe | ce qu'il attend |
|---|---|---|
| `test_remove_refused_restoresTheThreadAndTheCount` | `APIError.serverError(403, "forbidden")` | le fil RESTAURÉ |
| `test_deleteComment_failure_rollsBack` | `NSError(domain: "test", code: 500)` | le commentaire RESTAURÉ |

La lecture immédiate — et c'est elle qui est fausse — était : « ces témoins
encodent le contrat d'AVANT, mon lot l'a remplacé, donc il faut les réécrire ».

Ils n'étaient pas périmés. Ils nommaient **la moitié de la règle qui
manquait** : un refus TERMINAL du serveur n'est pas un échec que le rejeu
résoudra. Enfilé, il produit exactement le défaut que #24930 décrivait dans sa
PROPRE leçon — *un geste enfilé puis refusé réussit à l'écran et échoue en base,
sans que personne ne l'apprenne*. Le commentaire reste retiré sous les yeux du
modérateur, une ligne se réessaie jusqu'à épuisement, et rien n'avertit
personne.

**La règle**

> Devant un témoin que mon propre lot vient de rendre rouge, la question n'est
> pas « que faut-il réécrire pour qu'il repasse ? » mais **« qu'affirmait-il que
> mon lot a cessé de tenir, et avais-je le droit de cesser de le tenir ? »**.

Le discriminant qui tranche, et il est bon marché : **écrire le correctif, puis
rejouer le témoin SANS y toucher.** S'il repasse, la règle était incomplète et
le témoin avait raison. S'il faut le réécrire pour qu'il passe, alors seulement
on a changé un contrat — et il faut dire lequel, et pourquoi.

Ici le correctif (n'enfiler que ce qu'un rejeu peut résoudre, fail-closed) fait
repasser les DEUX témoins **sans une ligne de modification**. C'est la preuve la
plus forte qu'on puisse obtenir que le correctif est le bon et que la première
lecture était la mauvaise.

**Pourquoi l'erreur est attirante**

Un lot qui vient d'établir une règle neuve la tient pour la règle ENTIÈRE. Le
témoin rouge ressemble alors à un vestige, et le réécrire ressemble à finir le
travail. Rien ne distingue, à l'œil, « ce témoin est périmé » de « ce témoin
garde ce que je viens de casser » — sauf de le rejouer intact.

Et le piège s'est refermé sur le lot qui avait ÉCRIT la leçon jumelle quelques
heures plus tôt (« un dispatcher orphelin est armé par ce que son payload ne
porte pas ») : *écrire une règle ne l'applique pas au lot qui l'écrit*, déjà
constaté au cycle 312, et vrai une fois de plus.

**Corollaire sur les politiques de rejeu**

Deux prédicats « cette erreur est-elle rejouable ? » peuvent coexister avec des
DÉFAUTS OPPOSÉS sans être des jumelles, quand le coût d'erreur est opposé :
`PushDeliveryReceiptService.isRetryable` rend `true` par défaut (perdre un
accusé coûte une métrique) ; `CommentDeletionRetry.mayQueue` rend `false`
(avaler un refus affiche comme fait un retrait qui n'a pas eu lieu). L'asymétrie
est ÉCRITE aux deux endroits, sans quoi quelqu'un les unifiera.
