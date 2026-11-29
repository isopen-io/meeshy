## Une prose juste par ACCIDENT est une dette, pas une documentation (#20846)

### Le fait

Un lot d'audience (#20846) a élargi une diffusion et écrit, sur le site et dans
sa décision, la raison pour laquelle élargir ne fuit pas :

> « le verdict `{kind:'room'}` — celui qui AFFIRME que la room entière peut
> lire, donc qu'il n'y a personne à exclure »

L'audit adversarial l'a mesuré **faux comme phrase et juste comme conclusion**.
`{kind:'room'}` n'affirme QUE l'absence de plancher d'historique : la loi sort
sur deux retours précoces qui ne regardent rien d'autre, et sa branche
RESTREINTE applique ensuite deux filtres que la branche de room n'a jamais
(`PARTICIPATION_VIVANTE`, `withoutExpiredShareLinks`). Il n'y avait pourtant
aucune fuite atteignable — l'audit l'a cherchée site par site — parce que la loi
d'appartenance de la room de conversation **se trouve être** la même, par
coïncidence de six sites d'éviction indépendants.

### Pourquoi c'est une dette, et pas un détail de rédaction

Une justification fausse **rend la décision irrévisable pour qui vient après**.
Le lot suivant lit « le verdict affirme que tout le monde peut lire », n'a aucune
raison d'aller voir ce que la room garde vraiment, et la prochaine éviction
adossée à autre chose que la clause mesurée sera une fuite sans témoin.

> Le coût d'une prose juste par accident n'est pas payé par le lot qui l'écrit.
> Il est payé par celui qui s'y fie.

### La question à poser

Devant toute phrase de la forme « ce verdict / ce champ / cette loi AFFIRME
que X », demander :

> **affirme-t-il X, ou se trouve-t-il COÏNCIDER avec X aujourd'hui ?**

La seconde réponse n'interdit pas le lot — elle change ce qu'il doit livrer :
la coïncidence s'ÉCRIT comme une coïncidence, avec la liste des sites qui la
produisent, et elle appelle une garde de source. Une coïncidence énoncée comme
une propriété est le mode de panne que ce dépôt documente déjà sous
« une justification fausse rend la décision irrévisable ».

### Le corollaire sur le BÉNÉFICE annoncé

Le même lot a surévalué son propre symptôme : il affirmait qu'une ligne de liste
« restait dans la langue de l'expéditeur indéfiniment », alors que, soixante
lignes plus bas dans la MÊME fonction, un autre fan-out adressait déjà la room
personnelle de chaque lecteur. Le vrai manque était réel mais plus étroit.

> La règle du dépôt « piège armé ≠ panne, et la distinction se MESURE » vaut
> aussi du bénéfice d'un correctif. La question est *quel canal servait déjà ce
> lecteur, et pour quels messages ?*, et elle se répond en lisant la SUITE de la
> fonction qu'on corrige — pas en raisonnant sur le canal qu'on a sous les yeux.
> **Annoncer une panne qu'on n'a pas mesurée coûte la confiance dans les cycles
> où il y en a une.**

### Et le corollaire sur ce qu'un lot d'audience n'a pas à trancher

L'audit a trouvé, sur le même canal, qu'aucune garde ne retient le texte traduit
d'un message à vue unique, flouté ou éphémère. La tentation est de le réparer
dans le lot — on a le `select` sous la main, trois colonnes suffisent. Mais
retenir la traduction d'un message ÉPHÉMÈRE serait une perte de Prisme pendant
toute sa vie utile, pas un gain de confidentialité : les trois drapeaux
s'arbitrent SÉPARÉMENT, et c'est une décision de produit.

> **Un lot d'audience ferme la surface qu'il OUVRE, et ouvre une issue pour
> celle qu'il trouve.** Ni l'ignorer (il l'a vue), ni la réparer à la hâte sous
> une décision qu'il n'a pas instruite. Le fail-closed ne porte alors que sur la
> population NEUVE, et le site DIT que le reste n'est pas gardé.
