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

## La fenêtre, et ce que l'audit en a corrigé

C'est le point qui fait du constat un défaut plutôt qu'une inélégance — et ma
première rédaction l'avait écrit FAUX dans les deux sens.

Ce que j'avais écrit : « jusqu'à une heure », la borne du balayage horaire qui
reprend une révocation différée. **L'audit a mesuré trois bornes différentes**,
dont aucune n'est celle-là : la socket d'un invité est coupée en **~6 min** par
le minuteur de session ; l'entrée déposée dans la file hors ligne vit **48 h** ;
une adresse SIGNÉE déjà remise vaut **6 à 7 h**, sur des routes qui n'ont aucun
`onRequest` — c'est là que le défaut était réellement atteignable, et mon témoin
de consommateur n'exerçait que l'AUTRE moitié, celle que `middleware/auth.ts`
fermait déjà à chaque requête.

Et dans l'autre sens, l'audit a trouvé **une population pour qui la divergence
n'avait AUCUNE borne**, que mon énumération des écrivains omettait : trois sites
ferment un lien sans révocation ni marque (`participant-ban-core`,
`shareLinkClosure`, `worldSeedOperations`), et le balayage n'élit jamais un lien
simplement INACTIF. Les autres invités d'un tel lien étaient servis par la room
**indéfiniment**.

