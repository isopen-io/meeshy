# 2026-11-29 — Les canaux NOMMÉS interrogent enfin la porte du lien (#20897, moitié MENTIONS)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-aot3lf` ·
**Issue** : #20897 (moitié MENTIONS ; la moitié APERÇU est livrée par #20932) ·
**Ouvert par** : l'audit adversarial de #20855, complété par le constat C6 de
celui de #20906

## Le défaut : un canal sans AUDIENCE n'a aucune porte à franchir

Une diffusion de room se garde par son audience : `loadAdmittedAudience` compose
les adresses ET leur complément, et `except()` retire les rooms personnelles des
exclus de la même émission. **Un canal qui adresse une personne par son NOM n'a
pas d'audience à composer** — il a une liste de `User.id` qui lui vient du
texte — donc rien ne le fait passer par cette porte.

C'est par là que trois canaux de CONTENU sont restés dehors. Pour un lecteur
dont le lien d'entrée est ÉCHU, le compte des canaux était :

| canal | ce qu'il recevait |
|---|---|
| `message:edited`, `attachment-updated` | rien (#20868, #20906) |
| octets d'un fichier, adresses signées | `403` |
| file hors ligne | aucune entrée |
| `GET …/messages` | refusé par cette exacte loi |
| **bannière d'écran verrouillé** | **le TEXTE du message** |
| **`mention:created`** | **le texte APRÈS édition** |

> C'est la leçon 275 dans sa forme la plus coûteuse : **les canaux gardés rendent
> les deux derniers plus visibles, pas moins** — ce sont les seuls qui percent
> jusqu'à la sourdine.

**⚠️ CETTE TABLE DIT CE QUE LE LOT FERME, PAS CE QUI RESTE OUVERT — et sa
première version ne le disait pas.** L'audit adversarial l'a mesurée fausse sur
trois lignes, parce qu'elle présentait tout le reste comme fermé et omettait
`message:new`, le canal de contenu le PLUS CHAUD du produit. Ce qui reste
ouvert, chacun devenu une issue :

| encore ouvert | issue |
|---|---|
| la branche de ROOM de `message:new`, et l'aperçu `conversation:updated` du chemin d'ENVOI (sa jumelle d'édition est gardée depuis #20932) | **#20968** |
| `GET /mentions/me`, qui sert `Message.content` sous `isActive: true` NU | **#20969** |
| les deux émetteurs À CRU de `MENTION_CREATED`, et l'absence de garde d'APPARTENANCE | **#20967** |

> **Une énumération porte DEUX affirmations** : « ces sites appliquent la règle »
> (vérifiable) et « ce sont les sites où elle s'applique » (presque jamais
> vérifiée). C'est la leçon 261, que ce journal INVOQUAIT quatre paragraphes
> plus bas tout en la violant dans sa propre table. **Une table se lit comme un
> inventaire dès qu'elle est complète d'un côté.**

## Ce qui l'a tenu invisible : un VERDICT qui affirmait plus qu'il n'avait jugé

Les quatre sites de `mention:created` passaient `messageReadership` — la loi du
PLANCHER D'HISTORIQUE — et **elle est juste**. Mais `translationReaders` rend
`{ kind: 'room' }` dès que personne n'est sous plancher, ce qui est le cas
NOMINAL (le `createdAt` d'un message neuf est postérieur à tout plancher), et ce
verdict n'a jamais regardé le lien : `withoutExpiredShareLinks` ne vit que sur
la branche `readers`.

`blockedReaderKeys({ kind: 'room' })` rend donc l'ensemble VIDE.

Et un témoin GELAIT exactement cela, sous un titre irréprochable :

```
it('sur `room`, tout le monde est servi — le verdict nominal ne restreint rien')
```

L'affirmation est **exacte de la loi du plancher**. C'est pourquoi personne n'a
eu de raison de l'ouvrir.

> **C'est la forme de #20906 rejouée un cran plus haut.** Là, un NOM figeait une
> étroitesse (`withoutExpiredShareLinks`, « sans les liens ÉCHUS ») ; ici, c'est
> un VERDICT. `{ kind: 'room' }` se lit « toute la room peut lire » et ne veut
> dire que « personne n'est sous plancher ». **Un verdict dont le nom affirme
> plus que ce que la loi a jugé est une divergence qui ne peut pas rougir.**

## La réparation : les deux lois composées, une fois

`namedReadersWithheld` (`services/messaging/namedReaderAdmission.ts`) compose le
plancher et le lien pour un lecteur NOMMÉ, en interrogeant
`withoutExpiredShareLinks` — la porte que cinq autres sites partagent — et
jamais une copie. C'est la copie qui produirait le quatrième écart que #20897
craignait.

| canal | la forme du correctif |
|---|---|
| `mention:created` | le champ passe du plancher seul au verdict COMPOSÉ ; ses quatre transports d'édition le passent |
| notification de mention | idem — bannière, e-mail, et la ligne `Notification` que la NSE pré-enregistre |
| éventail PUSH d'un message neuf | `LINKED_READER_SELECT` en PROJECTION sur une lecture existante + le filtre à la COMPOSITION de `memberIds` |

**Le filtre de l'éventail est posé à la composition de `memberIds`, et c'est le
point** : les TROIS lots en dépendent — `regular` ne lit que `memberIds`, le
gate de la réponse exige `memberIds.includes(…)`, et le lot de MENTIONS reçoit
`memberIds` en 3ᵉ argument de `createMentionNotificationsBatch`, dont le filtre
interne est sa porte d'admission. Une garde posée sur l'un des trois se lirait
comme posée sur le SUJET et ne le serait que sur son CHEMIN (cycle 127).

`silenced` reste calculé sur la liste ENTIÈRE : c'est une liste de REFUS, donc
la plus LARGE est la juste (§ « Une audience de diffusion lit la participation
VIVANTE », table des trois questions).

## Le PLACEMENT, que l'issue posait et qui décide de ce que l'AUTEUR voit

#20897 demandait si la loi juste n'était pas « un utilisateur non admis n'est pas
**mentionnable** », auprès de `validateMentionPermissions`. **Non**, pour deux
raisons, et la première est une question de DURÉE DE VIE :

- la ligne de mention est un **fait social daté** (« Alice a nommé Bob ») ; le
  lien meurt APRÈS elle. Une garde posée à la CRÉATION laisserait partir le
  contenu de toute mention créée pendant que le lien vivait — c'est-à-dire le
  cas le plus probable ;
- gater la mentionnabilité ferait **REFUSER à l'auteur** le nom d'un membre à
  part entière, sur un état qu'il ne voit pas.

La porte est donc sur la REMISE DU CONTENU, comme sur le chemin d'édition.

**Le lot a écrit que la ligne persistée ne fuit pas par ailleurs. C'est FAUX, et
l'audit l'a mesuré.** `MentionService.getRecentMentionsForUser` — qui alimente
`GET /mentions/me` — projette `content: true` et le SERT, sous une admission
`isActive: true` **NU** : ni plancher, ni `bannedAt`, ni lien. Le lecteur au lien
échu que ce lot vient de fermer sur trois canaux push ouvre donc son inbox de
mentions et y lit le texte intégral. C'est **#20969**.

> La vérification avait cherché `prisma.mention` dans `src/routes/` et n'a pas vu
> le lecteur qui vit dans un SERVICE. **Chercher un lecteur par le répertoire où
> on s'attend à le trouver mesure la popularité d'un chemin, pas une
> propriété** — la forme du cycle 107, déjà payée sur cette même famille par
> l'audit de #20906 (C4).

Cela ne retourne pas la décision de placement — gater la mentionnabilité ne
fermerait pas `/mentions/me` non plus, puisque la ligne existe déjà pour tout
mentionné d'avant la mort du lien — mais cela retire au lot l'argument qu'il
avançait, et c'est l'argument qu'il faut corriger, pas la décision.

## La PORTÉE est l'ÉCHÉANCE, et c'est écrit plutôt que supposé

Un lecteur NOMMÉ l'est par son `User.id` : **il a donc un compte, par
construction du canal.** Or la loi n'applique les trois morts d'APRÈS admission
— lien fermé, ligne disparue, révocation différée — qu'aux porteurs SANS COMPTE
(décision #20896/#20909, qui vit DANS la loi). **Sur ces trois canaux, la seule
mort qui écarte est l'échéance.**

Un témoin GÈLE cette portée au lieu de la supposer, et il tomberait si un lot
futur l'élargissait aux inscrits sans passer par #20896 (2).

> C'est la leçon du constat C5 de l'audit de #20906, appliquée en amont : **un
> lot qui resserre une porte doit nommer QUI elle ferme, pas seulement QUOI.**
> Ce lot-là s'était cru neutre sur la population et décidait davantage. Dire la
> portée coûte trois lignes ; la découvrir en audit coûte un lot.

## Le coût

- **Zéro requête** quand rien n'est nommé, ou quand le plancher a déjà écarté
  tous les nommés (deux court-circuits, deux témoins).
- **Zéro requête de LIEN** quand aucun nommé n'est entré par un lien — propriété
  de la loi, exercée par un témoin dédié, et c'est elle qui rend ce lot gratuit
  au cas nominal.
- Sur l'éventail, une **PROJECTION** de quatre colonnes sur un document déjà
  lu — pas une requête.
- La lecture ciblée est bornée par `MAX_MENTIONS_PER_MESSAGE` (50), appliqué aux
  DEUX sources de mentions (`validation/mention-list.ts`), donc 50 lignes au
  pire — la même borne dont `messageMentions` dépend déjà.

## Preuve : quatre mutations, et aucun témoin n'en subsume un autre

| mutation | rouges |
|---|---|
| la loi rendue au PLANCHER seul | **7** des 12 témoins de la loi (les 5 verts sont ceux qui le doivent : aucun lien, population, relais d'`unknown`, les deux court-circuits) |
| l'éventail perd son **FILTRE** (projection gardée) | **2** témoins de VALEUR ; le témoin de requête reste vert |
| l'éventail perd sa **PROJECTION** (filtre gardé) | **1** témoin de REQUÊTE ; les témoins de valeur restent verts |
| la notification de mention revient au plancher | **1** |
| `emitMentionCreated` cesse d'interroger le verdict | **2** |

**Les deux mutations de l'éventail sont la mesure qui compte.** Le correctif a
deux moitiés, et chacune échoue dans le sens que l'autre ne voit pas :

- un double Prisma rend ce qu'on lui dit **quel que soit son `select`** : un
  témoin de comportement reste VERT quand la projection disparaît, et en
  production la colonne manquante vaut `undefined`, donc « sans lien », donc
  ADMIS — les quatre morts comprises (#20906, constat C1) ;
- un témoin de requête, lui, ne voit pas un filtre retiré.

C'est la règle « deux témoins, aucun ne subsume l'autre » **mesurée** plutôt
qu'invoquée.

Gates : `tsc --noEmit` **0** (sans pipe) · **1 175 / 1 176 suites, 18 864
témoins** sur `src/socketio`, `src/services/messaging`,
`src/__tests__/unit/{services,socketio}` et `src/routes/conversations` · les
cliquets de `src/__tests__/security`, de la table des routes et des promesses
détachées · `tsc-never-loaded-tests-ratchet` et `jest-suite-count-ratchet`.

Le seul rouge est la famille documentée des **binaires absents** :
`UploadProcessor.heif-conversion`. Vérifié par la commande du `CLAUDE.md` —
`heif-convert`, `avifenc` et `jpegtran` ABSENTS, `ffmpeg` présent — et ce lot ne
touche aucun chemin de téléversement.

## Ce que l'audit du lot a vérifié SANS rien trouver, et qui vaut d'être écrit

- **`reproduceEditedMessageNotifications` ne porte aucun contenu.** Il RÉÉCRIT
  les lignes `Notification` de tout destinataire déjà notifié, sans jamais
  interroger l'admission — donc il réécrirait la ligne d'un lecteur que ce lot
  vient d'exclure. Mais ce qu'il écrit passe par `textSynthesis`, qui rend un
  **palier de nombre de mots** (`content-synthesis.ts` : « Ce qu'un texte EST,
  par sa longueur »), jamais le texte. Et il PURGE `context.messageContent` /
  `messageOriginalLanguage` depuis #17082. La question était la bonne — « qu'est-ce
  qui RÉÉCRIT la donnée que je viens de garder ? », cycle 123 bis — et la réponse
  est : rien ne fuit.
- **Aucun quatrième lecteur de la ligne de mention** (voir § Placement).
- **Aucun témoin existant affaibli.** Le bloc de `emitMentionCreated.test.ts` a
  été porté sur le nouveau contrat, et son quatrième témoin — celui qui gelait
  le défaut — est REMPLACÉ par un énoncé vrai (« un verdict qui n'écarte
  PERSONNE ne restreint rien ») plus un témoin neuf sur le lecteur au lien mort.
  Le témoin « sans verdict, le comportement d'origine est intact » est conservé :
  c'est lui qui rend les autres vérifiables, sans quoi « rien ne part » ne
  distingue pas « écarté » de « cette fonction n'émet plus ».

## Ce que le lot NE ferme pas, et c'est une issue

**#20965 — `translationReaders` rend `{ kind: 'room' }` sans avoir regardé le
lien, et c'est le verdict NOMINAL.** Faire descendre la loi du lien DANS cette
unité fermerait les trois canaux d'un coup — c'est le correctif de site unique,
et c'est le bon à terme. Son prix est un balayage de participants **à chaque
remise de traduction**, sur le chemin le plus chaud du dépôt, pour une
population qui n'est pas celle qu'on garde ici. Ce lot a donc posé la porte à
CÔTÉ de la loi, comme #20868 l'avait fait, et l'issue porte la mesure.

Restent découverts : `deliverTextTranslation` (`message:translation`, direct +
file 48 h), l'extrait de réaction, et `emitAttachmentUpdated` à vérifier.
L'issue propose trois formes, dont un **troisième verdict** qui NOMME ce que la
loi a réellement jugé — la technique d'`AdmissionDate` dans #20909 — de sorte
que le compilateur force chaque consommateur à décider. À préférer même si on
descend la loi ensuite : elle transforme une divergence silencieuse en erreur de
compilation.

Les autres suivis de #20897 restent valides et ne dépendent pas de ce lot :
#20916 (six portes de lecture sur la seule échéance, bloquée sur #20896 (2)),
#20917 (le double partagé aveugle au `select`), #20918
(`readerSignedTargets` sans `take`).

---

# Addendum — l'audit adversarial a rendu BLOQUANT, et il avait raison sur cinq points

Lot de contrôle d'accès ⇒ audit obligatoire avant fusion (#9226). Verdict :
**BLOQUANT**, huit constats. **Tout ce qui suit a été vérifié dans la source
avant d'être traité** — aucun constat n'a été appliqué sur la foi du rapport, et
l'un d'eux a été re-mesuré par la commande même que l'auditeur décrit.

Ce que l'audit n'a PAS trouvé est aussi un résultat, et il est au bout.

## C4 — le CÂBLAGE n'avait aucun témoin, et c'est le constat qui bloquait

Mutation de l'audit, rejouée par moi au site d'appel du transport SOCKET : le
verdict composé remplacé par `{ kind: 'withheld', keys:
blockedReaderKeys(editReaders) }`, c'est-à-dire exactement la mutation que ce
journal nomme comme la sienne.

**368 suites, 5 035 témoins — TOUS VERTS.**

Les témoins du lot exerçaient la LOI (12) et la FONCTION (8). Le défaut vivait
dans l'espace entre les deux — **le site d'appel** — et c'est l'espace exact où
vivait le défaut d'origine. Le compilateur ne peut pas le tenir : un verdict
fabriqué depuis le plancher satisfait `NamedReaderVerdict` aussi bien que le
composé. **Le type dit la FORME, jamais la PROVENANCE.**

> **C'est la leçon C3 de l'audit de #20906 — « les projections élargies
> n'avaient AUCUN témoin » — rejouée un lot plus tard sur le CÂBLAGE au lieu de
> la projection. Et le lot qui l'a rejouée est celui qui venait d'écrire sa
> leçon.** Écrire une règle ne l'applique pas au lot qui l'écrit : la relire
> contre son propre diff est une étape, pas une évidence. Le dépôt le dit déjà,
> au § des cinq portes de liens — et il le dit parce que ça s'était déjà produit.

**Deux gardes, qui ne se subsument pas :**

- `src/__tests__/mention-created-wiring-sweep.ts` — un cliquet de PROVENANCE sur
  les quatre transports, **inventaire VIDE**. Mesuré : sous la mutation de
  l'audit, il tombe en nommant le fichier et la raison
  (`withheld-not-from-law`). Il porte un second inventaire, **GELÉ à deux**, pour
  les émetteurs à cru du chemin d'envoi (#20967) — « mesuré, pas encore
  instruit » n'est pas « décidé large », et les fondre ferait lire les seconds
  comme câblés. Et il prouve d'abord qu'il BALAIE (`mentionCreatedCallSites`
  figé aux quatre transports) : un balayage négatif dont la sonde ne trouve rien
  atteste le vide.
- `message-edit-mention-parity.test.ts` — la CHAÎNE, de bout en bout, sur le
  transport que le client iOS emploie. Un balayage de source ne prouve pas qu'un
  `await` remonte jusqu'à l'émission. **Et le témoin va par PAIRE** : sans son
  jumeau « ce même lien VIT ⇒ personne n'est retenu », « les clés portent Bob »
  passerait aussi par le fail-closed de la loi sur une lecture de liens absente
  du harnais — pour une raison étrangère à l'échéance. Mesuré : les deux tombent
  sous la mutation du site d'appel REST.

## C5 — `withheld` était OPTIONNEL, et un témoin GELAIT le fail-open

`withheld?: NamedReaderVerdict` ⇒ omis, aucun filtre, **tous les nommés
servis** — et le témoin « un verdict ABSENT ne restreint rien » l'attestait.

La justification écrite était : « c'est le bon défaut pour un véritable chemin
d'ENVOI ». **Mesurée fausse : le chemin d'envoi n'appelle pas cette fonction**
(il émet à cru, C6). L'optionalité n'avait donc aucun bénéficiaire — et le
renommage de `readership` en `withheld`, dans ce même lot, la rendait plus
dangereuse : un appelant qui garde l'ancien nom ne filtre plus rien, et un champ
optionnel inconnu est simplement ignoré par le compilateur.

Le champ est **REQUIS**. `tsc` rend 0 sans toucher un seul site de production :
les quatre le passaient déjà. C'est la règle que le dépôt écrit pour la présence
(« un paramètre `viewer` est REQUIS, jamais optionnel »), et celle que la loi de
ce lot s'appliquait à elle-même pour `readership` — elle manquait au seul
endroit qui ÉMET.

Le témoin qui gelait le défaut est retiré ; son rôle — rendre les autres
falsifiables — est tenu par « un verdict qui n'écarte PERSONNE ne restreint
rien », qui dit la même chose sans autoriser l'omission.

**Et un témoin du lot était un CLONE.** « n'émet RIEN vers un nommé dont le LIEN
est écarté » passait le même `{ keys: Set }` que son voisin : `emitMentionCreated`
ne distingue pas les deux lois, donc il ne pouvait rougir que là où le premier
rougissait déjà. Retiré — la dimension du lien se prouve là où elle se décide
(la loi, 12 témoins) et là où elle se câble (les deux gardes de C4), pas là où
elle est indiscernable.

## C1, C2, C6 — trois affirmations du lot, mesurées FAUSSES

Chacune corrigée à sa source (table des canaux, § Placement, doc-comment de la
loi) et devenue une issue : **#20968**, **#20969**, **#20967**. Le détail est
au-dessus, aux endroits corrigés.

Les trois ont la même forme, et c'est elle qu'il faut retenir : **une affirmation
qui décrit fidèlement ce que le lot a REGARDÉ, présentée comme décrivant ce qui
EST.** « Les quatre sites » était vrai des sites qui passent par l'unité ;
« aucune route ne sert la ligne de mention » était vrai de `src/routes/` ;
« bornée par les trois appelants » était vrai de deux d'entre eux.

> Le dépôt a une phrase pour ça — « un document qui dit vrai sur le principe et
> faux sur l'état est plus coûteux qu'un document absent » — et une méthode :
> **dire sur quoi on a compté.** Les trois tables de ce journal la portent
> désormais.

## C7, C8 — consignés, pas corrigés, et la raison est écrite

- **C7** — la lecture de liens de l'éventail n'est ni bornée (`findMany` sans
  `take`, famille #20918) ni SIGNALÉE : sur panne, `withoutExpiredShareLinks`
  retire tous les porteurs de lien — fail-closed, donc correct — mais
  l'éventail ne relaie rien dans son `onError`, contre la discipline que ce lot
  applique partout ailleurs. Un hoquet Mongo fait donc disparaître en silence la
  bannière de chaque membre entré par lien. **Rattaché à #20918.**
- **C8** — avec deux lignes pour un même `userId` dans la même conversation
  (l'une sans lien, l'autre à lien mort), la plus PERMISSIVE gagne, à l'inverse
  de la polarité annoncée. Mesuré impossible aujourd'hui :
  `@@unique([conversationId, userId, sessionTokenHash])`, `sessionTokenHash`
  étant nul chez un inscrit. **Une phrase sur place, pas un correctif** — la
  polarité devient fausse le jour où une ligne `type: 'user'` porte un
  `sessionTokenHash`.

## Ce que l'audit a mesuré VRAI, et qu'il faut écrire

Neuf affirmations du lot tenues, dont les trois qui portaient le plus de risque :

1. **la PORTÉE (l'échéance seule) et la POPULATION** — `hasAccount` est l'égalité
   LÂCHE, et sur les trois canaux toute ligne jugée porte un `userId` non nul par
   construction. L'auditeur a cherché le contre-exemple : **il n'existe pas.** La
   régression redoutée (un nommé traité en porteur sans compte, donc éjecté) n'a
   pas lieu ;
2. **la BORNE** — `MAX_MENTIONS_PER_MESSAGE = 50` sur les DEUX sources, et
   `newlyMentionedUserIds ⊆ validatedUserIds ⊆ candidates` à travers
   `withoutPendingMessageRequests`. `toJudge ≤ 50` chez les cinq appelants ;
3. **le FILTRE de l'éventail est au bon endroit** — énumération complète des
   consommateurs de `memberIds` et de `conversation.participants`, **y compris ce
   qui part à côté** (`attachmentInfo`, `firstAttachmentUrl`, `bannerMedia`,
   `attachmentTracks`, `detailFields`, `notificationLocKey`, `deviceEnvelope`,
   et `originalMessageAuthorUserId`, résolu sans filtre mais gaté par
   `memberIds.includes`) : tout voyage derrière `memberIds` ;
4. `silenced` sur la liste entière, juste ; 5. `reproduceEditedMessageNotifications`
   ne porte qu'un palier de nombre de mots ; 6. le fail-closed chez les trois
   appelants ; 7. la clause sans `PARTICIPATION_VIVANTE`, bonne polarité, avec son
   témoin ; 8. aucun témoin existant affaibli, et les doubles du lot ne sont
   aveugles ni à la clause ni à la projection ; 9. `tsc` 0 rejoué par l'auditeur.

## Ce que l'audit n'a PAS pu vérifier, et qui reste à faire

- **La population réelle** : aucune mesure du nombre de comptes inscrits portant
  un `shareLinkId` dont le lien est échu, ni en staging ni en production. **Tous
  les scénarios de ce journal sont INSTRUITS, aucun n'est un incident constaté.**
- **La suite ENTIÈRE du gateway** (≈ 3 090 suites) : ni l'auditeur ni ce journal
  ne l'ont rejouée en entier. Les cliquets l'ont été séparément.
- **Les canaux non ouverts ligne à ligne** : `togetherRelay`, les éventails
  d'appels, de stories et de réactions de pièce jointe, les digests e-mail.
- **Les clients** : rien de vérifié côté iOS/NSE, web ou Android sur ce qu'un
  client fait d'un `mention:created` qu'il ne reçoit plus.
- **Le rejeu sur l'arbre FUSIONNÉ** au moment de la fusion (directive #18654).

**Cadre** : ce lot touche l'enveloppe E2EE (`deviceEnvelope`) par l'AUDIENCE qui
la reçoit, jamais par la cryptographie. **Aucun verdict de cet audit ne remplace
une revue cryptographique tierce**, qui reste requise avant que Meeshy soit
présentée comme une messagerie chiffrée.

---

# Post-scriptum — la CI a rougi sur un gate que mes patterns de test ne touchaient pas

Le premier job de la CI — **la voie de parité**, celui qu'on regarde en
premier — est tombé sur `journal-one-file-per-entry-guard` : les deux fichiers de
leçon de ce lot commençaient par un titre `# `, là où le cliquet exige `## ` en
PREMIÈRE ligne et **exactement un** titre de ce niveau par fichier (#7711).

Rien à voir avec le code du lot. Mais la cause de ne pas l'avoir vu est une
méthode, et elle vaut d'être écrite :

> **J'ai lancé des patterns de répertoire (`src/socketio`,
> `src/__tests__/unit/...`, `src/routes/conversations`) et non LA VOIE DE
> PARITÉ.** Les gates de dépôt vivent à la RACINE de `src/__tests__/`, que
> `src/__tests__/unit/...` ne contient pas. 2 173 suites vertes en local, et le
> premier job de la CI rouge — sur un fichier Markdown.

La commande existe, elle est dans le `CLAUDE.md`, et elle rend la liste exacte :

```bash
npx jest $(node scripts/ci/voie-parite.mjs --liste gateway | tr '|' ' ')
```

Rejouée après correction : **116 / 119**, les trois rouges étant la famille
documentée des binaires absents (`UploadProcessor.heif-conversion`,
`tus-handler-heif-conversion`, `ExifStrip.gain-map`) — précisément les trois que
le `CLAUDE.md` nomme comme vivant dans cette voie, et que la CI installe.

> **Un grand nombre de suites vertes n'est pas une PORTÉE.** « 2 173 suites »
> rassure et ne dit pas lesquelles ; la voie de parité en compte 119 et c'est
> elle qui décide du premier verdict. C'est la règle du dépôt sur les comptes —
> « un compte est une AFFIRMATION, et sa PORTÉE en est une aussi » — appliquée à
> ma propre preuve.
