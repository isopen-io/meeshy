# 2026-11-29 — La remise automatique accusait un AUTRE message que celui qu'elle venait de livrer (#21006)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-8n0de8` · **Issue** : #21006

Suivi ouvert par l'audit adversarial de #20978, instruit dans le même cycle que
#21008. L'issue demandait d'**instruire** deux émetteurs, pas de les convertir —
et l'instruction a réfuté la prémisse sur laquelle l'issue en exonérait un.

## Ce que l'instruction a rendu, émetteur par émetteur

| question de #21006 | `ConversationHandler._resyncReadStatusToSocket` | `autoDeliverToOnlineRecipients` |
|---|---|---|
| 1. ce que son écriture fige | **rien** — il n'écrit pas. La question est *vide*, pas répondue oui | TOUT le préfixe (forme FENÊTRE), et son agrégat ne le décrit pas |
| 2. verdict de préférence | **aucun, et il a raison** : le payload nomme le REJOIGNANT, qui n'a rien acquitté | même valeur, même cache — **mesuré** (`getPreferencesForUsers` et `shouldShowReadReceipts` descendent tous deux à `loadPrivacyPreferencesCached`) |
| 3. audience | **UNE socket** — rien à lire, donc rien à épeler | épelle `PARTICIPATION_VIVANTE` mot pour mot |
| 4. deux identités | correctes, documentées sur place | correctes |
| 5. ce qu'une conversion perdrait | **tout ce qui le rend juste** | moins qu'on ne croit : l'audience est déjà lue sous la loi, donc passable en `participants` |

**Verdicts : une divergence écrite, une conversion.**

## Le défaut que l'instruction a trouvé — et que l'issue déclarait absent

L'issue affirmait d'`autoDeliverToOnlineRecipients` :

> son agrégat EST le message qui vient d'arriver, donc il décrit exactement ce
> que son écriture a figé. Rien ne presse.

**Les deux moitiés sont fausses, et pas du même défaut.**

`getLatestMessageSummary(conversationId)` ne reçoit **pas** `message.id`. Il lit
le DERNIER message non supprimé du fil :

```ts
prisma.message.findFirst({
  where: withoutCaptureNotices({ conversationId, deletedAt: null }),
  orderBy: { createdAt: 'desc' },   // ← le DERNIER du FIL
})
```

Deux messages A puis B envoyés dans la même fenêtre d'une conversation active :
l'éventail de **A** gèle la remise de A, puis sert un résumé qui nomme **B**.
Les clients appliquent le résumé PAR message (`findCachedThreadMessage(…,
summary.messageId)` côté web) : **la coche de A n'avance jamais** par cet accusé.
C'est le symptôme de #20978 par une cause DIFFÉRENTE — là un agrégat pour un
LOT, ici un agrégat pour un AUTRE message.

