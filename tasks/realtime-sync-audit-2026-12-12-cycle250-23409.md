# Cycle 250 — le jeton horaire d'un avis de capture, et la preuve qui coûtait ~250 lectures

*2026-12-12, session planifiée « Agent Sama ». Numéroté 250 et non 248 : la fusion de `dev` a révélé qu'une autre session avait déjà pris 248 (`…-2026-12-11-cycle248-23314.md`) et 249 (`…-cycle249-23474.md`) pendant que ce cycle tournait. C'est la collision d'ESPACE DE NOMS PARTAGÉ que le dépôt connaît (#5102) : un identifiant qui ne s'alloue pas collisionne, et le remède est de céder le numéro, pas de le disputer. Suite du cycle 247, qui avait clos
la classe des budgets idempotents (#23404, #23405) et sa famille voisine (#23406).*

## Ce que le cycle a livré

| # | lot | sort |
|---|---|---|
| #23406 | un avis de capture que la base a refusé d'écrire rend son jeton horaire | fusionné (PR #23467, `471427e2`) |
| #23468 | « la garde d'entrée ignore `deletedAt` » | **fermée, NON FONDÉE** — mesurée fausse le jour même |
| #23469 | l'invariant qui rend `isConversationClosed` complète est gardé | fusionné (PR #23470, `32448e6b`) |
| — | mes deux leçons rendaient `dev` rouge sur son propre format | fusionné (PR #23471, `f17abb3a`) |
| #23409 | le jeton horaire ne dépend plus du verdict de ses voisins, et la preuve est relevée une fois | ce cycle |

## Les trois choses que ce cycle a apprises, et qui valent plus que ses lots

### 1. Une garde qui ne NOMME pas un champ ne prouve pas qu'elle l'IGNORE

En arbitrant #23406, j'ai écrit — au code, au témoin, au commit et à la PR — que
l'état `sealed` est « atteignable à volonté, la garde d'entrée jugeant
`isActive`/`closedAt` sans lire `deletedAt` ». La lecture du `select` était
exacte ; la conclusion était fausse. `Conversation.deletedAt` a **un seul
écrivain**, qui le pose dans le **même `data`** qu'`isActive: false` et
`closedAt` : la garde refuse l'obsolescence sans jamais nommer le champ.

Le dépôt portait déjà la forme AVAL de cette règle — « qui AUTORISE ce que cette
clause rend ? ». Il lui manquait la forme AMONT : **« qui ÉCRIT ce champ, et avec
quoi ? »**. Les deux produisent le même symptôme, une porte déclarée ouverte qui
tient, donc un lot suivant envoyé réparer ce qui n'est pas cassé.

**Ce qui l'a attrapée n'est pas une relecture du diff.** C'est d'être allé
chiffrer l'issue de suivi que le lot venait d'ouvrir : pour écrire « ~200
lectures », il fallait ouvrir l'écrivain. *Instruire un suivi est une relecture
du lot qui l'a produit*, et le moment le moins cher pour le faire est avant que
sa PR ne fusionne.

Leçon : `tasks/lessons/2026-12-12-une-garde-qui-ne-nomme-pas-un-champ-ne-prouve-pas-qu-elle-l-ignore.md`.

### 2. Une mutation se vérifie sur la LIGNE qu'elle nomme, pas sur le fichier

Le cliquet de #23469 devait rougir sous trois mutations. La plus importante — un
SECOND écrivain de `deletedAt`, posé seul — est restée **verte**, et j'ai failli
en conclure que le cliquet était bon. `grep -c` confirmait que le fichier avait
changé ; il ne disait pas **où**. Sans `/g`, `perl -0p` avait remplacé la
première occurrence du fichier, qui était sur la ligne VOISINE — un
`conversationShareLink.updateMany`, que le balayage ignore à juste titre.

Le mode d'échec est le pire qui existe pour un témoin : **un vert**, qui ne pose
aucune question. Et le voisin n'est pas de la malchance — on choisit la cible
d'une mutation par RESSEMBLANCE, donc plus elle est bien choisie, plus son
quasi-homonyme est proche.

Leçon : `tasks/lessons/2026-12-12-une-mutation-se-verifie-sur-la-ligne-qu-elle-nomme-pas-sur-le-fichier.md`.

### 3. Un vert HÉRITÉ est une preuve qui précède ce qu'elle prouve

J'ai écrit deux fichiers dans `tasks/lessons/`, un dossier qui a une garde de
FORME, sans lancer cette garde — et `dev` est resté rouge deux fusions durant, au
**premier job de la CI** (la garde vit dans la voie de parité). Ce qui l'a rendu
invisible : les trois leçons antérieures de la même session avaient fait passer
cette garde, et ce chiffre (18 verts, cité dans le journal du cycle 247) a servi
de preuve à des fichiers **qui n'existaient pas encore**.

C'est « un compte est une AFFIRMATION : il se compte, il ne s'hérite pas »,
appliqué non à un compte mais à un VERT. La règle pratique : un vert nommé dans
un journal date de l'instant où il a été mesuré, et un fichier écrit après lui
n'est pas couvert.

## Le lot #23409

### Les deux symptômes, et lequel coûte

Le rendu posé par #23402 est gouverné par la DÉCLARATION : un jeton collecté pour
un message précis est jeté dès qu'un voisin a écrit, ou dès que la boucle
s'arrête.

1. **déclaration MIXTE** — un rejeu plus un message neuf : le seau horaire
   mesurait 3 quand l'honnête est 2. Imprécision.
2. **ÉPINGLAGE** — seau horaire à 29, un seul rejeu de deux messages déjà
   annoncés : le premier no-op prend le 30ᵉ jeton, le second demande le 31ᵉ,
   refusé, `break`, aucun rendu, le seau reste PLEIN. **La capture suivante,
   neuve et légitime, n'écrit plus aucun avis.** C'est exactement le préjudice
   que #23402 invoque pour justifier sa sévérité — la victime n'apprend pas que
   son contenu éphémère a été capturé (#9617) — resté atteignable par le rejeu
   même que ce lot existait pour absorber.

### L'argument qui a permis de retirer la portée déclaration

#23402 avait choisi la portée déclaration pour qu'UNE question — « ce rejeu
a-t-il droit d'être gratuit ? » — décide de tout, et son doc-comment objectait
que « deux allocations indépendantes laisseraient l'une ouverte quand l'autre est
fermée ».

L'objection tombe parce qu'**il n'y a toujours qu'UNE allocation** :

| seau | ce qu'il borne | portée du rendu | allocation |
|---|---|---|---|
| `MESSAGE_CAPTURE` (6/min) | les LECTURES d'une déclaration | la déclaration | `MESSAGE_CAPTURE_REPLAY`, inchangée |
| `…_NOTICES_HOURLY` (30/h) | les ÉCRITURES d'avis | le MESSAGE | **aucune, et c'est démontré** |

Le seau horaire borne les écritures : un avis écrit, ou un compte réécrit, GARDE
son jeton. Son rendu ne rend donc jamais une LECTURE gratuite, et les trente
avis par heure tiennent quoi qu'on rende. Ce qu'un rejeu pourrait rendre gratuit
est la lecture, et c'est l'autre seau qui la borne.

### Le remède de fond : la preuve ne coûte plus ce que la déclaration déclare

`judge` appelait la forme UNITAIRE `readerMayReadMessage` dans sa boucle plus un
`findFirst` sur l'entrée d'écran. Cinquante messages
(`CONTENT_CAPTURE_MAX_MESSAGES`) en faisaient **~250 lectures de base** — et
c'est ce coût qui faisait de ce chemin le plus cher de la famille, donc la raison
d'être de toute l'arithmétique de rendu.

`readerMayReadMessages` existe pour ça, avec un témoin d'équivalence ligne à
ligne. Avec l'entrée d'écran groupée, une déclaration coûte **DEUX
interrogations, quel qu'en soit le nombre de messages** — soit ~5 lectures de
base. `judge` devient PUR, et un filtre `announceableWithoutReading` écarte sans
lecture le message de l'acteur, le message de service et le contenu ordinaire —
donc sans les faire entrer dans la borne du `in`.

**Attention au compte, le premier jet s'est trompé deux fois dessus.** La loi
vaut **4** lectures pour un inscrit sans lien, **5** derrière un lien de partage
et 2 à 3 pour un invité anonyme — figées par `messageReadAccess.batch.test.ts`.
« Deux » et « trois » lectures sont faux ; deux est le nombre
d'INTERROGATIONS. Les témoins portent donc sur l'INVARIANCE, jamais sur un
chiffre.

### Ce que le lot assume, écrit parce qu'il le change

**La portée de l'ÉCHEC**, et c'est ici que l'audit adversarial a cassé deux
affirmations du premier jet. Une levée refusait un message ; elle refuse
maintenant tous les candidats — fail-closed, sur la portée du relevé.

Le jet d'origine écrivait « la perte est MOINDRE en espérance (~150p contre
~200p) » et « les deux régimes se rattrapent par le rejeu que le contrat des
clients PRESCRIT ». **Les deux sont faux, et vérifiables en une lecture :**

- l'espérance est **IDENTIQUE**. Le ~150/~200 venait d'avoir compté trois
  lectures d'un côté et quatre de l'autre ; le compte juste est le MÊME des deux
  côtés (même loi, même entrée d'écran), donc `50·q` dans les deux régimes. Seule
  la VARIANCE augmente — et sur ce chemin c'est le mauvais côté : cinquante
  victimes privées d'un coup au lieu d'une.
- **« aucun client ne rattrape » est faux AUSSI**, et il a fallu un SECOND
  passage d'audit pour le voir — le premier, et moi après lui, s'étaient arrêtés
  à la couche d'ENVOI. Il est vrai qu'iOS ne se replie sur REST que dans son
  `catch` et Android seulement sur un échec. Mais `sendContentCapture` n'a qu'UN
  appelant de production (`OutboxDispatcher+Conversation.swift`), et c'est une
  FILE dont la règle — `ContentCaptureDispatchOutcome.of`, miroir exact entre
  Swift et Kotlin — rejoue un **SUCCÈS dont la liste est incomplète**, deux fois
  (`unnoticedRetries = 2`), avec recul exponentiel, en survivant au relancement.
  Son doc-comment nomme littéralement le cas : « un message JUGÉ mais non
  annoncé ».

**Donc PAS de réessai serveur.** Un réessai avait été ajouté après le premier
audit, justifié par « rien ne rattrape » et chiffré `50·q²`. Les deux moitiés
tombent : le rattrapage existe et il est mieux formé (hors requête, persistant,
avec recul), et `50·q²` suppose l'INDÉPENDANCE des deux tentatives — or le
réessai était immédiat, sans recul, donc pour les pannes qui comptent (bascule de
primaire, épuisement du pool, requête déterministe) `P(2ᵉ | 1ᵉʳ) ≈ 1` et
l'espérance restait ≈ `50·q`. Il rééchantillonnait le même instant de la même
panne, en doublant les lectures du chemin d'échec. **Un mécanisme redondant avec
un mécanisme meilleur se retire.**

**Un bord de `probed`, et il est INERTE** — c'est l'audit qui l'a établi, après
que le premier jet l'ait décrit comme atteignable. `written` ne monte que sur
`'written' | 'tallied'`, donc des rejeux purs le laissent à zéro et la borne de
`MAX_NOTICES_PER_REPORT` ne se déclenche jamais ; et si elle se déclenche, c'est
qu'au moins dix `attempts` ont écrit, donc `every(=== 'already-noticed')` est
faux et aucun rendu n'a lieu de toute façon. La borne et le rendu sont
mutuellement exclusifs, et `probed` n'alimente rien d'autre que le rendu.

**Et le discriminant `probed` reste.** Le batching retire la raison de COÛT, pas
la raison de FOND : rendre un SONDAGE ferait du juge une lecture gratuite, et
c'est une surface d'énumération sur ce qui est éphémère et sur ce qui a été lu —
indépendante du nombre de lectures qu'elle consomme.

### 4. Un périmètre de preuve par RÉPERTOIRE ne couvre pas un changement de CONTRAT

Le lot #23409 change deux choses que seuls des DOUBLES de test portent : le type
de `ContentCaptureDeps['mayRead']` (forme unitaire → ensembliste) et la méthode
Prisma employée pour l'entrée d'écran (`findFirst` → `findMany`). J'ai prouvé le
lot sur six PÉRIMÈTRES — `src/services/messaging`, `src/socketio/utils`,
`unit/services/messaging`, `services/conversations`, `routes/conversations`,
`__tests__/security` — soit 140 suites et 2 745 témoins verts.

**Les deux suites qui portent ces doubles ne sont dans aucun des six.** Elles
vivent dans `src/socketio/handlers/__tests__/` et `src/__tests__/unit/routes/`,
et ce sont les SEULES qui prouvent que la chaîne entière écrit un avis sur
chacun des deux transports. L'audit adversarial les a lancées : **4 rouges**, et
les deux transports rendaient un ack de SUCCÈS à zéro avis.

> **Le périmètre d'un lot qui change un CONTRAT se relève sur le contrat, pas
> sur les répertoires qu'on a édités.** Ici la commande juste est
> `grep -rl "ContentCapture\|messages-capture" --include=*.test.ts src` — onze
> fichiers, dont les deux manquants.

Et `tsc` ne pouvait rien dire : `tsconfig.json` exclut `src/**/__tests__/**`, et
le cliquet #6160 **muselle `TS2322`/`TS2345`** — exactement les codes qu'un
`async () => true` rendu contre `Promise<ReadonlySet<string>>` produirait. Le
dépôt écrit déjà cette règle (« avant d'écrire *`tsc` le prouve* d'un fichier de
test, vérifier que le `tsconfig` invoqué le LIT ») et le lot a quand même mis
« `tsc --noEmit` | 0 » dans sa table de preuve.

**Le déguisement était le vrai danger.** Un `TypeError` dans la preuve était
avalé par le `catch` de `readEvidence`, donc le défaut ne se présentait pas comme
une erreur mais comme « rien à annoncer » — un ack vert et un 200. Le lot fait
désormais REMONTER les erreurs de programmation, et un témoin le garde.

## Note d'exploitation — la cadence de fusion ÉVINCE les verdicts

Mesuré pendant ce cycle, et c'est #21661 vu de l'intérieur : **les cinq fusions
de la session n'ont obtenu aucun verdict CI**, chacune évinçant le run encore en
attente de la précédente (`concurrency` de `ci.yml`, `cancel-in-progress: false`
sur `dev` ⇒ GitHub ne garde qu'un run en file et annule les plus anciens). Les
PR, elles, ne tournent pas du tout : `pull_request` est gelé au niveau du dépôt,
donc le seul verdict possible est celui d'une poussée sur `dev`.

Conséquence tirée en cours de cycle : **cesser de fusionner et laisser un run
aller au bout.** Mesuré aussitôt : ça ne suffit pas — le run retenu a été évincé
par la fusion de #23420 depuis une AUTRE branche. L'éviction est une propriété du
DÉPÔT, pas d'une session.

Et le filet censé rattraper cela ne se déclenche presque jamais : `cron:
'15 */2 * * *'` prédit ~28 déclenchements entre le 2026-12-10 et le
2026-12-12T02:30 ; **mesuré 3**. Sur les runs `CI`/`push`/`dev` que l'API rend
(23), **16 sont annulés** contre 3 succès et 2 échecs. Avec la CI de PR gelée au
niveau du dépôt, **aucun des trois canaux de verdict ne rend un verdict fiable**
— relevé, chiffré et suivi par **#23473**.

Le workflow Docker, lui, a bien rendu ses verdicts : les images web et passerelle
des trois premiers lots sont construites et déployées en staging.
