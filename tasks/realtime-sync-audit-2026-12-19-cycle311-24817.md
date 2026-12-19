## Cycle 311 — la réaction d'un commentaire survivait au réseau, pas à sa coupure (#24817)

**Date** : 2026-12-19 · **Branche** : `claude/exciting-planck-nm5te3` ·
**Issues** : #24817 (soldée), #24895 (ouverte) ·
**Lot précédent de la routine** : #24722 (cycle 310), dont ce lot solde le suivi

### Le relevé d'entrée — `dev` ROUGE, et déjà réparée

`dev-verte.mjs` rend **ROUGE** : verdict `failure` du 2026-12-19 10:22 UTC,
sha `4ddff4d8`, run 50475829479, sur trois jobs — `Qualité TS (bun)`,
`Tests · voie de parité (web et passerelle)`, `Verdict CI`. Trois cliquets de
FORME, aucun de produit :

| cliquet | ce qu'il disait |
|---|---|
| `check-curve.mjs` (web) | `Row.paddingVertical` : Swift 2, dérivée 3 — la loi de la Lentille a dérivé de `packages/shared/utils/focus-curve.ts` |
| `shared-file-size-budget` | `types/index.ts (1001 lignes)` — hors budget, hors dette gelée, et le cumul remonte |
| `journal-one-file-per-entry-guard` | `tasks/lessons/2026-12-19-un-critere-qui-dit-comme-x-affirme-que-x-le-fait.md` — plus d'un titre `## ` hors bloc de code |

**Les trois sont soldés sur la tête de `dev`**, et le troisième était la leçon
que le cycle 310 avait lui-même écrite. Rejoués ici sur `93c3872b5` : le gate
de la courbe rend vert (13 lois conformes), `types/index.ts` est à 999 lignes.
Le correctif est `30d60dd35`, poussé par une autre session.

> **Un verdict porte sur un SHA, pas sur une branche** — et celui-ci était à
> 1 139 commits de la tête. Lire « `dev` est rouge » sans rejouer les trois
> cliquets sur l'arbre courant aurait envoyé ce cycle réparer ce qui tenait
> déjà. C'est exactement ce que la commande dit d'elle-même quand elle annonce
> de combien la branche a avancé depuis son verdict.

Contention : `lot-libre.mjs 24817 --moi … --chemins …` rend d'abord **2** —
vue partielle du distant (2 refs locales), donc *pas* « libre ». Rejoué avec
`--fetch` : **0**, aucune branche vivante n'écrit les sept chemins du lot.

### Le lot

Depuis #24722, le repli REST d'une réaction de commentaire sert les quatre
emojis. Les DEUX transports exigent le réseau : coupé, ils échouaient tous
les deux, `CommentHeartTransport.deliver` rendait `false`, et l'optimiste était
annulé **sous le doigt**. Le troisième critère de fin de #24722 demandait que
le geste entre alors dans l'`OfflineQueue` « comme le cœur » — et **le cœur n'y
entrait pas non plus.**

`OutboxKind.toggleLikeComment` existait, son payload existait, son dispatcher
existait — **aucun site de production ne l'enfilait.** Les seules références
hors SDK étaient le dispatcher lui-même et deux témoins qui l'exerçaient depuis
un enregistrement fabriqué à la main.

> **Un genre d'outbox sans enfileur est indiscernable d'un genre enfilé.** Les
> deux compilent, les deux ont des témoins, et seul le second fait quelque
> chose. La question n'est pas « le dispatcher est-il juste ? » mais **« qui
> ENFILE ce qu'il dispatche ? »** — c'est la règle 8 des effets de message
> (« un effet déclaré doit être MONTÉ ») portée à la file durable.

### Le dispatcher mort était ARMÉ contre son futur appelant

Il envoyait `body: nil`, et `ToggleLikeCommentPayload` ne portait ni emoji ni
`postId`. Le jour où quelqu'un l'enfilait, les deux sens se trompaient **en
silence** :

| sens | ce que la passerelle fait d'un corps muet |
|---|---|
| pose | défaut `'❤️'` de `LikeSchema` ⇒ un 🤣 rejoué s'écrit en **cœur** |
| retrait | `UnlikeSchema` est **sans défaut** ⇒ retire la réaction la **PLUS RÉCENTE**, donc peut-être une autre que celle touchée |

C'est le défaut que #24722 venait de fermer sur le chemin REST direct, une
couche plus bas — et il n'aurait fait rougir personne : la réaction s'écrit,
elle n'est simplement pas la bonne.

### Ce que le lot livre

1. **Le payload porte l'emoji et le `postId`**, optionnels **à la lecture
   seule** : c'est une charge DURABLE sur disque, et un rejeu d'une ligne
   gravée avant le champ doit se décoder. `servedEmoji` rend le repli — **et le
   repli est ÉCRIT sur le fil**, jamais laissé au défaut de la passerelle, ce
   qui est toute la différence entre « je dis le cœur » et « je ne dis rien ».
   `resolvedPostId(anchor:)` lit le payload puis l'ancre de la ligne.
