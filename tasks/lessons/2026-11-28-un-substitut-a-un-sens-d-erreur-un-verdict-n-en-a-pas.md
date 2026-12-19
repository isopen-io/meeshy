## Un substitut a un sens d'erreur ; un verdict n'en a pas

**Date** : 2026-11-28 · **Lot** : #20825 · **Trouvé** : en câblant le verdict de
non-lu, sur un site qui défendait DÉJÀ la bonne propriété

### Le cas

`computeConversationUnreadBadge` produit la pastille d'icône d'app des pushs.
Son doc-comment énonce exactement la règle juste :

> « Une carte incomplète est donc une PANNE, et une panne ne doit pas se lire
> *plus rien de non lu* : on lève, l'appelant omet le badge. »

Et sa garde testait la **TAILLE** de la carte rendue. Le raisonnement était bon :
un succès pré-remplit une entrée par conversation demandée, donc une carte trop
courte prouve une panne.

Mais le `catch` du comptage message-par-message rend des zéros **aux bonnes
clés**. Carte de taille parfaite, zéro information. La garde la lisait comme une
mesure, et l'icône du destinataire tombait à « plus rien », poussée par le
serveur, sur un accroc base d'une seule requête.

### Pourquoi c'est une leçon et pas une inattention

Le site n'avait pas oublié la question : **il y avait répondu par un
observable.** Un substitut est une implication, et une implication a un SENS :

| direction | ici |
|---|---|
| panne ⇒ propriété | **vrai** (une carte vide est bien une panne) |
| propriété ⇒ panne | la question qu'on ne pose pas |

C'est la seconde qui décide, et c'est celle qu'on saute, parce qu'on valide un
substitut en vérifiant qu'il attrape le cas qu'on a en tête.

> **Devant une garde qui INFÈRE une panne d'une propriété observable** — une
> taille, un compte, une clé absente, une liste vide, un horodatage nul —
> demander les DEUX : *qu'est-ce qui produit cette propriété SANS la panne, et
> la panne SANS cette propriété ?*

### Le signe qui était déjà là

Le témoin de ce site **CONSIGNAIT l'écart**, depuis #7199 :

> « Depuis #7199 (G2), `computeUnreadCounts` avale SA PROPRE panne et rend des
> zéros — une panne à CE niveau ne remonte donc plus jusqu'ici (écart
> consigné). »

Exact, daté, écrit au bon endroit — et **classé comme une limite du témoin**
plutôt que comme un trou de la garde. Un écart consigné dans un témoin dit ce
que le témoin ne voit pas ; il ne dit pas si quelqu'un d'autre le voit.

> **Un « écart consigné » se relit en demandant QUI le tient.** Si la réponse
> est « personne », ce n'est pas un écart, c'est un défaut avec une note.

### La forme générale, et où elle s'applique déjà

Un verdict n'a pas de sens d'erreur parce qu'il ne dérive de rien : la couche
qui SAIT le dit. Le dépôt en a trois, et les trois ont la même forme
(`{ valeur, complete }`), pour la même raison :

| verdict | la question |
|---|---|
| `LiveParticipantScan` | la lecture d'audience est-elle ENTIÈRE ? |
| `PlanOutcome` / `'unavailable'` | sais-je adresser par lecteur ? |
| `MeasuredUnreadCounts` (#20825) | ce compteur est-il MESURÉ ? |

Chacun est né le jour où un substitut a menti — une liste tronquée lue comme une
audience complète, un `null` lu comme « personne à adresser », une carte de
zéros lue comme « tout est lu ».
