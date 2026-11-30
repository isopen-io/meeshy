# 2026-11-28 — Un compteur FAIL-OPEN servi comme une vérité (#20825)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` ·
**Issue** : #20825 · **Trouvé par** : l'audit adversarial de #20817

## Le défaut, et pourquoi quatre cycles de gardes ne l'ont pas vu

Les deux lois de comptage de non-lus FAIL-OPEN vers des zéros, et c'est le bon
réflexe d'AFFICHAGE — `unreadCountsCore` l'écrit : « un badge à 0 est faux, un
écran qui explose est pire ». Le problème est ce que les ÉMETTEURS en faisaient.

`conversation:unread-updated` est le SEUL signal vivant qui bouge la pastille,
et les deux clients le recopient **autoritairement** : iOS écrit
`userState.unreadCount` puis `recomputeTotalUnread()` — la pastille d'icône
d'app descend avec — et le web patche la ligne **et** efface la surcharge
optimiste. Un `findMany` tombé une fois poussait donc à chaque destinataire
« j'ai calculé : tu n'as rien de non lu, et tu n'as aucun pont », et rien ne le
répare : la liste web tourne en `staleTime: Infinity`.

**La prémisse client est MESURÉE, pas héritée de l'issue** (#20814 : « une
prémisse sur le COMPORTEMENT CLIENT se vérifie dans le client ») :

| client | la ligne qui écrit |
|---|---|
| iOS | `ConversationSyncEngine+Socket.swift:655` — `updated[idx].userState.unreadCount = effectiveUnread`, sans condition sur l'origine de la valeur |
| web | `realtime-apply.ts:277` — `patchConversation(…, { ...c, unreadCount: data.unreadCount })`, et le doc-comment du site dit « REMPLACE la ligne de liste et EFFACE l'override » |

Aucun des deux ne distingue un compteur mesuré d'un compteur de repli : ils ne
peuvent pas, le serveur ne le leur disait pas.

> **Le contrat à trois états du cycle 63 ne pouvait pas le voir.** Il distingue
> « j'ai calculé » de « je n'ai pas calculé » sur le **pont** ; l'effacement
> rentrait par la couche du **compteur**, et un entier ne peut pas dire « je ne
> sais pas ». C'est la leçon de `planOutcome.ts` — *une ignorance qui ne peut
> pas se dire devient une affirmation* — appliquée un étage plus bas que là où
> elle avait été écrite.

## La réparation : un VERDICT, et le repli d'affichage INCHANGÉ

`services/unreadVerdict.ts` déclare `{ counts, complete }` et `{ count,
complete }`, avec leurs quatre fabriques nommées (`unreadCountsMeasured`,
`unreadCountsUnproven`, …) — même raison que `bridgeComputed` /
`bridgeNotComputed` : un site qui écrit l'objet à la main peut se tromper de
polarité sans que le compilateur voie rien.

Le choix de forme est celui du dépôt, pas une invention : `LiveParticipantScan`
rend déjà `{ rows, complete }` pour une lecture bornée dont la troncature se dit
par le verdict. Et `complete: false` **transporte quand même** le repli, parce
que les deux moitiés servent deux publics en même temps — les lectures REST
veulent le repli, les émetteurs veulent le verdict. Un `null` au `catch` aurait
forcé chaque lecteur d'affichage à refabriquer le repli, donc à le refabriquer
DIFFÉREMMENT.

**Les anciens noms survivent comme PROJECTIONS déclarées**, une ligne chacune au
site unique (`computeUnreadCounts`, `readUnreadCount`, `getUnreadCount*`). Ce ne
sont pas des jumelles : elles sont dérivées mécaniquement de la loi, et leur
doc-comment dit à qui elles s'adressent — « jamais à un émetteur de
`conversation:unread-updated` ».

## Les émetteurs : QUATRE, pas trois

L'issue en nommait trois. Le balayage dérivé de l'événement en rend **quatre** :

