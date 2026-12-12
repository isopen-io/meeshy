# Cycle 273 — une lecture par curseur ne dit « plus rien avant » que si sa lecture BRUTE le prouve (#22315)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-u5udmv` ·
**`dev` contenue** : `f60d9c6ab` (les cycles 268 à 272, fusionnés) ·
**Issue** : #22315

## Le défaut, revérifié avant la première ligne

`GET /conversations/:id/messages?before=…` lit `limit + 1` lignes pour MESURER
`hasMore` sans payer de `count()`. Deux passes retirent ensuite, POUR CE
LECTEUR, les éphémères échus (#7451) et les réponses qui citent un mort
(#8630) — **en mutant `messages` en place** — et `hasMore` se mesurait APRÈS :

| ligne | ce qui s'y passait |
|---|---|
| `:520` | `take: limit + 1` — la sonde est bien lue |
| `:644-680` | les deux retraits, `messages.length = 0; push(...served)` |
| `:841` | `cursorHasMore = messages.length > limit` — sur le tableau RÉDUIT |
| `:886` | `nextCursor = messages.at(-1).id` — donc `null` sur une page vidée |

Conséquences mesurées par l'audit de `279001f405` : les trois clients
s'arrêtent de remonter trop tôt, et le balayage `after` d'Android conclut
`Sweep.Complete` sur un **trou silencieux** (classe de #19114).

## Ce que la lecture a ajouté à l'issue

**1. Le critère de fin disait « `nextCursor` se publie depuis la dernière ligne
brute LUE ». Pris au mot, cela PERD une ligne.** La dernière ligne lue est la
SONDE : la publier comme curseur fait démarrer la page suivante APRÈS elle, et
personne ne la reçoit jamais. La continuation est le dernier rang de la
**FENÊTRE** (`rawRows[min(limit, rawCount) - 1]`) — la sonde borne la page
suivante, elle ne la commence pas.

**2. Un retrait fait de la PLACE à la sonde, et la coupe par POSITION la
servait.** Avec `limit = 2`, trois lignes lues et X0, X1 retirées, le tableau
réduit vaut `[X2]` : `length > limit` est faux, rien n'est coupé, et **le
client reçoit la sonde**. Puis `nextCursor` la lui resservirait — un DOUBLON.
La coupe se fait donc par APPARTENANCE à la fenêtre, la seule qui ne dépende
pas de ce que le lecteur a perdu.

**3. `isAroundMode` reste dehors**, comme avant : il construit sa fenêtre par
`id: { in: … }` et saute le `count()`. **Et `afterMode` publie `nextCursor:
null` par CONTRAT** (sa page est ascendante, son dernier rang est le plus
récent) : la rétrocompatibilité demandée ne porte donc que sur `before` et
`search`.

## La forme : un module, parce que le budget l'a exigé — et c'était mieux

Le correctif tenait d'abord dans `messages-list.ts` : **998 → 1046 lignes**,
donc hors budget, donc interdit (#4426 a rougi). La mesure, la coupe et leur
doctrine vivent maintenant dans `cursorRawWindow.ts` (73 lignes), et la route
en garde **quatre lignes**. Elle finit à **999**.

> C'est la deuxième fois dans la journée que le cliquet de budget transforme un
> commentaire en MODULE (cycle 272 l'a transformé en issue). Les deux fois, le
> résultat est meilleur que ce que j'avais écrit : une règle dans un fichier
> nommé se trouve, et se teste à part.

## Preuve

| gate | résultat |
|---|---|
| `messages-cursor-has-more-raw-read.test.ts` (neuf, route RÉELLE par `app.inject`) | **4 pass** ; **RED d'abord : 2 rouges** |
| `cursorRawWindow.test.ts` (neuf, le module) | **6 pass** |
| suites `conversations\|messages` | **217 suites / 3 039 témoins verts** |
| cliquets, balayages et gardes de la passerelle | **224 suites / 3 152 témoins verts** |
| budgets | `messages-list.ts` 998 → **999** ; module neuf 73 |
| `tsc --noEmit` | vert |

### Les trois mutations, chacune prouvée ROUGE

| mutation | ce qui tombe |
|---|---|
| `hasMore` remesuré sur le tableau réduit | **2 témoins** |
| `nextCursor` repris du dernier rang SERVI | **1 témoin** |
| la coupe refaite par POSITION (`splice(limit)`) | **1 témoin** |

## Un rouge intermédiaire qu'il ne fallait pas croire

Une recette lancée PENDANT le découpage a rendu **8 suites / 100 témoins
rouges**. C'était l'arbre dans un état transitoire (une référence laissée par
un remplacement partiel, que `tsc` nommait). Rejouée sur l'arbre fini :
**217/217**.

> Un rouge mesuré sur un arbre qu'on est en train d'éditer n'accuse rien. La
> règle du dépôt vaut dans ce sens aussi : **un rouge se confronte d'abord à
> l'ARBRE** — ici le mien, pas celui de `dev`.

## Ce que ce lot ne ferme pas

Le `Promise.all` sans instantané partagé entre le `count()` de la fenêtre et sa
lecture (`:476`), relevé par le même audit : hors de ce lot, qui ne touche pas
la première page. Il reste dans #22315 si l'on veut l'ouvrir à part.