2. **La requête est composée par un type**, `ToggleLikeCommentRequest` —
   adresse, verbe, corps, en-têtes —, à côté du corps qu'elle porte.
3. **La coalescence se fait sur le GESTE, pas sur l'ancre.**
   `OutboxMutationRules.CoalescingScope` à trois cas remplace le booléen
   `coalescesByAnchor`, qu'elle PROJETTE : les trois genres existants gardent
   leur portée, et `.toggleLikeComment` déclare
   `anchorAndPayloadKeys(["commentId", "emoji"])`. Son ancre est le `postId` :
   coalescer par elle ferait qu'un 🤣 sur un commentaire écraserait le 👍 sur
   un autre. Décision :
   `packages/MeeshySDK/decisions/2026-12-19-la-coalescence-d-une-ligne-d-outbox-se-fait-sur-son-geste-pas-sur-son-ancre.md`.
4. **`CommentHeartTransport` enfile** quand les deux transports échouent, et ne
   rend `false` que si la FILE refuse la ligne — cas où les trois appelants
   gardent leur retour arrière, motif `FeedViewModel.likePost`. Aucun appelant
   n'a changé : ils lisaient déjà « livré ou non ».

### Les témoins, et où ils vivent

| témoin | ce qu'il garde |
|---|---|
| `OfflineQueueCommentReactionCoalescingTests` (GRDB réel) | même geste ⇒ UNE ligne au dernier état · deux emojis sur un commentaire ⇒ DEUX · un emoji sur deux commentaires du même post ⇒ DEUX · la portée elle-même, et sa projection pour les trois autres genres |
| `ToggleLikeCommentPayloadLegacyDecodeTests` | une ligne sans emoji ni `postId` se décode et rend le cœur |
| `ToggleLikeCommentLegacyEmojiParityTests` (MeeshyUITests) | `legacyEmoji` == `MeeshyQuickReactions.heart` — un jumeau que seule cette cible voit des deux côtés |
| `CommentReactionOutboxMountingGuardTests` | un site de PRODUCTION enfile `.toggleLikeComment`, et le balayage prouve sa non-vacuité sur `.toggleLikePost` |
| `OutboxDispatcherToggleLikeCommentEncodingTests` | le corps ne porte que `emoji` · le repli est écrit, pas tu · POST / DELETE · l'ancre seule suffit · aucune des deux sources ⇒ `nil` |

**Tous écrits sur 🤣 et 👎, jamais sur ❤️.** Sur le cœur, un corps muet et un
corps qui nomme l'emoji rendent le MÊME verdict côté passerelle, puisque c'est
le défaut de `LikeSchema` : un témoin posé là ne peut pas tomber (leçon 261).

Les quatre premiers sont des fichiers NEUFS, et ils vivent dans
`packages/MeeshySDK/Tests/**` — une cible SPM, qui DÉCOUVRE ses fichiers. Le
cinquième est app, donc soumis à `check_test_registration.sh` (#6839) : un
fichier neuf y exigerait `xcodegen generate`, absent de ce conteneur. Il
partage donc le fichier du témoin du corps JUMEAU, celui du like de post, dont
il nomme précisément la différence — et la raison est écrite sur place.

### Le budget de cohésion a imposé une EXTRACTION, et c'est la bonne

`check_cohesion_budget.sh` a rendu ROUGE trois fois de suite :
`Meeshy::OutboxDispatcher` à 1 513, puis 1 504, puis 1 501 — pour un plafond de
1 500 que l'unité occupait **exactement**. Deux tentatives de resserrer le diff
(doc raccourcie, corps inliné) l'ont fait descendre sans le faire passer, et
c'est le comportement attendu du cliquet : *on extrait d'abord, on ajoute
ensuite.*

> **Un gate qui refuse un diff de +1 ligne ne demande pas d'écrire plus
> serré — il demande de sortir quelque chose.** Les deux premières réponses
> traitaient le symptôme (la taille du diff) et pas la cause (l'unité est
> pleine). `ToggleLikeCommentRequest` est la chose cohésive à extraire : la
> traduction d'une intention persistée en requête HTTP, à côté du corps
> qu'elle porte. Le dispatcher ne garde que l'envoi et son journal.

### Mesures

| gate | résultat |
|---|---|
| `check_test_registration.sh` | **vert** — 2 369 fichiers, tous inscrits |
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — aucune régression (28 types > 1 500, inchangé) |
| `check-accent-color-hardcoding.mjs` | **vert** — 168 / 407, conforme |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` dans un conteneur Linux |

### Dimensions

**4** (fluidité — l'optimiste n'est plus annulé sous le doigt), **9**
(compatibilité — hors ligne complet, et une ligne gravée avant le lot se
décode), **13** (complétude — les quatre réactions ont le même sort sur les
TROIS transports), **11** (maintenabilité — la portée de coalescence est
déclarée par genre, plus devinée par l'ancre).

**Non mûre** : la CLASSE entière — chaque `OutboxKind` confronté à ses
enfileurs de production, avec un inventaire DÉCLARÉ pour ceux qu'un autre
chemin enfile. Ce lot n'a gardé QUE son genre, et sa limite est écrite dans le
témoin. C'est **#24895**.