| émetteur | ce qui partait sur un accroc base | maintenant |
|---|---|---|
| `emitUnreadCountsToRecipients` | `{0, bridge:null}` à CHAQUE destinataire | se tait |
| `broadcastReadStatus` | « tu as tout lu, lâche ton pont » à l'acteur | se tait |
| `MeeshySocketIOManager._emitUnreadCountsSnapshot` | TOUTES les conversations du lecteur, à chaque reconnexion | se tait |
| **`ConversationHandler` (sur `conversation:join`)** | `{0, bridge:null}` à l'ouverture | se tait |

**Le quatrième n'était pas dans l'issue, et il est instructif** : son `catch`
n'émet rien, donc il avait déjà la bonne posture pour une lecture qui **LÈVE**,
et la mauvaise pour une lecture qui **AVALE**. Les deux chemins se ressemblent
au point qu'un site peut tenir l'un et manquer l'autre sans que rien ne diffère
à la lecture du code.

## Et un CINQUIÈME consommateur avait INVENTÉ un substitut au verdict

`computeConversationUnreadBadge` — la pastille d'icône d'app des pushs —
défendait déjà la bonne propriété, avec son doc-comment : « une panne ne doit
pas se lire *plus rien de non lu* : on lève, l'appelant omet le badge ». Mais
elle la défendait par un **substitut** : la TAILLE de la carte.

Le substitut est juste dans un sens (une carte vide EST une panne) et **faux
dans l'autre** — le `catch` du comptage d'une conversation rend des zéros **aux
bonnes clés**, donc une carte de taille parfaite qui ne prouve rien. Et son
propre témoin **consignait l'écart** depuis #7199 : « une panne à CE niveau ne
remonte donc plus jusqu'ici (écart consigné) ».

> **Un substitut a un sens d'erreur ; un verdict n'en a pas.** Devant une garde
> qui infère une panne d'une propriété observable — une taille, un compte, une
> clé absente —, demander : *qu'est-ce qui produit cette propriété SANS la
> panne, et la panne SANS cette propriété ?* La seconde moitié est celle qu'on
> ne pose pas, et c'est celle qui tue.

## Les témoins : ce qu'ils ne pouvaient pas exercer

Le seul témoin best-effort du chemin du compteur posait
`mockRejectedValue(boom)` — **une forme que le vrai collaborateur ne peut pas
produire.** Sous un rejet, le `try` englobant abandonne et rien ne part : c'est
SÛR. La forme réelle est une promesse **RÉSOLUE** à des zéros plausibles, et
elle n'était exercée nulle part. Le témoin assertait en prime que `onError` avait
été appelé, ce qui est précisément ce qui n'arrive pas en production (l'erreur a
été avalée deux couches plus bas).

Deux témoins GELAIENT le défaut — « émet zéro pour un destinataire absent de la
table », « n'appelle pas le constructeur de pont pour un destinataire à zéro ».
Ils assertaient qu'un zéro donne `bridge: null` **sans jamais demander d'où
vient le zéro**. Ils le demandent maintenant, et leur titre le dit (« d'une
passe COMPLÈTE », « à zéro non-lu MESURÉ »).

## Le cliquet, et sa limite ÉCRITE

`unread-unproven-20825.test.ts` balaie les émetteurs de
`CONVERSATION_UNREAD_UPDATED` et exige de chacun qu'il consulte un verdict, ou
figure dans un inventaire avec sa raison (`mark-unread` POSE `unreadCount: 1`,
il ne mesure rien).

Son discriminant est **dérivé** — « qui émet cet événement ? » est une propriété
du dépôt, là où « qui appelle telle fonction ? » ne mesurerait que la popularité
d'un idiome (cycle 107, balayage JETÉ plutôt que gelé). Et la source est
**dépouillée** de ses commentaires avant d'être jugée : trois fichiers ne NOMMENT
l'événement que dans une prose (un doc-comment de room d'`AuthHandler`, deux qui
DÉLÈGUENT au fan-out). Les compter aurait fabriqué trois faux émetteurs — la
leçon de #20808, exactement.

