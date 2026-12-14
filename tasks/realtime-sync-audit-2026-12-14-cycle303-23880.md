# Cycle 303 — un arrêt plus court que son démarrage s'appliquait avant lui (#23880)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-58ymb7` ·
**`dev` contenue** : `c354d2473` · **Issue** : #23880

## Relevé de terrain

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` VERTE** — verdict
`success` du 2026-12-14T20:16:21Z, sha `c354d247`, run 49382721721, **portant sur
la tête**. Aucun rouge vivant à solder avant un lot.

`node scripts/ci/lot-libre.mjs 23880 --chemins …` : libre par issue ET par
contenu, sur les cinq fichiers envisagés. Le squelette (témoin rouge) a été
poussé avant la première ligne de production.

## Le défaut

`handleLiveLocationStart` franchit **six** lectures asynchrones avant
`_openSession` ; `handleLiveLocationStop` n'en franchit que **trois**. Les deux
verbes partaient chacun dans sa propre course, et **la plus courte gagnait** :
un arrêt émis APRÈS un démarrage, sur la même socket, se terminait AVANT lui et
ne fermait rien — au moment où il cherche la session, le démarrage ne l'a pas
encore ouverte.

L'ordre d'ARRIVÉE était pourtant garanti (Socket.IO délivre les événements d'une
socket dans l'ordre d'émission) ; c'est l'ordre d'**APPLICATION** qui manquait.

Mesuré, sur l'arbre de `dev` : les pairs reçoivent `stopped` **puis** `started`,
le rattrapage d'un arrivant sert l'épingle, et huit heures plus tard la minuterie
de la session orpheline annonce une fin que l'utilisateur croyait avoir demandée
tout de suite. C'est le symptôme de #23864 — le client iOS arrête par prudence
quand l'accusé du démarrage tarde au-delà de 8 s, sans attendre d'accusé.

## Le correctif, et la contrainte qui en décide la forme

Une file par clé, entrée **AVANT le premier `await`**, keyée sur la **SOCKET**.

Le critère de fin de l'issue dit « (conversation, compte) ». La clé est la
socket, et ce n'est pas un choix de granularité mais une contrainte de
mécanique :

> **Une file ne préserve l'ordre d'arrivée que si l'on y entre avant le premier
> `await`.** Le fil NORMALISÉ est le fruit d'une lecture asynchrone, et
> `normalizeConversationId` est un **cache** : le premier verbe d'un fil paie une
> lecture que le second ne paie pas. Keyer sur `(fil, compte)` ferait donc entrer
> deux verbes dans la file dans l'ordre où leurs CLÉS se résolvent — l'ordre
> s'inverserait exactement là où on prétend le garantir.

Et entre DEUX sockets il n'y a aucun ordre d'émission à préserver : la course
entre deux appareils d'un même compte est un défaut de PROPRIÉTÉ, pas d'ordre
(#23858, #23879), qu'aucune file ne corrige. Une file keyée sur le compte ferait
seulement de l'appareil le plus lent le frein de tous les autres — d'où le
quatrième témoin, qui exige que deux sockets ne s'attendent pas.

Par socket, la propriété est **strictement plus forte** que celle demandée : tout
ce qu'une socket émet s'applique dans l'ordre, fil par fil comme entre fils.

`handleSocketDisconnecting` n'entre PAS dans la file — il est synchrone à
dessein, sur la dernière fenêtre où la socket est encore dans ses rooms. Un verbe
resté dans la file après cette mort est refusé par la garde de #23885, qui relit
la socket juste avant d'ouvrir : les deux gardes se composent.

## Une cinquième copie évitée

L'idiome — « la précédente, puis la mienne ; la carte se vide d'elle-même » —
était écrit **QUATRE fois** dans `socketio/` : `ConversationViewingHandler.inOrder`,
`AfterReadDepartureTracker.inOrder`, `serializePerCall` (`call-invite-events.ts`)
et la chaîne par compte d'`emitWithSeq`. Ce lot allait écrire la cinquième, et
c'est le seuil que `undoable-socket-budget.ts` a fixé pour cette famille (#23405).

`socketio/utils/serial-queue.ts` est l'unité ; les deux `inOrder` de `socketio/`
y délèguent. **Ce qui n'a pas déménagé est délibéré** : la POLITIQUE D'ERREUR
reste chez chaque appelant, et les deux divergent — l'un laisse l'échec remonter
à l'émetteur du verbe, l'autre le remet à son `onError`. La file ne garantit
qu'une chose, et c'est celle dont les quatre copies avaient besoin : **un rejet
n'empoisonne jamais la file**.

`serializePerCall` (clé = `callId`) et `emitWithSeq` (délai, dégradation, et une
chaîne qui pointe la TÂCHE et non un maillon absorbant) ne migrent pas ici :
#23982.

## L'erreur de méthode du cycle, et c'est la leçon

Le premier jet du témoin parquait le démarrage sur sa dernière lecture, puis
cédait la main avant d'émettre l'arrêt. L'inversion se produisait bien, et les
quatre témoins étaient rouges puis verts — **mais la chorégraphie masquait la
propriété que le correctif revendique.** Mesuré : sous la mutation qui enfile le
démarrage APRÈS un `await` — exactement ce que le doc-comment déclare
interdit — **les quatre témoins restaient VERTS**.

Le `settleShortVerb` intercalé rendait indiscernable l'enfilage synchrone de
l'enfilage à un tick. Le témoin prouvait donc la chorégraphie, pas l'ordre.

> **Une retenue de harnais place le défaut où l'on croit qu'il est.** Quand la
> propriété tient à un ORDRE, la faire tenir par la chorégraphie du témoin
> revient à prouver la chorégraphie. La forme juste était plus SIMPLE : émettre
> les deux verbes **dos à dos**, comme Socket.IO les livre. L'asymétrie du dépôt
> — six lectures contre trois, toutes résolues au microtask près — suffit, et
> elle EST le défaut.

Le témoin réécrit tombe sous les deux mutations : le code de `dev` nu, et
l'enfilage tardif. C'est la seconde qui comptait, et seule la version sans
ficelle la voit.

## Un défaut de plus, trouvé en refusant une décoration

Le lot enfile les TROIS verbes, et le témoin n'en couvrait que deux. Écrire le
troisième a d'abord produit une décoration : comparer la séquence
`started` / `updated` vue par les pairs **ne peut pas tomber**, parce qu'une mise
à jour qui ne trouve PAS de session franchit une lecture de plus que le
démarrage (`unknownSessionVerdict`, qui rejoue la règle du salon global et le
blocage). Mesuré : sorti de la file, le verbe laissait les cinq témoins verts.

Chercher où l'inversion coûte VRAIMENT a nommé un défaut que l'issue ne décrit
pas, et que le handler documente pourtant à l'endroit exact où il écrit la
position — *« sans ce rafraîchissement, un arrivant recevrait le point de
DÉPART, qui peut avoir des heures »* : **une mise à jour qui précède l'ouverture
de la session ne l'écrit pas.** Elle est relayée au salon, puis oubliée. Le pair
qui ouvre le fil ensuite reçoit le point de départ, jamais la position courante.

> **Deux verbes peuvent avoir le bon ORDRE d'annonce et le mauvais ordre
> d'EFFET.** La question n'est pas « qu'est-ce que les pairs ont entendu ? » mais
> **« qu'est-ce que le registre a RETENU ? »** — et c'est lui que le rattrapage
> sert. Un témoin d'ordre posé sur les annonces ne voit pas cette moitié-là.

Le témoin réécrit assert donc sur ce qu'un arrivant reçoit (Lyon, pas Paris), et
il tombe sous la seule mutation qui le nomme — sortir la mise à jour de la file.

## Le budget de taille, touché à UNE ligne

`LocationHandler.ts` était à **993** lignes pour un plafond DUR de 1000
(`gateway-file-size-budget`, plus strict que la directive de 1200). Le premier
jet, avec sa doctrine écrite sur place, l'a porté à **1060** : gate rouge.

La doctrine a déménagé dans `liveLocationVerbQueue.ts` — où elle appartient, ce
module ÉTANT la décision de clé — et le fichier est à **998** — la lecture du
contrat ci-dessus en a rendu une. C'est vert, et c'est **deux** lignes de marge,
le plafond étant `>= 1000` : **la prochaine addition devra le DÉCOUPER**, ce que la
directive demande déjà au-delà de 1000. Le candidat est nommé et chiffré dans
#23983 (la porte d'écriture du registre : `_openSession`, `_closeSession`,
`_setSession`, `_deleteSession`, `_publishSessionsOf`, `_expireSessionNow`,
`_broadcastStopped` — ~130 lignes qui ont déjà leur doc-comment de
responsabilité).

Noté parce que compter des lignes pour tenir sous un plafond est exactement la
posture que le dépôt reproche : le gate a eu raison, et la réponse n'est pas de
raboter mais de découper — dans un lot qui le dit.

## Le cliquet qui est tombé sans que le lot le vise

`gates-transverses.mjs gateway` a rendu **`ack-door-sweep`** rouge — un cliquet
transverse qui n'a aucun mot du domaine de ce lot, et que les suites de la
famille des partages ne contenaient pas. C'est exactement ce que #23775 dit d'un
cliquet transverse : *il ne se reconnaît pas à son SUJET*.

Ce qu'il voyait : la porte d'acquittement de `location:live-start` était
**rédigée à la main** (`callback?: (response:
SocketIOResponse<LocationLiveStartedEventData>) => void`), gelée à UNE entrée
parmi onze — et le lot venait de la DÉDOUBLER, le verbe public et son corps privé
la déclarant chacun.

Sa consigne règle les deux d'un coup : « une entrée EN TROP = une porte NEUVE
vient d'entrer. La réparation est de la remplacer par `AckOf<'…'>`, **jamais de
l'ajouter à l'inventaire** ». Les deux déclarations lisent désormais le contrat,
et l'entrée de `LocationHandler` **quitte l'inventaire** — il en reste dix.

> **Un cliquet d'inventaire tombe plus souvent sur un lot qui passe à côté que
> sur un lot qui le vise**, et c'est là qu'il rend son meilleur service : ce lot
> n'avait aucune raison d'ouvrir la question des portes d'acquittement, et il
> repart en ayant drainé l'une des onze.

## Un SECOND cliquet transverse, et il n'était pas dans le code

`journal-one-file-per-entry-guard` (#7711) a rendu rouge le fichier de LEÇON de
ce cycle : une entrée de `tasks/lessons/` doit commencer par son titre `## ` et
ne porter **qu'un seul** titre de ce niveau. Le fichier était écrit en `#` avec
des `##` en sous-titres.

