# 2026-11-29 — L'aperçu de liste portait le texte vers la room d'un porteur de lien MORT (#20897, moitié APERÇU)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-97ng9l` · **Issue** : #20897

**À la suite de** : #20896, fusionné une heure plus tôt par cette même routine
(`a43304f895`). Ce lot est la démonstration que la loi vaut le détour : il
applique la même porte à un canal de plus, et c'est **une ligne**.

## Le défaut

`emitConversationPreviewUpdate` porte le TEXTE du dernier message vers une room
**PERSONNELLE**, par lecteur. Il lisait ses participants sous
`PARTICIPATION_VIVANTE` **seul** — actif, jamais banni — et n'interrogeait la
porte des liens à aucun moment : ni l'échéance, ni la fermeture, ni la ligne
disparue, ni la révocation en attente.

Mesuré par l'audit adversarial de #20855 (constat 3), sur une édition :

```
conversation:updated -> [
 { "rooms": "user:u-sender",  "preview": "texte APRÈS édition" },
 { "rooms": "user:u-expired", "preview": "texte APRÈS édition" }
]
```

C'est la leçon 275 dans sa forme la plus PROCHE : la chaîne gardée est partie, et
l'objet voisin l'a emportée — ici écrit dans la **même fonction**, quelques
instructions sous les gardes que #20855 venait d'y poser.

## La réparation

Une ligne — `withoutExpiredShareLinks` sur l'audience, avant le plancher — et
trois choses que le lot précédent rend gratuites :

- **le `select` ne change pas.** `PREVIEW_PARTICIPANT_SELECT` porte déjà
  `userId` (par `PREVIEW_PRISM_PARTICIPANT_SELECT`) et `shareLinkId`,
  `joinedAt`, `anonymousSession.shareLinkId` (par
  `HISTORY_FLOOR_PARTICIPANT_SELECT`). La loi est donc **précise** ici : une
  révocation en attente s'y compare à une date LUE, pas à l'aveu qu'on ne l'a
  pas lue ;
- **le coût est nul** quand personne n'est entré par lien — propriété de la loi
  partagée, et témoin dédié ;
- **la population est déjà tranchée** : les trois morts d'après admission ne
  visent que les porteurs sans compte, l'échéance vise les deux.

**L'ordre porte un sens** : l'admission AVANT le plancher. La première dit si ce
lecteur a encore une PORTE, le second quelle FENÊTRE il a derrière elle — c'est
l'ordre d'`attachmentReadVerdict`, et il évite de payer une lecture de plancher
par lecteur pour des lecteurs qu'on écarte ensuite.

## Ce que ce lot change pour l'INSCRIT entré par lien, et pourquoi ce n'est pas #20908

Ce site n'avait **aucune** porte : il servait les deux populations quoi qu'il
advienne du lien. L'échéance y retire donc désormais aussi l'inscrit — mais
c'est le régime **déjà décidé** pour tout chemin qui porte du CONTENU (#20896),
et celui que les quatre portes de lecture par route opposent déjà au même
lecteur. #20908 porte la question des TROIS AUTRES morts, et ce lot ne
l'anticipe pas : elles ne visent ici que les porteurs sans compte.

## Ce que ce lot NE fait PAS

**La moitié MENTIONS de #20897 reste ouverte**, et pour une raison qui lui est
propre, pas par manque de temps : `emitMentionCreated` a **quatre appelants**,
dont aucun ne compose d'audience — donc aucun n'a le complément sous la main —
et son jumeau `messageMentions` pousse vers une notification et un e-mail. Et
l'issue pose une question de PLACEMENT qui mérite son propre lot : un mentionné
est nommé par son `User.id`, pas par une participation, donc la loi juste est
peut-être « un utilisateur non admis n'est pas mentionnable », auprès de
`validateMentionPermissions`, plutôt qu'un filtre à l'émission. #20897 reste
ouverte sur cette moitié.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | **0 erreur** |
| `emitConversationPreviewUpdate.deadLink.test.ts` | 6 verts, **4 ROUGES sur l'arbre de `dev`** |
| `src/socketio` + `src/__tests__/unit/socketio` + `src/routes/conversations` | **331 suites / 4 454 témoins** |

Les deux témoins de non-régression passent des DEUX côtés : un lien VIVANT sert
les trois lecteurs, et une audience sans aucun porteur de lien n'ouvre aucune
lecture.

**Et le témoin a d'abord été FAUX sur un point, ce qui est la mesure du lot** :
j'attendais que l'échéance ne retire que le porteur sans compte. Elle retire les
DEUX, et c'est juste — le témoin a été corrigé, pas le code. Un témoin qui
encode l'attente de l'auteur plutôt que la loi du dépôt ferait passer un
resserrement pour une régression.

Note d'horloge, la même que celle d'`attachmentReadVerdict` : ce module lit
l'horloge AMBIANTE (aucun `now` en paramètre), donc ses témoins d'échéance
s'ancrent sur le présent RÉEL. Une date posée dans un futur absolu passe pour
vivante.