**Ce qu'il ne prouve pas, et c'est écrit dans le fichier** : il voit la LECTURE
du verdict, jamais son OBÉISSANCE. Mesuré — retirer la garde du fan-out laisse
le balayage VERT, le nom du lecteur restant dans le fichier. L'obéissance est
tenue par les quatre témoins de comportement, un par émetteur.

## Ce que l'audit adversarial a trouvé, et qui change le lot

Verdict : **BLOQUANT**, et il avait raison sur le point qui compte — *le lot ne
fermait pas son propre défaut sur le médium voisin.*

### B1 — le zéro non prouvé partait quinze lignes plus bas, vers la MÊME room

`broadcastReadStatus` taisait `conversation:unread-updated`. Quinze lignes sous
cette garde, la copie de l'ACTEUR de `read-status:updated` partait sans
condition : `{ ...peerPayload, ...actorReadSync }`, et `actorReadSync` **EST**
`{ lastReadAt, unreadCount: measured.count }`.

iOS l'y applique par DEUX puits — `ConversationStoreSocketBridge` →
`ConversationStore.applyReadReceipt` (qui ne garde que la MONOTONIE de
`lastReadAt`, jamais le compteur) et `ConversationSyncEngine+Socket`, qui
enchaîne sur `recomputeTotalUnread()`, **c'est-à-dire la pastille d'icône
d'app**, le symptôme que l'issue met en titre. Et sa garde — `lastReadAt` ET
`unreadCount` présents — est REMPLIE dans le cas non prouvé : les deux lectures
du `Promise.all` sont indépendantes, le curseur réussit, seul le comptage tombe.

> **Une protection de VALEUR se mesure sur tout ce que la charge TRANSPORTE**
> (leçon 275). Le lot avait LU le doc-comment de `sync` — « il est étalé tel quel
> dans le payload de l'acteur, et tout champ qu'on y ajoute part sur le fil » —
> et rangé son verdict À CÔTÉ pour ne rien ajouter. Il n'avait pas posé la
> question suivante : **la valeur qui est DÉJÀ dans `sync` est-elle encore
> vraie ?**

Et le témoin du lot ne pouvait structurellement pas le voir : son harnais posait
`shouldShowReadReceipts: false`, ce qui prend la sortie anticipée de la fonction.
**Un booléen du harnais séparait le témoin du défaut.**

Réparé par UNE ligne, qui garde les DEUX canaux :
`const actorReadSync = actorRead?.unreadProven ? actorRead.sync : undefined;`.
La paire voyage ensemble ou pas du tout (iOS la garde conjointement), et
`exceptRooms` suivant la même valeur, l'acteur cesse d'être exclu de l'éventail
des pairs : il reçoit la version de pair, jamais rien.

### B2 — une PROJECTION décidait de NE PAS ÉCRIRE, et l'effet est irréversible

`POST …/receipts` (type `read`, sans rapport de messages — le chemin NOMINAL que
les trois clients envoient en fermant un fil) prenait un raccourci sur
`getUnreadCount() === 0`. Sur un zéro de repli : le curseur n'avançait pas,
`broadcastReadStatus` n'était pas appelé, la route répondait **200**
« markedCount: 0, unreadCount: 0 » — **et `markConversationNotificationsAsRead`
partait quand même**, vidant la cloche et émettant `notification:counts`.

La lecture de l'utilisateur était donc **perdue en silence**, et la pastille
remontait au prochain `GET /conversations` sans rien pour l'expliquer. Le défaut
est PRÉ-EXISTANT ; ce qui est reprochable au lot est d'avoir fabriqué
l'instrument et de l'avoir refusé au seul consommateur qui prend une décision
IRRÉVERSIBLE sur la valeur. *« Que reste-t-il de fait que ce nettoyage ne défait
pas ? »* — ici : les notifications marquées lues, et le curseur non écrit.

