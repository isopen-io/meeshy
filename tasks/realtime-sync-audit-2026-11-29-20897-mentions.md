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

La porte est donc sur la REMISE DU CONTENU, comme sur le chemin d'édition. Reste
à vérifier que la ligne persistée ne fuit pas par ailleurs : **mesuré, elle ne
fuit pas** — le seul lecteur de `Mention` hors du chemin de notification est
`routes/admin/system-rankings.ts`, qui projette `message: { select: { senderId:
true } }`.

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
