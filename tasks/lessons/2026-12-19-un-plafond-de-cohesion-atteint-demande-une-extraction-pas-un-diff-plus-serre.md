## Un plafond de cohésion ATTEINT demande une extraction, pas un diff plus serré

**Date** : 2026-12-19 · **Lot** : #24817 (cycle 311)

### Ce qui s'est passé

Le lot ajoutait quatre lignes à `OutboxDispatcher+Conversation.swift`.
`check_cohesion_budget.sh` a rougi :

```
NOUVEAU type : Meeshy::OutboxDispatcher = 1513
```

Le plafond est de 1 500 lignes par type en UNITÉ (déclaration + extensions du
module). J'ai répondu deux fois en resserrant le diff — doc-comment raccourcie
de dix lignes à deux, puis `let body` inliné dans l'appel — et le cliquet a
rendu **1 504**, puis **1 501**. Trois rouges pour la même raison.

La mesure qui tranchait était à une commande :
`git diff --numstat origin/dev` sur le fichier rendait `6 / 5`, soit **net +1
pour un plafond atteint à 1 500 pile**. L'unité n'était pas « presque pleine » :
elle était PLEINE, et le dépôt le dit déjà — *« ajouter à un fichier déjà hors
budget est interdit : on extrait d'abord, on ajoute ensuite »*.

### Pourquoi on y revient deux fois

Parce que le rouge NOMME une taille, et qu'une taille ressemble à une
contrainte de rédaction. « 1 513 pour 1 500 » se lit comme *« tu as écrit
treize lignes de trop »*, alors qu'il dit *« ce type ne peut plus rien
recevoir »*. Les deux premières réponses traitaient le symptôme — la taille du
diff — et pas la cause : l'unité est à son plafond, donc **toute** addition
régresse, fût-elle d'un caractère.

Le signe qu'on est en train de le payer est précis : **on se surprend à
raccourcir un commentaire pour faire passer un gate.** À cet instant, la
question n'est pas « que puis-je écrire plus court ? » mais **« qu'est-ce que
ce type porte qui n'est pas à lui ? »**.

### Ce qui est sorti

`ToggleLikeCommentRequest` — adresse, verbe, corps et en-têtes d'une réaction
rejouée, dérivés de la ligne d'outbox, posé à côté du corps qu'il porte
(`OutboxWireBodies.swift`). Le dispatcher ne garde que l'envoi et son journal,
et le lot passe de « +1 refusé » à « −1 accepté » **en ajoutant une capacité**.

Ce n'est pas un contournement : c'est la chose cohésive à extraire — la
traduction d'une intention persistée en requête HTTP — et elle a rendu la
requête TESTABLE sans serveur, ce qu'elle n'était pas tant qu'elle vivait
inline dans une fonction de dispatch.

### La règle

Devant un budget de cohésion ou de taille qui rougit sur un ajout :

1. **mesurer le net** (`git diff --numstat` contre la base), jamais la valeur
   absolue seule — elle ne dit pas si la marge était de cent lignes ou de zéro ;
2. **si la marge était nulle, ne pas négocier le diff** : le gate demande une
   sortie, et il la demandera encore au lot suivant ;
3. **extraire par RESPONSABILITÉ**, pas par tranche — un `Type+X.swift` de plus
   ne réduit pas l'unité, seul un autre TYPE la réduit ;
4. ce qui sort doit être la chose qu'un relecteur aurait nommée de toute façon.
   Si on ne sait pas la nommer, on n'a pas trouvé l'extraction, on a trouvé un
   découpage.

> **Un gate qui refuse +1 ligne ne demande pas d'écrire plus serré : il demande
> de sortir quelque chose.** Et c'est exactement la raison pour laquelle le
> plafond existe — sans lui, les quatre lignes seraient entrées, et la
> cinquantième aussi.

### Post-scriptum — ce que les quatre gardes locales ne lisaient pas

Les quatre gardes de texte jouées avant la PR (inscription, règles de maison,
cohésion, couleurs) sont passées, et **aucune ne lit un fichier de la cible
`MeeshyUI`** : leur vert ne disait rien de la compilation. Le témoin de parité
du lot a cassé le build du bundle de tests du SDK sur un seul `error:` — `standard`
est isolé au fil principal, `heart` est le seul `nonisolated` de ce type.

C'est le même genre d'erreur que celle du corps de cette leçon, vue d'un cran
plus loin : **une liste de gates dit si le lot casse ce que le dépôt GARDE, pas
s'il casse ce qu'on vient d'ÉCRIRE.** Depuis un conteneur Linux, où ni `swift`
ni `xcodegen` n'existent, le seul remède est de dispatcher et d'ATTENDRE — et
le verdict ne s'obtient que sur une branche que personne ne pousse : sur `dev`,
mesuré sur quatre heures, chaque run `iOS SDK` est évincé par la cadence de
fusion avant d'aboutir.