### B3 — le verdict GLOBAL échangeait un effacement rare contre un silence corrélé

Le premier jet rendait un verdict conjonctif : une conversation tombée taisait
l'instantané ENTIER. Or le dépôt porte lui-même les trois faits qui le rendent
net-négatif : le COMPTEUR n'est **pas borné** (toutes les conversations du
lecteur ; seule la passe de ponts est plafonnée à 30), **118 mesurées en
production** le 2026-08-26, et cet instantané est **le SEUL signal** qui remet
les pastilles d'aplomb. À 118 clés, un échec par requête à un pour mille rend
muet **un réveil sur dix** — et ces échecs sont CORRÉLÉS à la cause de la
reconnexion (élection de réplica, déploiement, bascule réseau).

Le verdict est donc PAR CLÉ (`unproven: ReadonlySet<string>`), et l'instantané
sert les prouvées en taisant les autres.

> **Un lot qui arbitre entre deux modes de panne doit instrumenter le taux de
> l'un des deux.** L'audit n'a pas pu mesurer le taux d'échec de
> `measureUnreadCounts` : son `catch` journalise et **rien ne l'agrège**. Le
> grain fin évite d'avoir à parier ; poser le compteur reste un préalable, et
> c'est un suivi (#20867).

### B4 — et le verdict CERTIFIAIT des zéros jamais comptés

La carte est pré-remplie à zéro pour chaque id demandé ; la boucle de mesure
n'itère que sur les conversations où une participation a RÉSOLU. Une conversation
demandée sans ligne résolue ne contribuait donc **aucun** verdict — et
`every(Boolean)` restait vrai. Dans l'instantané, un zéro certifié vaut
`bridge: null` : **le pont d'une conversation jamais comptée était effacé**, sous
un verdict qui disait « prouvé ». La classe de mensonge exacte que le lot ferme,
blanchie par le lot lui-même.

### B5 — douze suites avaient cessé en silence de traverser l'éventail

Le renommage a traversé une vingtaine de doubles, et **les ratés ne lèvent pas :
ils se taisent.** Un double qui ne porte plus la méthode appelée fait rendre
`undefined`, la production lit `.complete` dessus, elle LÈVE — et le `catch`
englobant du fan-out (ou celui de la jonction) absorbe. Le témoin reste VERT en
ayant cessé d'exercer ce qu'il prétend garder.

L'audit a relevé les douze fichiers dans ce cas, aucun ne prétendant garder la
pastille — donc aucun témoin vert pour la mauvaise raison *au sens strict*, mais
douze qui ne traversaient plus l'éventail. Ils sont migrés, et les `jest.fn()`
NUS reçoivent une mesure prouvée par défaut avec la raison écrite sur place.

