## « Ce type déclare-t-il plus qu'il n'emploie ? » est la mauvaise question — la bonne est « qu'est-ce qu'il INTERDIT, et à qui ? », et j'ai livré l'inverse pendant qu'une autre session mesurait le contraire

**Date** : 2026-12-06 · **Lot CÉDÉ** : #22274 (cycle 241), au profit de #22161 / PR #22255 ·
**Instruit par** : #21946, #22029, #6160, #10203, #18654

### Ce qui s'est passé

Le cycle 240 avait désigné #22161 — convertir onze doubles injectés du limiteur
socket et étendre le cliquet de #22029. J'ai pris le lot, et la première mesure a
fait tomber la prémisse de l'issue : les dépendances que ces littéraux alimentent
déclarent `Pick<SocketRateLimiter, 'checkLimit'>`, donc `{ checkLimit }` est
**complet contre son contrat**. Juste, et c'était la bonne moitié du travail.

J'en ai tiré la règle inverse — « un port déclare ce qu'il UTILISE » — et j'ai
narrowé les trois sites qui déclaraient la classe entière, avec un cliquet à
inventaire vide, un gel de type et une décision écrite. **Faux, et dans le sens
qui ouvre une porte.**

`SocketRateLimiter` porte quatre membres PRIVÉS (`limits`, `cleanupInterval`,
`localKey`, `cleanup`). Son type est donc **NOMINAL** : aucun objet littéral ne
le satisfait, même complet sur les sept méthodes publiques. Déclarer la classe
EXIGE la vraie instance. Un `Pick<…, 'spend'>` est au contraire **structurel**,
et un limiteur MUET l'habite sans aucun cast :

```ts
const muet: Pick<SocketRateLimiter, 'spend'> = {
  spend: async () => ({ allowed: true, window: 0, resetInMs: 0, clusterCounted: false }),
};            // tsc VERT — un seau de débit qui autorise TOUT
```

> **Un port étroit n'est pas toujours plus fort qu'une surface large.** Quand le
> type large est NOMINAL, le déclarer INTERDIT tout double écrit à la main ; le
> narrower échange cette interdiction contre une liste de méthodes. Le narrowing
> est un resserrement de CONTRAT et un relâchement de GARDE — et sur un seau de
> débit, seul le second compte.

### Le fait le plus instructif n'est pas mon erreur : c'est qu'une autre session l'a faite, l'a MESURÉE, et l'a revertie

PR #22255 (`claude/limiteur-port-etroit-22161`) a parcouru exactement mon arc,
dans l'ordre, et a fini à l'opposé :

| commit | ce qu'il fait |
|---|---|
| `e73c5feb5` | narrowe les ports — ma conclusion |
| `8d6b49826` | documente « un double se juge contre le port que son appelant déclare » |
| `c30b67b69` | **« le narrowing du limiteur est REVERTI — la classe est NOMINALE, donc la forme FORTE »** |

Fusionné dans `dev` à 14 h 53, pendant que je mesurais. Avec son propre cliquet
— `socket-limiter-dependency-port-ratchet.test.ts` — qui **gèle les trois sites
nominaux et rougit si l'un est affaibli en port structurel**, soit l'exact
inverse du mien, plus deux règles que je n'avais pas : la publication des
élargissements `indécidable`, et le refus du CAST, qui est le seul moyen de
contourner la nominalité.

Et c'est le cast qui explique #21946, pas la largeur du port : le site qui est
tombé déclarait déjà la classe (nominale, donc interdisant tout littéral), et son
harnais posait `as unknown as CallClientReportDeps` six lignes plus bas. **Ma
thèse entière — « la largeur du port a rendu le défaut invisible » — portait sur
un mécanisme qui n'avait pas joué.**

### Les trois règles que je m'applique

1. **Devant un type de dépendance, demander ce qu'il INTERDIT, pas ce qu'il
   nomme.** « Déclare-t-il plus que son usage ? » est une question de propreté de
   contrat ; « qu'est-ce qu'il refuse, et à qui ? » est la question de garde. Sur
   une surface de sécurité la seconde domine, et les deux réponses peuvent être
   opposées.
