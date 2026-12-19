## Un correctif ferme ce que l'objet NOMME et laisse ouvert ce qu'il PORTE

**Date** : 2026-12-04 · **Lot** : #20721 (second volet) · **Trouvé par l'audit adversarial du lot, contre moi**

### Ce qui s'est passé

Le porteur avait tranché : « on ne réagit que sur ce qu'on peut voir ». J'ai fermé
la porte « réagir à un commentaire » en lui faisant lire **les deux auteurs que le
fil nomme** — celui du commentaire et celui du post. Témoins écrits, rouge prouvé
par mutation, portes REST et socket couvertes, exemption du retrait gelée.

L'audit a posé une seule question de plus : *et si le post est une
republication ?*

```
Alice publie. Bob republie. Alice bloque Carol.
  canUserConsumeThread(fil du repost, Carol)                    → false
  canUserInteractWithThread ∧ la loi des auteurs du fil         → ADMETTENT
```

**L'asymétrie que je venais de fermer survivait un cran plus loin, dans le lot qui
la fermait.** Le fil d'une republication est le sien (#9584), son audience de
LECTURE exige aussi la racine, et l'auteur de la racine n'entrait dans aucune de
mes deux lectures.

### Pourquoi mon énumération ne pouvait pas l'attraper

J'avais énuméré les APPELANTS du verdict (ce qui était juste, et m'a donné le bon
emplacement). Je n'avais pas énuméré les **auteurs du contenu**. Or `authorId`
répond à « qui a écrit cet objet ? », jamais à « de qui est le contenu que cet
objet transporte ? » — et un repost, une citation, une copie d'éphémère répondent
autrement.

> La question à poser à une garde de contenu n'est pas « quels auteurs cet objet
> cite-t-il ? » mais **« de qui est le contenu qu'on touche ? »**. Les deux
> coïncident sur une publication ordinaire, ce qui rend l'écart invisible à tout
> témoin écrit sur le cas nominal.

C'est la leçon 275 (« une protection se mesure sur tout ce que la charge
TRANSPORTE ») portée d'une charge de notification à un prédicat d'accès. Le dépôt
avait déjà la loi — `isBlockedWithContentAuthors`, que les portes de
republication, de citation et de partage appellent — et j'ai écrit une règle à
côté d'elle sans la voir.

### La règle que je m'applique

**Avant d'écrire un prédicat qui nomme des auteurs, chercher si le dépôt a déjà
une loi des auteurs PORTÉS, et l'appeler.** `grep` sur `snapshotAuthorId` suffit :
ce champ n'existe que pour cette question, et tout site qui l'ignore ignore la
moitié de la règle.

Et si le coût de cette loi effraie — elle relit la publication —, **le garder
derrière un prédicat de PORTAGE plutôt que de ne pas l'appeler** : trois champs
déjà en main (`repostOfId`, `originalRepostOfId`, `snapshotAuthorId`) disent si
l'objet porte le contenu d'un autre. La publication ordinaire garde son coût
exact, et les témoins de coût du cas nominal tombent si ce prédicat est désarmé —
ce qui est la seule manière de prouver qu'un chemin chaud est resté gratuit.

### Ce que cela dit du rôle de l'audit

Mes trois documents poussés affirmaient le lot complet. Le même audit avait déjà
pris ce lot une fois en flagrant délit (#20720 : des portes comptées fermées qui
ne l'étaient pas). **Deux fois sur deux, ce qu'il a trouvé était un cran au-delà
de là où mon correctif s'arrêtait** — pas une erreur dans ce que j'avais écrit,
mais la question suivante, que j'avais cessé de poser parce que mes témoins
étaient verts.
