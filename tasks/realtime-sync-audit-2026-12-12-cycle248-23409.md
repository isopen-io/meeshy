# Cycle 248 — le jeton horaire d'un avis de capture, et la preuve qui coûtait deux cents lectures

*2026-12-12, session planifiée « Agent Sama ». Suite du cycle 247, qui avait clos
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

`judge` appelait la forme UNITAIRE `readerMayReadMessage` dans sa boucle (~4
lectures) plus un `findFirst` sur l'entrée d'écran. Cinquante messages
(`CONTENT_CAPTURE_MAX_MESSAGES`) en faisaient **deux cents** — et c'est ce coût
qui faisait de ce chemin le plus cher de la famille (~4 800 lectures/minute
contre ~240 et ~360 pour ses aînés), donc la raison d'être de toute
l'arithmétique de rendu.

`readerMayReadMessages` existe pour ça, avec un témoin d'équivalence ligne à
ligne. Avec l'entrée d'écran groupée, une déclaration coûte **deux lectures de
preuve, quel qu'en soit le nombre de messages**. `judge` devient PUR, et un
filtre `announceableWithoutReading` écarte sans lecture le message de l'acteur,
le message de service et le contenu ordinaire — donc sans les faire entrer dans
la borne du `in`.

Le témoin porte sur l'INVARIANCE, pas sur un chiffre : un chiffre de lectures
dérive au premier `select` ajouté.

### Ce que le lot assume, écrit parce qu'il le change

**La portée de l'ÉCHEC.** Une levée refusait un message ; elle refuse maintenant
tous les candidats — fail-closed, sur la portée du relevé. Ce n'est pas un
élargissement arbitraire : la loi lue est la même pour tous. Et la perte est
MOINDRE en espérance — un message était perdu dès qu'une de ses quatre lectures
levait (~200p messages pour cinquante), la déclaration l'est dès qu'une des trois
lève (~150p) — plus grande en variance. Les deux régimes se rattrapent par le
rejeu que le contrat des deux clients PRESCRIT au même `captureId`, et depuis
#23402 ce rejeu ne coûte rien.

**Un bord de `probed`.** Un message non annonçable placé APRÈS la borne de
`MAX_NOTICES_PER_REPORT` n'était jamais jugé, donc ne posait pas `probed` ; il le
pose maintenant. Le bord exige dix rejeux purs plus un tel message au-delà de la
dixième place, le sens est CONSERVATEUR (un jeton de déclaration gardé sur six
par minute), et la dégradation reste monotone.

**Et le discriminant `probed` reste.** Le batching retire la raison de COÛT, pas
la raison de FOND : rendre un SONDAGE ferait du juge une lecture gratuite, et
c'est une surface d'énumération sur ce qui est éphémère et sur ce qui a été lu —
indépendante du nombre de lectures qu'elle consomme.

## Note d'exploitation — la cadence de fusion ÉVINCE les verdicts

Mesuré pendant ce cycle, et c'est #21661 vu de l'intérieur : **les cinq fusions
de la session n'ont obtenu aucun verdict CI**, chacune évinçant le run encore en
attente de la précédente (`concurrency` de `ci.yml`, `cancel-in-progress: false`
sur `dev` ⇒ GitHub ne garde qu'un run en file et annule les plus anciens). Les
PR, elles, ne tournent pas du tout : `pull_request` est gelé au niveau du dépôt,
donc le seul verdict possible est celui d'une poussée sur `dev`.

Conséquence tirée en cours de cycle : **cesser de fusionner et laisser un run
aller au bout.** Le workflow Docker, lui, a bien rendu ses verdicts — les images
web et passerelle des trois premiers lots sont construites et déployées en
staging.
