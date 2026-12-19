# Cycle 284 — le registre des partages en direct se lit sur la grappe, et ses dates sont des épochs (#23600)

## D'où vient ce lot

Du suivi qui le nommait, et il posait une condition. Le cycle 283 (#23599) a
partagé le registre du REGARD et a écrit, en fermant : « **#23600** — la carte
des partages en direct, même forme, `unproven` à instruire à part : un partage
de position non rejoué n'a pas de pouls qui le rattrape dans les deux
secondes. »

La condition était juste à poser, et **les deux moitiés de la phrase se mesurent
fausses** — pas dans le sens qui aggrave, dans celui qui simplifie. Voir § 2.

C'est le troisième et dernier de la famille ouverte par #23598 (la frappe) sur
le constat C8 de l'audit de #21081.

## Le défaut

`LocationHandler.sessions` est une `Map` d'INSTANCE, et `replayLiveLocationsTo`
ne parcourait qu'elle. Ce rattrapage est **le seul qui existe** —
`location:live-started` n'a pas de variante « instantané », et l'en-tête du
handler l'écrit depuis #16745. À deux nœuds, un pair qui ouvre le fil ne voit
donc aucun partage hébergé ailleurs, jusqu'au `live-update` suivant de son
porteur.

Omission, pas fuite. Latent : N = 1 en production (le compte de #21946).

## Ce que le lot fait

Le registre vit aussi dans `socket.data`, projeté sur les huit champs que le
rattrapage SERT, **dates en épochs**. Une lecture bornée de la room de la
conversation en fait l'UNION avec le savoir local ; la carte reste la source, et
un `unproven` rend exactement la liste d'avant le lot.

Détail et alternatives rejetées :
`services/gateway/decisions/2026-12-13-le-registre-des-partages-en-direct-vit-dans-socket-data-et-ses-dates-sont-des-epochs-23600.md`.

## Les quatre choses que ce lot a apprises

### 1. Un TTL DISPONIBLE n'est pas un TTL correct

Les deux aînés écartent un jeu de clés Redis en invoquant, entre autres, qu'un
TTL « devrait s'aligner sur une péremption côté client ». Ici cette objection
TOMBE : un partage porte un terme, `expiresAt`, jusqu'à huit heures. La clé
aurait pour une fois une durée de vie évidente à poser.

**Et c'est exactement le piège.** La PREMIÈRE fin de vie que ce handler existe
pour couvrir est la mort du socket du partageur, dont son en-tête chiffre le
coût : « une épingle qui se présente comme vivante, figée sur la dernière
position connue, jusqu'à 8 heures ». Une clé qui survit à son nœud rejoue
précisément cette épingle, à chaque arrivant, pendant tout ce temps.

> **La forme qui a l'air la plus naturelle est celle qui réintroduit le défaut
> d'origine, par le chemin du rattrapage.** La question à poser à un substrat
> n'est pas « ai-je une échéance à poser ? » mais **« que VEUT DIRE une entrée
> qui survit au processus qui la connaissait ? »** — et sur cette feature, elle
> veut dire le défaut que la feature entière existe pour supprimer.

Le corollaire de méthode est plus général : quand on hérite d'une liste de
raisons et qu'une d'elles ne s'applique plus, la tentation est de conclure que
la décision s'inverse. Ici la raison qui tombe était la plus faible des trois,
et la plus forte n'avait pas encore été écrite.

### 2. Un arbitrage ne s'emprunte pas — et une inquiétude héritée se MESURE aussi

Le suivi de #23599 demandait d'instruire `unproven` à part, et son argument
était qu'« un partage non rejoué n'a pas de pouls qui le rattrape ». Deux faits,
tous deux dans le dépôt, le défont :

- **ce rattrapage n'émet RIEN de négatif.** Il allume des épingles, n'en retire
  aucune, et chaque candidate passe ensuite le filtre de blocage
  individuellement. Un doute ne peut donc produire ni épingle fantôme ni
  rétractation à tort : **il n'y a qu'une branche, pas deux à arbitrer** —
  servir moins, c'est-à-dire la liste d'avant le lot ;
- **le recours existe, et il est écrit sur place** : le fail-closed de blocage
  de cette même fonction dit depuis #16745 qu'« un rejeu perdu se rattrape au
  `live-update` suivant », lequel part à la room ENTIÈRE.

| ce qu'un doute peut produire | #23598 frappe | #23599 regard | ici |
|---|---|---|---|
| taire | pastille fantôme, périmée en 15 s | point allumé pour toujours | — |
| rétracter | pastille perdue | point perdu, rendu en 2 s | — |
| servir moins | — | — | l'OMISSION d'avant le lot |

> **Une consigne de suivi est une affirmation comme les autres.** Celle-ci était
> juste sur la MÉTHODE — n'hérite pas l'arbitrage — et fausse sur le FAIT qu'elle
> avançait pour l'exiger. Les deux se vérifient séparément, et le lot qui obéit
> à la première sans mesurer la seconde écrit une justification fausse, ce que
> le dépôt mesure comme plus cher que l'absence de justification.

### 3. La DÉGRADATION d'une `Date` coûte plus que la DESTRUCTION d'un `Set`

#23599 a nommé le piège du `Set` dans `socket.data` : il traverse
`JSON.stringify` et arrive `{}` — présent, tronqué, MUET. Celui de la `Date` est
de la même famille, et il est plus cher :

| forme écrite | ce qui arrive | ce que ça fait |
|---|---|---|
| `Set` | `{}` | l'ensemble est vide : on sert moins |
| `Date` | une CHAÎNE ISO | `now < entrée` compare une `Date` à une chaîne |

Et cette comparaison **ne lève pas, ne prévient pas, et n'est pas permissive** :
l'opérateur relationnel convertit la `Date` en nombre et la chaîne ISO en `NaN`,
donc `now < expiresAt` est `false` pour **toute** entrée distante. Le filtre de
vivacité les élimine toutes, en silence, et le lot paraît livré — avec ses
témoins de forme verts, puisque la valeur a bien la forme attendue.

> **Un `Set` dégradé se voit à l'inspection ; une chaîne ISO a l'air d'une
> date.** C'est la forme qu'un contrôle de forme laisse passer. Devant une
> donnée qui doit traverser `JSON.stringify`, la question n'est donc pas « quels
> types se PERDENT ? » mais **« quels types ARRIVENT en se faisant passer pour
> eux-mêmes ? »** — et ceux-là ne se trouvent pas en cherchant une valeur vide.

Conséquence de harnais, et c'est la seconde moitié : **un double de grappe qui
ne SÉRIALISE pas est un double de mono-nœud avec deux cartes.** Le fixture de
#23599 rend les mêmes objets à tous les nœuds — sans conséquence là-bas, un
tableau de chaînes ne craignant rien — et l'emprunter ici aurait attesté le
choix des épochs sans jamais prouver qu'il était nécessaire. Celui de ce lot
reproduit la réponse `FETCH_SOCKETS` telle que l'adaptateur l'écrit, pour les
sockets des AUTRES nœuds seulement : la propriété qui compte est que **le nœud
qui écrit ne voit jamais le piège, seul son voisin le voit.**

### 4. Une phrase héritée peut être vraie chez son auteur et fausse chez son héritier

Les deux aînés écrivent, pour instruire ce que leur transport expose : « rien de
neuf ne FUIT par ce transport : la réponse porte déjà `rooms` ». La phrase est
exacte chez eux — leurs sacs ne portent que des identifiants de conversation.

**Elle est fausse ici**, et la recopier aurait été le défaut que le dépôt appelle
une énumération héritée : le sac de ce lot porte **une coordonnée**. Ce qui est
vrai à sa place a dû être écrit, pas copié — le sac ne quitte jamais la
passerelle, la position est de toute façon diffusée en clair à la room à chaque
point, et **ce que le lot élargit est l'endroit où une coordonnée peut être LUE
PAR ACCIDENT** : tout appelant de `fetchSockets()` reçoit les sacs ENTIERS des
sockets de la room, pas la seule clé qu'il demande.

## Deux choses corrigées en passant

- **Les neuf doubles d'`io` de la famille de la position ne portaient que `to`.**
  Le handler résolvant désormais ses sockets par `io.sockets.sockets` — toujours
  présent sur un vrai `Server` — les neuf jetaient. **Le remède n'était pas une
  lecture défensive côté production** : un `io.sockets?.sockets?.get(id)` aurait
  fait disparaître le miroir sous un double incomplet sans que rien ne rougisse,
  c'est-à-dire un VERT sur une garde inerte. Site unique :
  `location-local-sockets.ts`, et sa limite est écrite (il ne filtre pas la
  room ; c'est la suite sur deux vraies instances qui le prouve).
- **La projection sur le fil a été une JUMELLE le temps d'une extraction.**
  Sortir le rattrapage du handler (budget de taille) a dupliqué
  `toWireSession` — vingt lignes identiques dans deux fichiers, dont la dérive
  n'aurait fait rougir personne et aurait été découverte par le lecteur DISTANT.
  Elle est single-sitée dans le registre, qui est le propriétaire naturel de la
  forme du fil.

## Gates

- `npx tsc --noEmit` : 0.
- Famille de la position + les quatre gates de taille : **19 suites / 214
  témoins** verts.
- **27 témoins neufs** : 11 sur le module, 12 inter-nœuds sur le handler, 4 sur
  deux instances Socket.IO INDÉPENDANTES et un `redis-server` RÉEL.
- **ROUGE PROUVÉ, trois fois, et chaque mutation rend un ensemble DIFFÉRENT.**
  Registre remis par processus ⇒ les 3 témoins de valeur inter-nœuds tombent, et
  les 9 qui attestent le comportement d'AVANT restent verts — c'est leur rôle.
  Dates écrites telles quelles ⇒ 4 tombent, dont le miroir. Filtre de vivacité
  retiré ⇒ le témoin de la CLÔTURE tombe SEUL, ce qui prouve que les quatre
  témoins d'ABSENCE ne sont pas des décorations (sous la première mutation ils
  restent verts, l'absence étant aussi ce que produit le code d'avant).
- `LocationHandler.ts` : **996 lignes contre 999 avant le lot** — « on extrait
  d'abord, on ajoute ensuite » (#4426, règle 3).

## Ce qui reste, nommé

- **#23711 — l'ÉCRITURE reste par nœud, et ce lot ÉLARGIT le rayon d'un défaut
  qui existait déjà.** Un `location:live-stop` reçu par un nœud qui n'héberge
  pas le partage diffuse bien la rétractation mais ne retire pas l'entrée de
  l'hôte : avant ce lot elle n'était rejouée qu'aux arrivants de l'hôte, elle
  l'est désormais à ceux de tous les nœuds. Même famille et même borne (le
  terme) que #16800.

  > **Un lot qui PARTAGE une lecture partage aussi les conséquences de toute
  > écriture restée locale.** La question à poser en fin de lot n'est pas
  > seulement « qu'ai-je corrigé ? » mais **« ce que je viens de rendre visible
  > partout, qui le met à jour, et depuis où ? »** — et quand la réponse est
  > « un seul nœud », le rayon d'un défaut d'écriture vient de s'élargir avec la
  > lecture. Écrit plutôt que découvert.
- **#23692** reste ouverte par décision mesurée (l'énumération des conversations
  candidates à l'instantané de reconnexion).
