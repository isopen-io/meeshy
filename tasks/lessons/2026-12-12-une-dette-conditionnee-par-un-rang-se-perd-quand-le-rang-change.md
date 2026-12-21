## Une dette conditionnée par un RANG se perd quand le rang change, et le prédicat ne le dit pas (2026-12-12, #23458, #23460)

*Trouvé par un audit adversarial lancé sur le diff pendant que les gates tournaient, après
que ma propre relecture avait déjà trouvé une autre régression dans le même lot.*

### Ce qui s'est passé

Le lot fait contracter une dette — un `call:end` dû — à une jointure d'appel dont le refus
n'a rien prouvé. La condition s'écrivait :

```ts
if (isCurrent && flight.effetDuRefus === 'ferme-l-appel' && peutAvoirLaisseUneLigne(ack))
```

`isCurrent` vient de `current?.ticket === ticket`, et `current` est écrasé par `begin()`
**sans que le vol supplanté soit réglé** : il reste dans `pending`, non abandonné, sans
dette. Un vol supplanté ne payait donc RIEN, là où le même refus sur un vol unique payait.

Atteignable sans cas limite : le rappel qui rejoint l'appel à la reconnexion part à CHAQUE
réauthentification — rafraîchissement de jeton, blip réseau — et sa garde laisse passer la
phase `connecting`, c'est-à-dire exactement l'état d'une jointure qui attend son accusé.
Même famille pour `forget()`, dont trois appelants n'ont aucune garde de phase, et dont le
doc-comment AFFIRMAIT « toute FIN passe par `abandon`, qui garde la dette ».

### La règle

**Une propriété écrite sur l'état COURANT d'un registre ne vaut que pour l'entrelacement
le plus simple.** La question à poser à toute dette conditionnée par un rang n'est pas
« le prédicat est-il juste ? » mais **« qui fait perdre ce rang sans régler ce qui le
portait ? »** — et la réponse ne se lit pas dans le prédicat : elle se lit dans les
ÉCRITURES du registre, `begin`, `forget`, et tout ce qui réassigne la variable.

Le correctif retire le rang de la condition. **Et la suite complète a aussitôt nommé le
contre-cas** : le drapeau « cet appel a été rejoint » ne doit PAS être hérité par une
dette FRAÎCHE — le vol courant est la tentative la plus récente, donc un rejoint d'avant
est périmé, et le garder faisait cesser de payer une jointure perdue ultérieure. Le rang
garde donc un rôle, et un seul : le drapeau se propage à une dette ANCIENNE (un successeur
peut avoir rejoint l'appel) et s'efface sur une dette FRAÎCHE.

> **Le rang n'est pas la bonne condition de la dette, mais il est la bonne condition de sa
> FRAÎCHEUR.** Un correctif qui retire un prédicat doit demander ce que ce prédicat
> portait d'autre.

### La seconde moitié : un relevé de littéraux ne voit pas ce qu'une fonction APPELÉE lève

Le même lot a posé un cliquet de source qui confronte les refus que la passerelle ÉCRIT,
de part et d'autre de l'écriture de la participation, à la loi qui les classe. Sa limite
était écrite — « il se tait sur une valeur calculée » — et elle ne nommait pas la
catégorie par laquelle le défaut est passé : **un `throw` d'une fonction appelée une ligne
plus bas.** La relecture post-écriture (`getCallSession`) lève `CALL_NOT_FOUND`, un code du
jeu de PREUVE, quand son `findUnique` rend `null` — ce que produit une lecture servie par
un secondaire en retard. Servi de là, ce code fait renoncer les clients à un départ qu'ils
doivent.

**La bonne réponse n'était pas d'affaiblir la loi mais de corriger le SITE** : la relecture
post-écriture convertit désormais toute levée en un message qui n'est le préfixe d'aucun
code connu. La loi reste vraie ; c'est la passerelle qui cesse de la contredire.

### Et les deux correctifs du cliquet ont rendu deux défauts, tous deux à moi

- Le lookahead `(?!['"` + "`" + `])` laissait `\s*` **RÉTROGRADER** jusqu'à regarder une espace —
  qui n'est pas une quote — donc tout `throw new Error(` suivi d'un saut de ligne devenait
  « illisible ». Faux positif sur le plafond de participants, dont le gabarit est à la
  ligne suivante. *Un lookahead négatif placé après un quantificateur greedy doit refuser
  AUSSI ce que le quantificateur consomme.*
- La règle des appels interdits refusait **le wrapper qui porte le correctif**, parce que
  je l'avais posé entre les deux bornes de la tranche qu'elle balaie. C'est la forme du
  cycle 256 — *un cliquet qui refuse le code de son propre lot montre son trou* — sauf
  qu'ici il ne montrait pas un trou : il disait vrai, et la bonne réponse était de
  **déplacer le wrapper**, pas de l'exempter. Le discriminant est celui du cycle 256 posé
  à l'envers : *ce que je viens d'écrire est-il illégitime, ou seulement mal placé ?*

### Ce que ça dit du pilotage

**Un lot qui ferme un défaut de registre temps réel mérite un audit adversarial même quand
sa propre relecture a déjà trouvé une régression.** La mienne avait trouvé la plus
visible — un `call:end` envoyé sur un appel vivant. Les deux que l'audit a trouvées sont
du même genre et plus discrètes : elles ne se voient pas dans le prédicat, elles se voient
dans ce que les écritures du registre font au rang, et dans ce qu'une fonction appelée
lève. Trouver une régression soi-même **ne diminue pas** la probabilité qu'il en reste.


### Corollaire du cycle 262 (#23537) : un inventaire se garde dans les DEUX sens

La seconde moitié de cette leçon dit qu'un relevé de littéraux ne voit pas ce qu'une
fonction appelée lève, et que le lot avait fermé le cas CONNU par une liste d'appels
INTERDITS. Cette liste était une énumération, donc elle portait la seconde affirmation que
personne ne vérifie. Le cliquet exige désormais que **tout** appel de code du dépôt fait
après l'écriture soit DÉCLARÉ, avec son verdict et sa raison.

Et c'est la règle posée par PRUDENCE qui a payé : « aucune déclaration ne survit à l'appel
qu'elle décrit » a rougi sur `socket.join`, **DÉCLARÉ et INVISIBLE** au relevé, qui ne
connaissait que `this.x(` et les identifiants importés — alors que cet appel traverse
l'adaptateur Socket.IO et peut lever.

> **« Tout appel est déclaré » attrape l'élargissement ; « aucune déclaration ne survit à
> son appel » attrape le rétrécissement — et seule la seconde révèle que le relevé ne voit
> pas une des formes qu'il prétend juger.** Une déclaration périmée est pire qu'une absente :
> elle rend le cliquet vert pour un appel que le code ne fait plus. Tout inventaire qui
> n'est pas gardé dans les deux sens finit par décrire un autre programme que celui qu'on
> exécute.