2. **La nominalité d'une classe est une GARDE, et elle est invisible à qui compte
   les méthodes.** Un membre `private` change la NATURE du type, pas sa taille.
   Rien dans « ce port déclare sept méthodes pour en consommer une » ne laisse
   deviner qu'il en interdit huit.
3. **Avant de narrower un type sur une surface de garde, écrire le double que le
   type narrow ADMETTRAIT.** Deux lignes de `tsc` auraient suffi, et c'est
   exactement la mesure que l'autre session a faite.

### Et deux erreurs de MESURE dans le même lot, de la même famille

**La première.** Mon gel de type a d'abord AJOUTÉ deux erreurs au gate A (76 →
78), après que j'avais « vérifié l'instrument dans les deux sens » par un sondage
isolé. Le sondage assignait `{ a }` à `Pick<Full, 'a' | 'b'>` — un `Pick` qui
CHEVAUCHE le double, donc `a` est connue, seule `b` manque, et le diagnostic est
`TS2741` sur la DÉCLARATION. Le site écrivait `{ checkLimit }` à
`Pick<…, 'spend'>`, sans chevauchement : `checkLimit` y est une propriété
EXCÉDENTAIRE, `TS2353`, posée sur la ligne de la PROPRIÉTÉ, hors de portée d'une
directive posée sur la ligne suivante.

**La seconde.** J'ai publié une table annonçant « 4 méthodes manquantes et plus
⇒ `TS2740`, muselé par le gate A ». Mesuré après coup, le seuil est **6**, pas
4 : jusqu'à cinq manquantes TypeScript rend `TS2739`, qui n'est pas muselé. Mon
sondage avait testé 1, 2, 3 et 6 — j'avais **interpolé** le milieu et écrit le
résultat comme une mesure. Et l'écart changeait le verdict : au site nominal, un
littéral complet manque les **quatre** privés, donc `TS2739`, donc **VU** par le
gate A — la conception de `dev` est gardée par le compilateur, ce que ma table
donnait pour aveugle.

> **Une mesure a une portée, et une mesure JUSTE sur une forme voisine est le
> pire des cas** — elle donne la confiance sans la couverture, là où une mesure
> absente laisse la question ouverte. Un code d'erreur et sa POSITION dépendent
> de la forme exacte de l'assignation, pas de la famille où on la range ; une
> borne qu'on n'a pas exercée n'est pas mesurée, elle est devinée.

### Ce qui a sauvé le lot d'être poussé

Deux instruments, et aucun n'était une relecture.

- **Le compte écrit avec sa PORTÉE.** La suite complète rendait 7 suites rouges
  pour 18 témoins là où le `CLAUDE.md` en documente 6 pour 17 (binaires absents
  du conteneur) ; les six rejouées seules rendent exactement 17. **C'est l'écart
  d'UN qui a nommé le gel de type fautif.** Sans ce compte — et sans sa portée,
  « mesuré sur la suite ENTIÈRE », que le cycle 240 avait pris la peine de
  remesurer — le septième rouge se serait fondu dans « les rouges connus du
  conteneur ».
- **La fusion de `dev` AVANT la PR** (#18654). C'est elle, et rien d'autre, qui a
  mis les deux conclusions face à face. Avec un corollaire qui a failli coûter le
  revert de quelqu'un d'autre : **`socket-rate-limiter.ts` a fusionné SANS
  conflit et mon narrowing a gagné en silence** sur le `c30b67b69` qui le
  revertait, parce que leur revert touchait le doc-comment au-dessus et ma ligne
  le paramètre. Deux sessions en désaccord sur une DÉCISION produisent un conflit
  là où elles se chevauchent et un merge propre partout ailleurs — donc après une
  fusion qui touche un fichier disputé, **relire le fichier entier, pas le
  diff**, qui montre deux changements légitimes (cycle 231, même famille).