Et l'écriture est la forme FENÊTRE (`markMessagesAsReceived(id, conversation,
message.id)` sans `options`), donc elle ne fige pas ce message-là non plus :
elle avance un curseur sur tout le préfixe.

> **Une exonération est une affirmation, et c'est celle que personne ne
> revérifie** — elle dispense justement de regarder. Celle-ci était
> vraisemblable, vraie du cas nominal (un seul message en vol), fausse dès qu'il
> y en a deux, et vérifiable en UNE ouverture : le producteur du résumé ne reçoit
> pas l'id du message. Même famille que la leçon 261, appliquée à une exonération
> au lieu d'une énumération.

## La décision : déclarer MOINS que ce que l'écriture a figé

La table de `ReadStatusBroadcastArgs.messageIds` accorde à `received` **sans**
périmètre le repli agrégé, au motif que « servir les seuls ids rapportés
décrirait MOINS que ce que l'appel a figé ». Vrai, et insuffisant :

| ce qu'on déclare | ce que ça décrit | pour le lecteur |
|---|---|---|
| rien (agrégat) — AVANT | le DERNIER message du fil | la coche du message livré n'avance pas sous concurrence |
| `messageIds: [message.id]` — APRÈS | **moins** que l'écriture : un message d'un préfixe | la coche du message livré avance ; les plus anciens du préfixe ont déjà reçu la leur par leur propre éventail |
| le préfixe entier | exactement l'écriture | N accusés par message envoyé — inacceptable sur ce chemin |

> **Le motif du repli agrégé suppose que l'agrégat décrit AU MOINS ce que l'appel
> a figé.** Quand l'agrégat nomme un message que l'appel n'a pas livré, il ne
> décrit pas *moins*, il décrit **autre chose** : le choix n'est plus entre deux
> degrés de précision mais entre deux SUJETS. Le discriminant n'est donc pas la
> forme de l'écriture seule, mais le couple *(forme de l'écriture, sujet de
> l'accusé)*. La question à poser à un appelant de `received` : **de quoi mon
> accusé parle-t-il — du fil, ou d'un message ?**

La table porte cette troisième case, avec sa raison, là où un lecteur attendrait
l'inverse.

## Ce que le lot garde, et qui n'est pas un second verdict

La lecture GROUPÉE de préférence reste. Elle répond à « qui peut être NOMMÉ ? » —
elle choisit l'acteur parmi N destinataires, et sans elle un acteur en opt-out
tairait un accusé qu'un autre destinataire aurait autorisé. L'unité répond à
« l'accusé de CET acteur peut-il partir ? ». **Deux questions, deux lectures, un
seul VERROU** — et la seconde est servie par le cache déjà chaud de la première
(#21008, livré le même jour).

C'est la différence avec #20978, qui avait RETIRÉ un doublon : là les deux
lectures rendaient le même verdict sur le même sujet.

## Le cliquet a imposé la forme du lot, pour la seconde fois du cycle

`MessageHandler.ts` est hors budget (2 269 lignes) et la règle 3 interdit qu'il
GROSSISSE. Le lot y ajoutait 37 lignes de décision écrite : il en sort une
**extraction**. `socketio/autoDeliveryReceipt.ts` (257 lignes) porte la remise
automatique et les deux helpers d'identité qui ne servaient qu'à elle — mesuré :
quatre sites d'appel, tous dans cette fonction.

**`MessageHandler.ts` rend 133 lignes en livrant une feature** (2 269 → 2 136).

### Et le témoin dédié EXISTAIT — c'est mon relevé qui l'a caché

Le module a d'abord reçu un fichier de témoins NEUF, au motif qu'« un témoin de
ce chemin était impossible à écrire sans construire tout le handler ». Faux :
`src/__tests__/unit/handlers/MessageHandler.autoDeliver.test.ts` existe depuis
longtemps — 473 lignes, assertions sur les rooms, la charge, les deux identités
et **le chemin ANONYME en entier**.

Pourquoi je ne l'ai pas vu : mon relevé était
`grep -rln autoDeliverToOnlineRecipients src --include=*.ts | head`, et sa
sortie faisait **exactement dix lignes**. `head` a tronqué la liste juste avant
ce fichier.

> **Un `| head` sur un relevé d'exhaustivité transforme une mesure en
> échantillon, et il le fait sans le dire.** La sortie tronquée est
> indistinguable d'une sortie complète — elle n'a ni marqueur, ni avertissement,
> ni reste. Le prix ici : un fichier de témoins JUMEAU du fichier dédié, écrit
> et prêt à diverger. Il est supprimé ; ses trois témoins distinctifs sont
> FOLDÉS dans le fichier dédié, qui reste l'unique maison de cette unité.

L'extraction garde sa valeur — `MessageHandler.ts` décroît et la responsabilité
a un nom — mais pas l'argument qui la justifiait côté témoins.

## Le compte des émetteurs est passé d'une PHRASE à un CLIQUET

Trois doc-comments successifs ont écrit ce compte, et il a été faux les trois
fois : « le cinquième émetteur » (réfuté par l'audit de #20978), puis « deux
restent dehors » avec une exonération fausse, puis périmé par ce lot même.

`socketio/__tests__/read-status-emitter-convergence.test.ts` le tient. Il porte
`DIVERGENCES_DECIDEES` — **pas** un inventaire de dette : la liste des sites dont
la conversion a été INSTRUITE et jugée net-négative, chacun devant porter son
motif ÉCRIT sur son site (le témoin le vérifie). La distinction est celle du
dépôt entre `DELIBERATELY_WIDE` et `MEASURED_NOT_INSTRUCTED`.

Ses angles morts sont NOMMÉS sur lui : un nom d'événement obtenu autrement
(variable, carte, littéral) lui échappe (règle du cycle 105) ; il ne juge pas la
charge ; et il ne fige pas le nombre de sites d'APPEL de l'unité — ce nombre
monte quand la convergence progresse, donc le figer travaillerait contre elle.

### Un balayage textuel ne distingue pas un appel de sa NÉCROLOGIE

Première rédaction du témoin : `expect(source).not.toContain('getLatestMessageSummary')`
— rouge sur **le commentaire qui explique pourquoi l'appel est parti**. Le remède
est de resserrer sur l'APPEL (`readStatusService.getLatestMessageSummary`), jamais
de relâcher : un témoin relâché aurait laissé le retour de l'appel passer avec le
commentaire.

## Le double partiel, troisième exemplaire du cycle

Le harnais de `MessageHandler.test.ts` double `readStatusService` **sans**
`getConversationReadStatuses`. Sous ce double, `broadcastReadStatus` retombe sur
l'agrégat : **le harnais DÉSACTIVAIT le correctif**, et ses témoins restaient
verts en attestant la forme qu'on venait de retirer.

> **Un double partiel ne cache pas seulement un bug : il peut désactiver un
> CORRECTIF.** Et ses deux témoins négatifs (« rien n'est diffusé ») devenaient
> VACUEUX — ils nommaient une méthode que plus rien n'appelle, donc ils
> passaient sans rien garder. Les quatre assertions suivent désormais la
> résolution PAR MESSAGE.

C'est le même organe que #21025 (ouvert quelques heures plus tôt sur le harnais
socketio, pour `shouldShowReadReceipts`), dans un second harnais. Les deux sont
du même lot que ce que le `CLAUDE.md` de la passerelle décrit sous « Un double
PARTIEL d'un module perd en silence tout ce que le module GAGNE ».

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `unit/handlers/MessageHandler.autoDeliver.test.ts` | **17 verts** (14 d'avant + 3 neufs), les 3 neufs prouvés ROUGES avant |
| `read-status-emitter-convergence.test.ts` (neuf) | **4 verts**, 3 mutations prouvées |
| `MessageHandler.test.ts` + 68 suites socketio | **1 708 verts** |
| les deux cliquets de taille | **verts**, dette de production en BAISSE de 132 lignes |

Mutations prouvées :

| mutation | ce qui tombe |
|---|---|
| retirer `messageIds: [message.id]` (retour à l'agrégat) | « nomme le message remis, pas le DERNIER du fil » + « résout par message » |
| le motif disparaît du site de la divergence | « chaque divergence porte son motif ÉCRIT » |
| un émetteur manuscrit revient dans le handler | « aucun émetteur hors de l'unité » + « la remise passe par l'unité » |
| le site cesse d'appeler l'unité | « la remise automatique passe par l'unité » |

### Les trois témoins qui passaient DÉJÀ, et pourquoi ils comptent autant

Les deux identités de l'acteur, l'audience non relue, et « rien d'autre ne part à
côté » étaient verts **avant** la conversion. Ce sont eux qui prouvent qu'une
conversion n'a rien emporté au passage — « les témoins qui PASSENT déjà avant la
bascule valent autant que ceux qui échouent » (§ cycle 86-ter du `CLAUDE.md`).

Le troisième répond à la question de la leçon 275, portée d'une garde de
confidentialité à une conversion : **que transporte l'unité À CÔTÉ de ce que je
viens de lui confier ?** Mesuré en lisant son corps : `conversation:unread-updated`
vit derrière `actorReadSync`, qui n'existe que pour un `read`. Sur un `received`,
rien d'autre ne part.


## Le troisième double partiel, et c'est la CI qui l'a trouvé

Un **troisième** harnais doublait `privacyPreferencesService` sans
`shouldShowReadReceipts` : `src/__tests__/unit/handlers/MessageHandler.autoDeliver.test.ts`.
Sous le code converti, ses **neuf** témoins du chemin anonyme levaient un
`TypeError` — et c'est la CI qui l'a rendu, pas mon balayage local.

**Pourquoi mon balayage ne pouvait pas le voir** : j'avais mesuré
`src/socketio`, `src/services/messaging`, `src/routes/conversations` et
`src/__tests__/unit/services/preferences` — 283 suites, 4 196 témoins verts. La
CI, elle, répartit la suite gateway ENTIÈRE sur trois tranches, et ce fichier
vit sous `src/__tests__/unit/handlers`.

> **Un compte est une affirmation, et sa PORTÉE en est une aussi** (le
> `CLAUDE.md` racine le dit du compte des rouges de conteneur). « 283 suites
> vertes » était vrai ; « l'arbre est vert » ne l'était pas, et seule la seconde
> phrase autorise à fusionner. Le remède n'est pas un chiffre plus gros : c'est
> de faire tourner la MÊME portée que le gate qui tranche.

Les trois harnais partagent une cause unique, et le lot la ferme là où il
passe : `getPreferencesForUsers` répond à « qui peut être nommé », l'unité
partagée lit `shouldShowReadReceipts`, et un double qui ne porte que la première
**désactive le verrou en restant vert**. Le double est PROLONGÉ (les deux
méthodes partagent la même surcharge), plus `getConversationReadStatuses` — sans
quoi l'unité retombe sur l'agrégat et le harnais annule le correctif. Le jumeau
du harnais socketio reste **#21025**.
