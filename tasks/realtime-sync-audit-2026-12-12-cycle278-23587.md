# Cycle 278 — une liste de mentionnables illisible n'établit rien (#23587)

## Ce que le `catch` disait, et ce qu'il faisait

`loadMentionParticipants` enveloppait sa lecture dans un `catch` qui rend `[]`.
Un `[]` n'est pas une erreur : c'est une conversation sans membre mentionnable,
le cas nominal de l'immense majorité des messages. Le même vide disait donc deux
choses.

**La raison écrite sur le site était FAUSSE, et il faut le dire précisément.**
Depuis le 2026-12-10 (`657dcc1d9`), le doc-comment portait : « Best-effort : une
lecture en échec dégrade vers la liste vide, où seuls les `@handle` bruts restent
extractibles. Perdre les mentions par nom d'affichage vaut mieux que perdre le
message. » **L'issue #23587 affirmait qu'il n'y avait aucune raison écrite — c'est
faux, elle existait depuis deux jours.** Et la raison elle-même était fausse : le
code ne PERDAIT pas, il se trompait de personne.

## Les trois conséquences, mesurées

Mesure sur la chaîne réelle (sonde jetable, puis gelée en témoins) :

| entrée | liste LISIBLE | liste vide / illisible |
|---|---|---|
| `salut @Alice Dupont` | `['adupont']` — la bonne personne | **`['alice']`** — le membre dont le username EST `alice` |
| `salut @bob` | `['bob']` | `['bob']` |
| `salut @Éric Martin` | le bon id | `[]` (handle non-ASCII refusé) |

1. **À la création, l'échec est BLANCHI en verdict établi.** `reconciled: true`
   dit « ÉTABLI, ce message ne nomme personne », et le doc-comment de
   `reconciled` décrit exactement ce piège — « le client cache le vide
   (`staleTime: Infinity` côté web) et la mention disparaît quand même ». Il
   était ouvert une couche plus bas que là où il est écrit.

2. **À la création, la mention peut atteindre QUELQU'UN D'AUTRE.** Pas une perte
   — une MÉPRISE. Ligne `Mention`, surlignage servi à tout le fil, notification
   qui perce la sourdine, pour une personne que l'auteur n'a pas nommée. **Une
   perte se rattrape en renvoyant un message ; une méprise ne se retire pas.**

3. **À l'édition, c'est DESTRUCTEUR — et cette conséquence était hors de
   l'issue.** `replaceMessageMentions` déduit « qui est parti » de la différence
   avec l'ensemble précédent : un vide non établi fait de TOUS les mentionnés
   des partants, donc supprime leurs lignes `Mention` et vide
   `validatedMentions`.

## Ce que le module avait DÉJÀ payé deux fois

Le doc-comment de `replaceMessageMentions` raconte deux corrections de la MÊME
forme :

- côté extraction — « la route extrayait avec `extractMentions` (handles bruts
  seulement) là où la création extrait avec `extractMentionsWithParticipants` …
  Éditer un message contenant `@John Doe` DÉTRUISAIT donc la mention » ;
- côté panne — « tout écrit vit dans le chemin de succès : si l'ensemble
  précédent est illisible … elle s'abstient », et #14183 a appliqué la même
  abstention à la lecture de l'EXPÉDITEUR.

**La troisième lecture du même calcul — les MENTIONNABLES — ne l'avait pas**, et
elle rouvrait la destruction que la première avait fermée. Trois lectures, deux
abstentions.

## Le correctif

- `loadMentionParticipants` rend un verdict à DEUX états (`read` / `unreadable`)
  au lieu d'un tableau qui ne sait pas dire laquelle des deux choses il décrit.
- `computeValidatedMentions` rend `UNESTABLISHED` sur `unreadable` — distinct de
  `NOTHING`, qui dit « établi, et vide ».
- Les deux points d'entrée abstiennent : `UNRESOLVED`, rien écrit, rien conclu.

Le vide ne peut pas distinguer `@bob` (un handle) de `@Alice` (le premier mot
d'un nom d'affichage) — seule la liste le dirait, et c'est elle qui manque. Il
n'y a donc pas de dégradation sûre : il y a l'abstention.

## La JUMELLE, et pourquoi elle tenait

`agent-response-bridge.ts` a la même lecture, le même `catch` à `[]`, et le même
parseur — **et elle ne se trompe pas de personne**, pour une seule raison :
`resolveMentionedUserIds` s'arrête sur `participants.length === 0` AVANT
d'appeler le parseur. Non-fuite ACCIDENTELLE, donc piège armé : la première
personne qui retire cette garde pour « faire marcher les @handle » ouvre la
méprise. La raison est désormais écrite sur la garde et sur le `catch`, et deux
témoins la gèlent (prouvés rouges en retirant la garde).

## Ce que le lot a fait TOMBER, et ce que ça dit

Trois suites ont rougi, et aucune n'était un faux rouge :

| suite | ce qu'elle révélait |
|---|---|
| `messageMentions.test.ts` | un témoin GELAIT le défaut (« dégrade vers une liste vide … `u-alice` validé ») : réécrit, avec sur place le récit de ce qu'il attestait |
| `mentionNotificationDeadLink.test.ts` | double PARTIEL — ses lignes de participant n'ont pas de `user`, donc le chargeur JETAIT, et le `catch` déguisait le défaut du harnais en « aucun mentionnable » |
| `links-messages.harness.ts` | **`participant.findMany` n'existait pas du tout** — même mécanisme, et les témoins de mention des messages par lien passaient par le mode AGNOSTIQUE du parseur |

> **Un `catch` qui rend du vide ne cache pas seulement les défauts de la
> production : il rend verts les doubles qui mentent.** Les deux harnais
> n'étaient pas « incomplets sans conséquence » — ils exerçaient un AUTRE chemin
> que celui qu'ils nommaient, et c'est le retrait du laundering qui l'a dit.

Les deux doubles honorent maintenant leur `where` (la lecture des mentionnables
est l'une de PLUSIEURS lectures de `participant.findMany` dans ces flux) et
rendent la projection COMPLÈTE.

## Gates

- `npx tsc --noEmit` (passerelle) : 0.
- 47 suites de mention / agent / messagerie : 658 verts.
- Le jeu nommé cliquets / balayages / gardes : voir le commentaire de clôture.
- Témoins rouges d'abord : 3 des 6 du nouveau fichier, 3 des 24 du pont de
  l'agent sous la mutation de sa garde.

## Ce qui reste ouvert

L'auteur n'apprend toujours PAS que sa mention n'a pas été résolue : l'abstention
est silencieuse côté client (son propre surlignage n'apparaît pas, ce qui est le
seul signal). Le dire dans l'accusé ou l'événement est l'option 2 de l'issue,
et c'est un changement de CONTRAT touchant les trois clients — issue à part.
