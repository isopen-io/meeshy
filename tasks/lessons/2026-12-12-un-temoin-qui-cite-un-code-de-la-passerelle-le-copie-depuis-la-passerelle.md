## Un témoin qui cite un code de la passerelle le COPIE depuis la passerelle

**2026-12-12 · cycle 258 · #23458, #23460, #22437, #23429**

### Ce qui s'est passé

`engine-join-no-ack.test.ts` (#22437) affirmait, sur les TROIS chemins de jointure
d'appel, qu'« un refus n'émet aucun départ ». Il le prouvait avec le code
`NOT_PARTICIPANT`.

**Ce code n'existe pas.** Celui de la passerelle est `NOT_A_PARTICIPANT`
(`CALL_ERROR_CODES`, `packages/shared/types/call-error-codes.ts`), et aucune ligne du
dépôt — passerelle, shared, iOS, Android — ne produit l'autre orthographe. Le témoin
décrivait donc une propriété de la passerelle avec un code qu'elle ne rend jamais, et il
était vert depuis son premier jour.

Il l'est resté parce que la loi d'alors ne devait RIEN sur ce chemin : le verdict était
le même pour tous les codes, donc l'orthographe n'avait aucune conséquence. Le lot
#23458, qui fait payer un départ à un refus **dont rien ne prouve qu'il précède
l'écriture de la participation**, la retourne : un code inconnu doit son départ, un
`NOT_A_PARTICIPANT` n'en doit aucun. La faute de frappe a cessé d'être sans effet le jour
où le domaine qu'elle habite a cessé d'être plat.

### La règle

**Un témoin qui parle d'un code, d'un nom d'événement ou d'une clé de l'autre côté du fil
le COPIE depuis sa source, il ne le retape pas.** Une paraphrase à une lettre près ne
casse pas le témoin : elle le rend vrai d'un **autre monde** que le nôtre, et verte.

Et le discriminant utile n'est pas « ce code existe-t-il ? » — question qu'on ne se pose
pas en écrivant un double — mais **« d'où vient cette constante ? »**. Un littéral tapé à
la main n'a pas de provenance ; un `CALL_ERROR_CODES.NOT_A_PARTICIPANT` en a une, et le
compilateur la vérifie. C'est la même famille que *un témoin de contrat de fil part de la
charge utile RÉELLE de l'émetteur, copiée clé par clé* (cycle 92 bis), appliquée non à la
forme d'une charge mais à **une seule chaîne**, là où elle est la totalité du contrat.

> Un témoin qui ne peut pas tomber est connu (cycle 62) ; celui-ci pouvait tomber, mais
> sur un monde adjacent. **La question « sous quelle mutation ce témoin rougit-il ? » a
> une petite sœur : « de quel SYSTÈME parle-t-il ? »**

### La seconde moitié : un cliquet se prouve rouge sous CHACUNE des mutations qu'il nomme

Le même lot a posé un cliquet de source côté passerelle — il coupe le gestionnaire
`call:join` à l'endroit où la participation est écrite, et refuse qu'un refus classé
« preuve » devienne atteignable après l'écriture. Trois mutations ont été jouées contre
lui.

| mutation | verdict attendu | verdict obtenu |
|---|---|---|
| une preuve (`MAX_PARTICIPANTS_REACHED`) acquittée APRÈS l'écriture | rouge | **rouge** |
| une classe d'erreur retirée de l'inventaire | rouge | **rouge** |
| un refus neuf AVANT l'écriture, au code non classé | rouge | **VERT** |

La troisième a trouvé un trou **dans le cliquet lui-même** : son relevé ne lisait les
codes qu'en `CALL_ERROR_CODES.X`, et la mutation les avait écrits en littéral entre
quotes — une orthographe qui vit dans ce même fichier, quelques lignes plus bas. Une
relecture ne l'aurait pas dit ; les deux premières mutations, rouges, auraient suffi à
clore la vérification.

> **Prouver le rouge n'est pas « montrer que le garde tombe », c'est le montrer sous
> CHAQUE mutation qu'il prétend attraper.** Un garde de forme ne garde que les formes
> qu'il connaît (cycle 256, #23474) ; le seul instrument qui dit lesquelles sont
> couvertes est une mutation par forme.


### Corollaire mesuré trois lots plus tard (#23524) : un tenant-lieu finit par DÉFINIR la classe qu'il illustre

Deux témoins employaient `RATE_LIMIT_EXCEEDED` comme **exemple** de « refus sans preuve ».
Ce code n'en est pas un : la passerelle l'oppose à la PORTE, et **aucun `throw` du dépôt ne
le porte** — il ne peut donc atteindre aucun `catch`, seule voie par laquelle un code
serait servi après l'écriture. Il prouve l'absence de ligne.

Mais tant que deux témoins l'affirmaient « sans preuve », le faire entrer dans le jeu de
preuve les faisait tomber — et un lot entier a cité cette chute comme une raison de ne pas
l'instruire. **L'exemple avait cessé d'illustrer la classe pour la définir.**

> Devant un témoin qui gèle un comportement, demander : *ce code est-il là parce qu'une
> décision l'a choisi, ou parce qu'il était à portée de main quand on a écrit le témoin ?*
> La réponse ne se lit pas dans le témoin ; elle se mesure chez l'émetteur — ici, en
> comptant les `throw` qui portent le code (zéro pour trois d'entre eux).

Et le correctif n'est pas de supprimer le témoin : c'est de lui rendre un code qui porte
VRAIMENT sa classe, puis de lui donner un jumeau qui atteste le comportement neuf. La
propriété gardée (*un départ dû part une fois, au dernier accusé*) ne doit pas perdre son
témoin au passage.