> **Une énumération qui SOUS-VEND un lot est aussi fausse qu'une qui le
> survend.** J'avais nommé deux écrivains sur huit, et les trois que j'omettais
> portaient la meilleure justification du lot. La leçon 261 se lit donc dans les
> deux sens : la seconde affirmation d'une liste — « ce sont les sites où la
> règle s'applique » — peut rendre un défaut plus PETIT qu'il n'est.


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
| `shareLinkAdmission.test.ts` (la loi, ses trois états, la dérivation) | 17 verts |
| `fileReaderAdmission.deadLinks.test.ts` (la porte) | 13 verts, **6 ROUGES sur l'arbre de `dev`** |
| `attachmentReadVerdict.deadLink.test.ts` (les DEUX moitiés d'un consommateur) | 11 verts, **5 ROUGES sur `dev`** |
| `admittedAudienceProjectionApplied.test.ts` (la projection APPLIQUÉE) | 4 verts, **3 ROUGES sous la mutation que `tsc` laisse passer** |
| suites existantes de la famille, cliquets d'audience compris | 159 verts |
| voie de parité du gateway (119 suites) | verte, hors les 3 suites à binaires absents |
| `tsc-never-loaded-tests-ratchet` (lancé SEUL) | vert — il rougissait à 78/76 sur deux erreurs de MON témoin |
| suite complète du gateway (mesurée par l'audit) | 3 103 / 3 110 suites ; des 7 rouges, **6 sont les binaires absents**, le 7e était ce cliquet |

Les rouges de `dev` sont mesurés en remettant les fichiers de `dev` sous les
témoins neufs, et **les témoins de non-régression passent des DEUX côtés** —
échéance des deux populations, lien vivant, coût nul quand personne n'est entré
par lien, fail-closed de lecture.

**Le cliquet des erreurs non muettes a un piège de diagnostic**, que l'audit a
nommé : lancé DANS la suite complète, il rend un rouge différent et trompeur
(« Received: 0 »), son `beforeAll` de 150 s étant affamé par les workers
parallèles. Lancé seul, il nomme le vrai défaut.

## Ce que l'audit adversarial a changé au lot

Neuf constats, dont trois bloquants. Les six substantiels :

| # | constat | ce qu'il a changé |
|---|---|---|
| 1 | une divergence INVERSE : le REST admet, les trois chemins temps réel éjectent | `AdmissionDate` à trois états ; la marque s'ABSTIENT sur une date non LUE |
| 2 | la garde par le TYPE n'existe pas pour 2 des 4 appelants (`as Row[]`) | prose corrigée sur trois supports + un témoin dont le double APPLIQUE la projection |
| 3 | le précédent #17140 invoqué pour l'inscrit est faux (`settleBeforeLink` tranche avant) | justification retirée, #20908 élargie et commentée |
| 4 | fenêtre et population surévaluées ; le témoin atteste la moitié non atteignable | trois bornes mesurées ; la moitié SIGNÉE gardée |
| 5 | le cliquet des erreurs non muettes passe de 76 à 78 par deux erreurs de MON témoin | témoin typé (`TestRow`, double paramétré) |
| 6 | l'énumération des écrivains sous-vend le lot | la fenêtre non bornée écrite comme la meilleure justification |

Trois constats non bloquants sont consignés dans la décision : l'opérande
`guestShareLinkId` élargit aussi l'échéance chez le seul appelant qui projette
la session (7), un témoin de projection attestait une COPIE de sa propre
constante (8, remplacé par un témoin de REQUÊTE), et la thèse « la projection
fait partie de la loi » ne vaut que de deux lecteurs sur cinq (9).

> **Le constat 1 est celui qu'aucune de mes relectures n'aurait rendu**, et il
> faut dire pourquoi : j'avais ÉCRIT ce fail-closed, documenté son coût, et borné
> ce coût par une mesure — « un lien rouvert dont la marque n'a pas été levée ».
> Tout était vrai sauf la FRÉQUENCE : comme aucun `select` d'audience ne porte
> `joinedAt`, la branche que je croyais exceptionnelle était le chemin NOMINAL.
> **Une borne juste sur le MONDE peut être fausse sur le CODE, et c'est la
> projection qui tranche.**


## La SECONDE passe de l'audit, et ce qu'elle apprend sur une réparation

Verdict : non bloquant, polarité de l'abstention confirmée, et **quatre
constats neufs dont un porte sur la falsifiabilité de la réparation
elle-même** — c'est celui qui valait le plus.

**L'abstention était écrite TROIS fois, dont une par accident.** La sentinelle
`'unknown'` étant une chaîne, `new Date('unknown').getTime()` vaut `NaN` et
`NaN <= cutoff` vaut `false` : elle s'abstenait toute seule en traversant la
comparaison. Retirer les DEUX `if` explicites laissait **34 témoins verts**, et
changer la sentinelle ramenait le défaut bloquant en silence. Mes trois témoins
attrapaient un RENVERSEMENT de polarité, jamais la DISPARITION du mécanisme.

> **Un mécanisme qu'un accident de coercition implémente déjà n'a pas de
> témoin, il a une coïncidence.** Et la question qui l'attrape n'est pas « mon
> témoin tombe-t-il si j'inverse la règle ? » mais **« tombe-t-il si je RETIRE
> la règle ? »** — les deux mutations ne sont pas la même, et seule la seconde
> mesure que le code porte la règle.

Le remède est celui que le registre prescrit sous #20779 (« un court-circuit
écrit DEUX fois dont chaque couche couvrait l'autre ») : en garder UNE et la
rendre falsifiable. `AdmissionDate` est devenu une SOMME, et retirer sa branche
d'abstention **ne compile plus** (`TS2339`) — la garde est portée par le
compilateur. Mesuré dans les deux sens : retrait ⇒ `tsc` rouge ; renversement ⇒
les trois suites rouges, l'audience comprise.

**Et le piège avait seulement DÉMÉNAGÉ de la valeur vers la clé.** Discriminer
sur `'joinedAt' in participant` faisait rendre au `{ joinedAt: undefined }` d'un
`spread` anodin le fail-closed, quand l'omission rendait l'abstention — deux
formes TYPE-IDENTIQUES, aux verdicts opposés, que `tsc` ne peut pas séparer.
C'est la forme exacte du défaut que ce lot venait de fermer, un cran plus loin.
La porte lit désormais la VALEUR en égalité lâche, ce qui ferme en prime la
dépendance à un comportement de Prisma qu'aucune mesure du conteneur ne peut
trancher.

**Le quatrième : la régression bloquante n'avait de témoin à AUCUN des trois
sites où elle avait été mesurée.** Les suites de la LOI et de la PORTE la
gardaient ; l'AUDIENCE restait verte sous le renversement de polarité. Elle a
maintenant les deux témoins qui manquaient, à cinq lignes de ceux qui
existaient.

Et une recommandation de prose, suivie : l'abstention était justifiée par une
ÉNUMÉRATION des écrivains de la marque — la table sur laquelle ce lot s'était
déjà fait prendre deux fois. Elle l'est désormais par la POPULATION que la
marque vise, qui ne dépend d'aucune liste : la marque ne vise que les porteurs
sans compte, trois portes qui projettent toutes la date les tiennent, et les
octets ne partent jamais.


## Suivis ouverts

| issue | ce qu'elle porte |
|---|---|
| **#20908** (`décision-produit`, porteur) | l'inscrit entré par lien garde-t-il son accès quand le lien meurt autrement que par échéance ? Amendée de la mesure qui a retiré le précédent #17140 — il garde aujourd'hui la porte ET la fenêtre. |
| **#20907** (maintenabilité) | `withoutExpiredShareLinks` dit « échu » et lit quatre morts — renommage quand #20895 a atterri. |
| **#20919** (sécurité, complétude) | trois sites ferment un lien sans révoquer ses invités, et aucune passe du balayage n'élit un lien simplement INACTIF. Ce lot ferme leur porte de LECTURE ; leur ligne reste active et leur socket connectée. |
| **#20920** (maintenabilité) | ce que Prisma rend d'une colonne sélectionnée mais ABSENTE du document n'est pas mesuré — et une leçon du dépôt l'affirme déjà. Les trois lectures vivantes sont sûres par le CHOIX de formes insensibles, pas par la connaissance de la réponse. |

Et ce que l'audit n'a pas pu vérifier, deux passes de suite, reste vrai de ce
lot : aucune base, donc aucune mesure de la population réelle de liens en état
`(isActive: true, marque ≠ null)` ni de liens inactifs portant des invités
actifs ; aucune recette staging, aucun socket réel, aucune instance multiple —
la dérive d'horloge que `GUEST_ADMISSION_CLOCK_MARGIN_MS` existe pour couvrir
n'est pas éprouvée ; et aucun client ouvert, donc ce qu'un invité VOIT pendant
la fenêtre d'abstention n'est pas examiné. **Le défaut comme sa réparation sont
instruits et prouvés en CODE, jamais constatés en production.**
