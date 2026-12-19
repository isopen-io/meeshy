## Cycle 310 — la réaction d'un commentaire n'aboutissait que si c'était un cœur (#24722)

**Date** : 2026-12-19 · **Branche** : `claude/exciting-planck-ukvyov` ·
**Issues** : #24722 (soldée), #24755 et #24759 (fermées sur preuve), suivis ouverts ci-dessous ·
**Lot précédent de la routine** : #24609 (cycle 309)

### Le relevé d'entrée

`dev-verte.mjs` rend **VERT** (verdict `success` du 2026-12-19 08:04 UTC, sha
`f9896677`, run 50463166464). Les deux bloqueurs que le cycle 309 avait laissés
derrière lui sont **soldés**, et par un seul commit — `c6248b0e6` (#24463) :

| issue | ce qu'elle tenait | preuve de sa fermeture |
|---|---|---|
| #24759 | trois tranches de gardes navigateur sur quatre | les 4 tranches vertes, et les 5 gardes d'appel nommés par l'issue **ont tourné** (logs des 4 jobs) |
| #24755 | `call_engine` 16,19 > 16 · `call_overlay` 21,03 > 21 | `Qualité TS (bun)` vert ; 15,34 et 21,00 pour des plafonds INCHANGÉS |

La cause de #24759 était exactement celle que l'issue avait prédite sans la
connaître (« le discriminant est dans le harnais, pas dans le produit ») :
`call:signal` est passé à `emitWithAck` (#24461) et le pair factice des gardes
n'acquittait pas — l'appel sonnait sans fin.

### Le lot

Depuis #24713, iOS réagit à un commentaire par quatre emojis. Le geste part par
socket ; le repli REST, lui, **ne servait que le cœur** :

```swift
guard emoji == StoryViewerView.heartEmoji else { return false }
```

Socket coupée, une réaction 🤣 👍 👎 rendait donc `deliver == false`, et
l'optimiste était annulé **sous le doigt** — pendant qu'un ❤️ aboutissait.

**Ce garde n'était pas une règle produit : c'était un CONSTAT.**
`likeComment` / `unlikeComment` du `PostServiceProviding` n'avaient aucun
paramètre pour nommer l'emoji, et la passerelle, elle, le sert depuis toujours
(`LikeSchema`, `UnlikeSchema`, `routes/posts/comments.ts`). Le garde protégeait
donc d'un défaut PIRE que le refus, et c'est ce qui en faisait un garde :

| sans emoji dans le corps | ce que la passerelle fait |
|---|---|
| `POST …/like` | applique le défaut `'❤️'` de `LikeSchema` ⇒ **un 🤣 s'écrit en cœur** |
| `DELETE …/like` | `UnlikeSchema` est **sans défaut** ⇒ retire la réaction la **PLUS RÉCENTE**, donc peut-être une autre que celle touchée |

Les deux requirements portent désormais l'emoji, le corps le transporte, et le
garde est parti.

### L'emoji est un PARAMÈTRE, et le défaut va dans l'autre sens

La commodité `likeComment(postId:commentId:)` à défaut ❤️ a été écrite puis
**retirée** dans ce lot. Deux raisons, et la seconde a tranché :

1. elle aurait exigé une constante du cœur dans **MeeshySDK core**, alors que la
   seule du dépôt vit dans **MeeshyUI** (`MeeshyQuickReactions.heart`) — que le
   core ne peut pas importer. La dupliquer aurait créé la jumelle divergente que
   `MeeshyQuickReactions` a précisément été écrite pour supprimer ;
2. au RETRAIT, un défaut n'est pas une commodité mais un **geste à l'aveugle**.
   La passerelle l'écrit noir sur blanc : « un défaut `'❤️'` rendrait ce repli
   INATTEIGNABLE ». Le même raisonnement vaut un étage plus haut.

### Ce que les témoins prouvent, et sur quel rang ils sont écrits

**Un témoin de cet emoji ne peut pas tomber s'il est écrit sur le cœur.** Sur
`❤️`, une requête SANS corps et une requête qui nomme l'emoji rendent le MÊME
verdict côté passerelle, puisque c'est le défaut de `LikeSchema` — c'est la
leçon 261 (« un témoin de rang s'écrit sur un rang où les deux règles ne
s'accordent pas ») appliquée à un défaut de schéma plutôt qu'à un rang de
Prisme. Les deux témoins neufs portent donc 🤣 et 👎.

| mesure | résultat |
|---|---|
| `check_test_registration.sh` | **vert** — 2 365 fichiers, tous inscrits |
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** (les baisses signalées sont héritées de `dev` : `FocalRow`, `CollapsibleHeader`, `MessageListViewController` — ce lot n'en touche aucun, donc il n'écrit pas la référence) |
| `check-accent-color-hardcoding.mjs` | **vert** — 168 / 407, conforme |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` dans un conteneur Linux |

### La garde vit dans un fichier DÉJÀ inscrit, et c'est une contrainte mesurée

Un fichier de test NEUF doit être inscrit au `project.pbxproj` **committé**
(`check_test_registration.sh`, #6839), ce que seul `xcodegen generate` produit —
**absent de ce conteneur**. Un fichier neuf poussé d'ici serait donc soit un
pbxproj édité à la main (interdit par `apps/ios/CLAUDE.md`), soit **une suite
jamais jouée qui ne rougit nulle part** — exactement le défaut que #6839 a
mesuré. La garde a donc pour hôte la garde de source voisine de la même famille,
et la raison est écrite sur place.

### Ce que le lot a MESURÉ et n'a pas livré

Le troisième critère de fin de #24722 — « hors ligne complet : le geste entre
dans la file d'attente (OfflineQueue) **comme le cœur** » — repose sur une
prémisse **fausse**, et c'est la mesure la plus utile du cycle : **le cœur n'y
entre pas non plus.**

`OutboxKind.toggleLikeComment` existe, son payload existe, son dispatcher existe
— et **aucun site de production ne l'enfile** (mesuré : les seules références
hors SDK sont le dispatcher lui-même et deux témoins). Les trois appelants du
chemin (`PostDetailViewModel+CommentLike`, `FeedCommentsSheet`,
`StoryCommentSession`) passent tous par `CommentHeartTransport`, qui est
socket + repli REST, sans file.

Pire, le dispatcher mort est **armé contre son futur appelant** : il envoie
`body: nil` et `ToggleLikeCommentPayload` ne porte **ni emoji ni postId**. Le
jour où quelqu'un l'enfile, un 🤣 rejoué hors ligne s'écrirait en **cœur**, en
silence — le même défaut que ce lot vient de fermer sur le chemin REST, une
couche plus bas. ⇒ **#24817**

> **Un critère de fin qui dit « comme X » affirme deux choses, et la seconde ne
> se vérifie presque jamais : que X le fait.** C'est la leçon 261 portée non à
> une énumération de sites mais à une COMPARAISON — et une comparaison est une
> énumération à un élément, dont personne ne relit l'élément.

### Dimensions

**9** (compatibilité — réseau coupé : trois réactions sur quatre cessaient
d'aboutir), **13** (complétude — les quatre réactions ont le même sort sur les
deux transports), **1** (sécurité, au sens « ce qui part à côté » — un retrait
sans emoji retirait une réaction que personne n'avait nommée).

**Non mûre** : la dimension **4** (fluidité) hors ligne complet — l'optimiste est
encore annulé sous le doigt quand les deux transports échouent, faute de file.
C'est #24817.
