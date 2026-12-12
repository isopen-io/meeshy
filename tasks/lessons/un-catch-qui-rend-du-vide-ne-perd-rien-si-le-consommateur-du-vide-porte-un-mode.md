## Un `catch` qui rend du VIDE ne fait perdre quelque chose que si le CONSOMMATEUR du vide n'a pas de mode qui le traite (2026-12-12, #23587)

Après avoir corrigé deux fois le même motif en un cycle — `captureNoticeAudience`
(#23478) et le nom unique de `already-noticed` (#23408) — j'ai balayé la
passerelle pour ses frères : 99 `catch` qui rendent une valeur vide plausible
(`[]`, `new Set()`, `new Map()`, `{}`, `0`) sur 1 827 fichiers. J'en ai ouvert
quatre, j'en ai trouvé un sans raison écrite — `loadMentionParticipants` —, et
j'ai ouvert une issue disant **« le message part sans AUCUNE mention »**.

**Faux.** Mesuré ensuite, en deux lignes de sonde :

```
parseMentions('salut @bob et @alice', [])  →  ['@bob', '@alice']
parseMentions('salut @Alice Dupont',  [])  →  ['@Alice']
```

`parseMentions` porte un **mode participant-agnostique explicite et délibéré**
pour la liste vide : il extrait les handles bruts, qui se résolvent ensuite en
base et passent la garde d'appartenance. Les mentions par `@handle` — le cas
dominant — **atteignent leur personne même quand la lecture tombe.** Ce qui est
perdu est la mention par NOM AFFICHÉ, et le vrai défaut résiduel est pire ET
plus étroit : `@Alice Dupont` dégrade en `@Alice`, donc peut notifier **une
autre personne** dont le username est `alice`.

### La faute de méthode, nommée

J'ai conclu de la FORME du site (`catch → []`) au SYMPTÔME, sans ouvrir le
consommateur de ce `[]`. Le dépôt nomme déjà cette faute deux fois, pour les
deux autres genres de clause :

- « **un audit qui liste des `select:` ne liste pas des fuites** » — entre la
  requête et le fil il y a un sérialiseur ;
- « **vaut aussi des `where:`** : la question n'est pas *cette clause est-elle
  la bonne ?* mais *qui AUTORISE ce que cette clause rend ?* ».

Il lui manquait la troisième : **un `catch` qui rend du vide ne dit pas ce que
le vide fait faire.** La question est *qui CONSOMME ce vide, et porte-t-il un
mode pour lui ?* — et un consommateur partagé en porte souvent un, écrit pour
une absence parfaitement LÉGITIME.

### Ce que ça change à la méthode d'un relevé

Un relevé de FORME est bon marché et rend beaucoup ; c'est sa conversion en
VERDICT qui coûte, et elle ne se fait pas en lisant le site. Avant de publier un
constat tiré d'un balayage :

1. ouvrir le CONSOMMATEUR de la valeur dégradée, pas seulement son producteur ;
2. mesurer le cas dominant par une sonde jetable, pas par lecture — deux lignes
   ont suffi ici, et elles ont renversé le constat ;
3. et si le constat est déjà publié : **corriger l'issue en tête, pas seulement
   en commentaire**, parce qu'un constat faux envoie quelqu'un réparer ce qui
   tient, et que le haut d'une issue est ce qu'on lit.

Les deux premiers lots du cycle, eux, tiennent : leur symptôme avait été mesuré
sur le consommateur (un avis « remis » avec `recipients: []`, et un jeton
réellement rendu par un verdict qui n'était pas un rejeu) avant d'être écrit.

### Corollaire, payé une heure plus tard : demander si le dépôt a DÉJÀ l'instrument

Même journée, même réflexe. J'ai voulu relever « quel événement du contrat
Socket.IO n'a ni émetteur serveur ni consommateur client ? » et j'ai écrit un
balayage : 226 événements, 16 « sans client », 53 « sans serveur ». **Les deux
listes étaient fausses** — `call:initiated` y sortait sans émetteur serveur, ce
que trois lignes de lecture suffisent à démentir — parce que mon discriminant
ne résolvait ni les cartes de constantes par client, ni les noms sans
deux-points, ni les constantes locales à un fichier Kotlin.

Le dépôt a **sept** cliquets sur cette question exacte
(`socket-event-handler-gate`, `…-emitter-gate`, `…-client-emitter-gate`,
`…-platform-parity-gate`, `socket-seq-lockstep-gate` et leurs voisins), et le
`CLAUDE.md` de `packages/shared` documente **précisément** les trois angles
morts dans lesquels je venais de tomber, chacun payé par un lot antérieur :

> « Un nom sans deux-points se cite en POSITION, jamais par la présence du mot
> […] il troquait un faux NÉGATIF contre un faux POSITIF, et c'est le pire des
> deux dans un cliquet — vert pour la mauvaise raison. »

Rien n'a été publié, et c'est le seul mérite de l'épisode : la vérification
d'un seul événement a suffi à jeter le balayage. **Avant d'écrire un
instrument, chercher celui qui existe** — et le chercher dans le `CLAUDE.md`
du paquet concerné, pas seulement dans les noms de fichiers de tests.
