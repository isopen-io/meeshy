# 2026-11-29 — Un lien de partage meurt de QUATRE façons, et la porte des audiences n'en lisait qu'UNE (#20896)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-97ng9l` · **Issue** : #20896

**À la suite de** : #20868, livré la nuit précédente par cette même routine. Son
journal se clôt sur une phrase qu'il n'a pas instruite — « et la révocation de
masse ne le rattrape pas : `shareLinkActiveGuestsWhere` porte
`type: 'anonymous'` ». C'est l'entrée de ce cycle : **le suivi d'un lot, pris au
mot.**

## Comment le lot a été CHOISI, et ce que ça dit du relevé

Quatre suivis de la nuit visaient la même famille (#20892, #20893, #20896,
#20897). Trois d'entre eux touchent `socketio/deliverTextTranslation.ts`,
`conversationAudienceRooms.ts` ou `translationReaders.ts` — **trois fichiers que
deux PR en vol écrivaient au même moment** (#20886 pour #20855, #20895 pour
#20846). La règle d'asymétrie du dépôt tranche sans négociation : *celui qui n'a
rien écrit cède.* #20896 est le seul des quatre dont les fichiers étaient libres.

> Le relevé des branches vivantes n'est pas une formalité d'ouverture : c'est ce
> qui a décidé du LOT. Trois des quatre suivis les plus graves de la nuit
> n'étaient pas instruisables sans disputer un fichier, et le quatrième l'était
> entièrement.

## Le défaut

Deux lecteurs du même fait, à deux fichiers l'un de l'autre, ne lisaient pas les
mêmes colonnes :

| mort du lien | `loadGuestShareLinkGate` | `withoutExpiredShareLinks` |
|---|---|---|
| `expiresAt` dépassé | la voit | la voit |
| `isActive: false` (fermeture) | la voit | **ADMET** |
| ligne SUPPRIMÉE | la voit (`missing`) | **ADMET** |
| révocation DIFFÉRÉE en attente (#10470) | la voit | **ADMET** |

Le second gouverne les AUDIENCES de diffusion (`loadAdmittedAudience`,
`translationReaders`), la remise des ADRESSES SIGNÉES (`readerSignedDelivery`)
et la lecture des OCTETS d'un fichier (`attachmentReadVerdict`). **La plus
permissive des deux est celle qui sert du contenu.**

## La fenêtre est MESURÉE, pas supposée

C'est le point qui fait du constat un défaut plutôt qu'une inélégance. Au-delà
de 200 invités actifs, fermer un lien ÉCRIT la révocation « en attente » et
l'exécute hors de la requête (#10470) : ~5 ms par invité en série, deux reprises
à 60 s et 5 min, puis le **balayage horaire** en dernier recours. Pendant toute
cette fenêtre :

- le REST répondait à ces invités « accès retiré », à chaque requête
  (`guestAccessEnd`, `middleware/auth.ts`) ;
- la room leur servait messages, traductions et adresses signées de fichiers.

**Deux portes du même produit, deux réponses opposées, sur le même invité, à la
même seconde.** Et c'est le lien World Wide — celui qui a le plus d'invités —
qui est le plus exposé, par construction du seuil.

## Ce que le lot fait

UNE loi — `services/shareLinkAdmission.ts` — et les deux lecteurs en DÉRIVENT.
`guestAccessEnd` garde son ORDRE unique des causes (#10457) et ses deux
verdicts ; la porte appelle la loi entière, avec **la projection de la loi**
(`SHARE_LINK_ADMISSION_SELECT`) — c'est l'écart entre deux projections qui a
fait diverger les deux lecteurs, donc la projection fait partie de la loi, pas
de l'appelant.

## Ce que le lot NE fait PAS, et pourquoi c'est le cœur du lot

**L'INSCRIT entré par lien n'est pas visé par les trois morts nouvelles.** Sa
ligne porte `type: 'user'` ET `shareLinkId`, pour toujours — rien ne l'efface.
Les trois morts le retireraient de la CONVERSATION, pas d'un message : les
quatre portes de lecture par route se décident sur la même loi.

Le geste naturel était d'appliquer la loi à tout le monde — c'est un
resserrement, il a l'air gratuit. Il ne l'est pas, et deux mesures le disent :

1. `routes/conversations/link-admission.ts` appelle cet inscrit **« membre à
   part entière »**, en commentaire, à la ligne qui lui donne ses droits ;
2. **le dépôt a déjà tranché ce partage, dans l'autre sens** : #17140 fait d'un
   lien SUPPRIMÉ une **fenêtre** fermée pour l'inscrit (`historyFloor` lui
   refuse l'historique d'avant son arrivée) et **jamais une porte** fermée. Son
   doc-comment nomme même les deux unités de production qui fabriquent le cas.

> **Un resserrement de garde et un changement de produit peuvent avoir le même
> diff.** Ce qui les distingue n'est pas dans le code mais dans ce que la
> population perd : un invité sans compte perd ce que quatre portes lui
> refusaient déjà ; un inscrit perdrait un fil dont il est membre. La question
> se pose au moment d'écrire le filtre — « qui d'autre est dans cette liste, et
> que perd-il ? » — et elle devient une issue, jamais une ligne de code
> optimiste. C'est #20908.

Et l'état d'avant n'est pas défendu pour autant : il est le seul des trois à
être INCOHÉRENT (l'échéance le retire, les trois autres morts non), et cette
incohérence ne vient d'aucune décision — seulement de la colonne que le premier
lecteur avait projetée. #20908 doit donc trancher dans un sens OU dans l'autre.

## Trois arbitrages de forme

- **Le discriminant est la PRÉSENCE d'un compte, en égalité LÂCHE**, et `userId`
  devient REQUIS dans le type de la porte. La première rédaction écrivait
  `userId !== null` ⇒ inscrit : faux dans le sens qui ANNULE le lot, puisque
  Prisma n'écrit pas la colonne qu'on ne lui donne pas et que l'invité est créé
  sans elle. Tout invité sans compte passait pour un inscrit — un no-op en
  production, sous trois suites vertes qui passent `userId: null` explicitement.
  Trouvé en relisant le filtre contre la question que j'avais posée moi-même à
  l'auditeur, et tranché par le précédent du dépôt
  (`participationEstVivante` → `row.bannedAt == null`). Leçon du jour :
  `tasks/lessons/2026-11-29-un-discriminant-ecrit-sur-l-absence-d-un-null-est-un-no-op-que-les-doubles-ne-voient-pas.md`.
- **Le lien d'entrée se lit par `guestShareLinkId`**, jamais par la colonne
  seule. C'est l'opérande que les quatre portes d'invité partagent déjà
  (#10440), et la leçon de #17140 est que partager le PRÉDICAT sans partager
  l'OPÉRANDE fait diverger les deux.
- **`joinedAt` est optionnel et son absence est fail-CLOSED.** Le prix est une
  remise perdue, que la relecture REST rattrape ; l'inverse serait un contenu
  servi à qui quatre portes le refusent.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | **0 erreur** |
| `shareLinkAdmission.test.ts` | 15 verts |
| `fileReaderAdmission.deadLinks.test.ts` | 11 verts, **6 ROUGES sur l'arbre de `dev`** |
| `attachmentReadVerdict.deadLink.test.ts` | 7 verts, **3 ROUGES sur l'arbre de `dev`** |
| `src/socketio` + `src/services/attachments` + `src/__tests__/security` + suites invité + middleware | **367 suites / 4 966 témoins verts** |

Les 14 rouges restants de cette passe sont les suites de CODECS d'image
(`heif-convert`, `avifenc`, `jpegtran` **ABSENTS** du conteneur, installés par la
CI) — la quatrième ligne du § « Un artefact périmé rend un rouge qui ressemble à
un défaut du dépôt » du `CLAUDE.md`, vérifiée par la commande qu'il prescrit.
Aucune ne touche un lien de partage.

**Le ROUGE est prouvé en remettant le fichier de `dev` sous les témoins neufs**,
et les témoins de NON-RÉGRESSION passent des DEUX côtés — échéance des deux
populations, lien vivant, coût nul quand personne n'est entré par lien,
fail-closed de lecture. Un témoin qui ne passe qu'après n'aurait pas distingué
« la loi s'est élargie » de « la loi a changé de cible ».

## Suivis ouverts

| issue | ce qu'elle porte |
|---|---|
| **#20908** (`décision-produit`, porteur) | l'inscrit entré par lien garde-t-il son accès quand le lien meurt autrement que par échéance ? |
| **#20907** (maintenabilité) | `withoutExpiredShareLinks` dit « échu » et lit les quatre morts — renommage quand #20886 et #20895 ont atterri |
