## Un critère de fin qui dit « comme X » affirme que X le fait

**Date** : 2026-12-19 · **Lot** : #24722 (cycle 310) · **Suivi ouvert** : #24817

### Ce qui s'est passé

Le troisième critère de fin de #24722 disait :

> « Hors ligne complet : le geste entre dans la file d'attente (OfflineQueue)
> **comme le cœur**. »

La phrase se lit comme une consigne d'uniformisation : il existerait un chemin de
référence, éprouvé, et il suffirait d'y raccorder les trois autres réactions.
C'est ce qu'elle laisse croire, et c'est faux. **Le cœur n'entre pas dans la file
non plus.** Mesuré :

```bash
grep -rn "enqueue(\s*\.toggleLikeComment\|\.toggleLikeComment," --include=*.swift .
# → la déclaration de l'enum, et deux témoins. Aucun site de production.
```

`OutboxKind.toggleLikeComment` existe, `ToggleLikeCommentPayload` existe,
`dispatchToggleLikeComment` existe. Les trois appelants du geste passent tous par
`CommentHeartTransport` — socket, puis repli REST, **sans file**.

Un lot qui aurait cru la phrase aurait cherché, pendant un moment, le branchement
du cœur à copier.

### La forme générale

C'est la **leçon 261** — *une énumération porte deux affirmations : « ces sites
appliquent la règle » (vérifiable) et « ce sont les sites où elle s'applique »
(presque jamais vérifiée)* — portée non à une liste mais à une **COMPARAISON**.

Une comparaison est une énumération à **un** élément. Et comme elle n'a pas la
forme d'une liste, personne ne la relit comme telle : « comme X », « à l'identique
de X », « miroir de X », « même régime que X » passent pour des raccourcis de
rédaction, alors que chacune affirme quelque chose de X.

> **Le danger est proportionnel à la crédibilité de X.** Ici X était « le cœur »,
> c'est-à-dire le cas nominal, le plus ancien, le plus exercé. Plus le terme de
> comparaison a l'air solide, moins on va le vérifier — et c'est exactement ce qui
> en fait un bon porteur d'erreur.

### Ce qui l'attrape

Avant d'écrire ou de suivre un critère en « comme X », poser la commande :

```bash
# X fait-il réellement ce qu'on lui prête ? La question est PRODUCTION, pas déclaration.
grep -rn "<le verbe qu'on prête à X>" --include=<ext> . | grep -v -i "test\|__tests__"
```

La distinction qui compte est **déclaré / monté** : dans ce dépôt, trois choses
peuvent exister sans qu'un seul appelant de production les touche — une sorte
d'outbox, un overlay d'effet (`apps/ios/CLAUDE.md`, règle 8 : « un effet déclaré
doit être MONTÉ »), un schéma de réponse (`services/gateway/CLAUDE.md` : « une
forme écrite dans du CODE MORT n'est pas maintenue, et se propage »). La règle est
la même ; seul le substrat change.

### Et le corollaire qui a doublé la valeur du relevé

Un chemin mort n'est pas neutre : il est **armé**. `dispatchToggleLikeComment`
envoie `body: nil` et son payload ne porte ni emoji ni `postId`. Le jour où
quelqu'un l'enfile — en croyant brancher un mécanisme éprouvé — un 🤣 rejoué hors
ligne s'écrirait **en cœur**, sans un rouge : la passerelle applique le défaut
`'❤️'` de `LikeSchema`, et au retrait `UnlikeSchema`, délibérément sans défaut,
retire la réaction la **plus récente**.

> **Un mécanisme déclaré et jamais monté a la forme d'un acquis, et le contenu
> d'un brouillon.** Quand on en trouve un, la question n'est pas seulement « qui
> devrait l'appeler ? » mais **« que ferait-il si on l'appelait aujourd'hui ? »**
> — la seconde est celle qui décide s'il faut ouvrir une issue ou juste câbler.