Deux choses à en retenir. D'abord, **la CI de la voie de parité n'avait qu'un
seul rouge, et c'était celui-là** — 2 510 témoins sur 2 511. Ensuite, il
n'était pas dans le premier relevé local : ce relevé tournait pendant que
j'écrivais le fichier, donc il jugeait un arbre qui n'existait plus.

> **Un gate lancé AVANT la dernière écriture juge un arbre qui n'est plus là.**
> C'est le symétrique exact du § « UN ARTEFACT PÉRIMÉ » du `CLAUDE.md` racine :
> là c'est l'artefact qui précède l'arbre, ici c'est le VERDICT. Les deux
> rendent un rouge — ou un vert — qui ne parle pas de ce qu'on croit. Le relevé
> a été rejoué sur l'arbre fusionné, et c'est lui qui fait foi.

## Preuve

| gate | résultat |
|---|---|
| témoin #23880 sur `dev` NU (`LocationHandler.ts` à `HEAD`) | **3 rouges / 4** — l'inversion, la session survivante, la minuterie orpheline |
| témoin #23880 avec le correctif | **4 verts** |
| mutation « le démarrage s'enfile après un `await` » | **3 rouges** — la propriété centrale est gardée |
| mutations de `SerialQueue` (pas de file · maillon non absorbant · retrait sans identité · clé globale) | chacune fait tomber **le témoin qui la nomme**, et lui seul |
| suites `ConversationViewing|AfterRead|LocationHandler|liveLocation|live-location|serial-queue|viewing` | **44/44 suites, 536/536 témoins verts** |
| `gateway-file-size-budget` (4 suites) | **26/26 verts** — le fichier est à 998 |
| `ack-door-sweep` | vert, avec **une entrée de moins** |
| `node scripts/ci/gates-transverses.mjs gateway`, **arbre fusionné** | 227 cliquets, 2 034/2 047 témoins ; **verdict PARTIEL** — les trois suites restantes sont la famille documentée des binaires absents (`heif-convert`, `avifenc`, `jpegtran` ABSENTS, mesuré par la commande du `CLAUDE.md`) |
| CI `ci.yml` dispatchée sur la branche (la CI des PR est GELÉE, `vars.PR_CI_GEL`) | Gardes du dépôt · Trivy · Zones touchées · Qualité TS (bun) **verts** ; voie de parité 2 510/2 511, l'unique rouge étant le gate de journal ci-dessus |
| `tsc --noEmit` passerelle | vert |

## Dimensions (treize)

| dimension | état |
|---|---|
| **Sécurité** (1) | mûre — une coordonnée GPS vivante ne survit plus à l'arrêt qui la retire ; aucune porte d'audience n'est touchée |
| **Maintenabilité** (11) | mûre — quatre copies d'un mécanisme ramenées à une unité, chaque politique d'erreur restant chez elle, et la clé tenue par le module qui la décide |
| **Complétude** (13) | **partielle** — #23982 (les deux copies restantes), #23983 (le découpage de `LocationHandler`) |
| **Performance** (2) | sans objet mesuré — la file sérialise les verbes d'UNE socket, dont les mises à jour sont déjà séquentielles depuis un appareil (plafond 120/min) ; aucune mesure avant/après n'a été prise, et aucune n'est revendiquée |
| les neuf autres | sans objet — aucune surface, aucune route, aucune donnée, aucun contrat de fil changé |