**Et le dépôt avait déjà l'outil qui l'attrape** : `tsc -p tsconfig.test.json`
(cliquet A de #6160) a rendu **77 au lieu de 76**, sur le SEUL des douze qui soit
typé contre l'interface du fan-out plutôt que par `as any` —
`encryption-notice-fanout.test.ts`, `TS2561`, « did you mean to write
`measureUnreadCountsForParticipants` ? ». La CI l'a dit avant moi.

> **Un renommage à travers des doubles dont les ratés sont ABSORBÉS ne se prouve
> pas par des mutations nommées.** Les mutations prouvent que les gardes TIENNENT ;
> elles ne disent rien des témoins qui ont cessé d'atteindre le code. La preuve
> obligatoire est la suite COMPLÈTE, et le cliquet de types des tests est ce qui
> rend la dernière lacune visible — c'est le seul gate qui voie un double par son
> TYPE et non par son exécution.

### Et une correction RETIRÉE parce qu'elle n'atteignait aucun lecteur

L'audit classait `GET /conversations/:id` en ÉLEVÉ : son zéro de repli écrase le
badge que la socket vient de pousser juste, et son propre commentaire décrit ce
défaut au passé. Le lot a essayé d'omettre la clé — le champ est déjà
conditionnel, donc l'absence est sûre — puis l'a **mesuré INEFFICACE** :
`APIConversation.unreadCount` est `Int?`, mais `toConversation` la projette en
`unreadCount ?? 0`. L'absence rend exactement le zéro qu'on voulait éviter.

> **Un contrat qui tolère l'absence n'est pas un client qui la respecte.**
> Mesurer le DÉCODEUR ne suffit pas : il faut mesurer ce que le client FAIT du
> champ absent. Corriger ce site exige un lot iOS, donc une décision de
> contrat — reversé dans #20860 avec sa mesure, plutôt que livré à moitié.

## Preuve

| mutation | rouges |
|---|---|
| la loi : le repli se fait de nouveau passer pour une mesure | **1** |
| fan-out : la garde retirée | **2** |
| `broadcastReadStatus` : la garde de la pastille retirée | **1** |
| **B1** le médium voisin rendu à `actorRead?.sync` | **3** (0 avant) |
| instantané de reconnexion : la garde retirée | **1** |
| **B3** le verdict rendu global (`unproven` vidé) | **2** (0 avant) |
| **B4** les clés jamais mesurées retirées de `unproven` | **1** (isolation) |
| **B2** le raccourci de `receipts` rendu à `count === 0` | **1** (0 avant) |
| jonction de conversation : la garde retirée | **1** |
| pastille d'icône : **la seule moitié `complete`** retirée | **1** (isolation) |
| le dépouillement des commentaires du cliquet rendu inerte | **2** |
| **B5** le cliquet de types des tests (#6160, gate A) | **76**, son plafond EXACT — il avait rendu 77 en CI sur le seul double typé contre l'interface |
| `tsc --noEmit` (passerelle, sans pipe) | **0** |
| `gateway-file-size-budget` · `gateway-test-file-size-budget` · `route-file-size-budget` | **verts** |

**Quatre mutations étaient VERTES avant l'audit** (B1 à B4), et trois d'entre
elles portaient sur du code que ce lot venait d'écrire. C'est le quatrième cycle
de suite où la mesure la plus utile est « combien de gardes n'étaient tenues par
rien » — et le premier où la réponse inclut les gardes du lot lui-même.

**Trois gates de TAILLE ont rendu des verdicts de forme** : `MessageHandler.ts`
(cycle 3), `MeeshySocketIOManager.test.ts` — dont le témoin d'instantané a
déménagé vers ce lot et exerce désormais la méthode de production sur un `this`
fabriqué, sans construire un manager de 8 151 lignes de suite — et
`receipts.ts`, à 999 lignes, où la clause neuve a dû entrer DANS le commentaire
existant plutôt qu'à côté.

## Ce que le lot ouvre

- **#20860, élargi par l'audit** : `GET /conversations`, la recherche ET
  `GET /conversations/:id` servent encore le repli, et la mesure du `?? 0` iOS
  montre que la réparation exige un lot CLIENT. L'inventaire complet des
  appelants de projection est dans l'issue.
- **#20867 — rien ne compte les pannes de comptage.** Le `catch` de
  `measureUnreadCounts` journalise et aucun agrégat ne le suit, donc le taux qui
  arbitre entre « se taire » et « servir le repli » n'est pas mesurable. Le grain
  par clé évite d'avoir à parier ; le compteur reste à poser.
- **Le cliquet voit la DÉCLARATION, pas seulement la lecture** : un
  `Pick<…, 'measureUnreadCount'>` ou un membre d'interface le satisfait, et son
  grain est le FICHIER — un cinquième émetteur ajouté dans un fichier déjà
  conforme n'est pas interrogé. Écrit dans le fichier du cliquet.
