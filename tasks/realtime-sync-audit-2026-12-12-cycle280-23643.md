# Cycle 280 — une audience illisible n'est pas une audience vide (#23643)

## Le relevé, et son tri

Le cycle a commencé par POURSUIVRE le relevé que #23587 avait ouvert sans le
trier : les `catch` de `src/services`, `src/socketio` et `src/routes` dont le
corps rend une valeur VIDE plausible. **142 sites**, dont **54** dans une
fonction ou un fichier dont le nom évoque une audience, un destinataire ou une
diffusion.

### Le discriminant a fallu l'AFFINER

#23587 posait UNE question — « ce vide décide-t-il de qui reçoit quelque
chose ? ». Juste, et insuffisante pour ORDONNER 54 sites. Il en faut trois :

1. ce vide décide-t-il de qui reçoit quelque chose ?
2. peut-il désigner **QUELQU'UN D'AUTRE**, ou seulement PERDRE des
   destinataires ?
3. la perte est-elle **RATTRAPABLE** — une lecture ultérieure, un
   rafraîchissement, un rejeu la réparent-ils ?

> **Méprise > perte irrattrapable > perte rattrapable.**

### Cinq sites ouverts et lus, et le résultat est en partie NÉGATIF

| site | verdict |
|---|---|
| `readCommunityDeletedAudience` | **à corriger — perte IRRATTRAPABLE** |
| `socialEmissionCore#cachedAudience` | perte rattrapable, et **la panne n'est PAS mise en cache** (le `catch` ne pose pas l'entrée) ; manque sa raison écrite |
| `separatedCompanionSpectators` | **conforme** — raison écrite, polarité fail-closed |
| `MessageHandler#_resolveMentionUserIds` | perte rattrapable, intention DITE (`mentions skipped`) |
| `conversationUnreadBadge#conversationUnreadOf` | **conforme** — raison écrite |

**Aucun des quatre derniers n'approche la gravité de #23587.** Dire cela est le
résultat du cycle autant que le correctif : une famille qui a produit quatre
défauts en deux jours n'en produit pas un cinquième à la demande. Les 49 sites
non ouverts restent une dette NOMMÉE dans #23643.

## Le défaut corrigé

`readCommunityDeletedAudience` rendait `[]` sur un `catch`, indiscernable du
`[]` légitime d'une communauté déjà inactive — et
`scheduleCommunityDeletedBroadcast` s'arrête net sur une audience vide, donc la
diffusion `community:deleted` **n'atteignait personne**.

Ce qui distingue cette perte : **elle ne se rattrape jamais.** Le site le dit
lui-même (« #19590 — l'audience se lit AVANT : la transaction efface les
appartenances ») et la transaction fait un `deleteMany` **DUR** sur
`communityMember`. Après elle, il n'y a plus rien à relire : un rejeu rendrait
une audience vide qui aurait l'air d'un succès.

## Les trois arbitrages, écrits sur le site

- **On ne REFUSE pas la suppression.** L'événement est une commodité de
  vivacité ; un membre qui ne le reçoit pas garde une entrée fantôme jusqu'à sa
  prochaine lecture, qui est AUTORITATIVE. Bloquer un geste explicite et
  légitime pour un accroc de lecture étranger serait disproportionné.
- **On ne RÉESSAIE pas la lecture.** Un réessai sur une panne inconnue double la
  latence d'un chemin destructeur sans borner l'issue — et ferait deux
  mécanismes pour une seule propriété (#23409).
- **Le créateur est le seul destinataire qu'on nomme SANS lecture** : les deux
  appelants l'ont déjà en main pour leur contrôle d'autorisation. Le servir
  répare ses AUTRES appareils, qui garderaient le fantôme comme les membres. Ce
  n'est pas tout ce qu'on voudrait ; c'est tout ce qu'on sait.

Les deux sites sont traités pareil, et l'asymétrie est écrite : sur la
DÉSACTIVATION administrative la perte serait techniquement rattrapable (les
lignes `communityMember` survivent, seul le filtre `isActive` de la communauté
les cache à ce lecteur), mais le repli ne coûte rien et évite une seconde règle
pour la même question.

## Témoins

`community-deleted-broadcast.test.ts` (13) — quatre neufs, et quatre
réécritures : l'un des témoins d'origine attestait littéralement le vide
(« rend une audience vide quand la lecture échoue »), et la seconde moitié de
son titre reste vraie, portée par le nouveau. **Rouges d'abord** : 5 des 13 sous
la forme d'avant.

## Gates

- `npx tsc --noEmit` : 0.
- 15 suites du périmètre relevé par CONTENU : 227 verts.
- 253 suites `communit|admin` : 4 367 verts.
- Le jeu nommé cliquets / balayages / gardes : voir le commentaire de clôture.

## Ce qui reste ouvert

Les membres perdent toujours l'événement quand la lecture tombe. La vraie
réparation est une loi CLIENT — une communauté fantôme se guérit à la première
lecture qui la refuse — et elle n'appartient pas à ce lot.
