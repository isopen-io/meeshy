# Cycle 304 — la porte d'écriture du registre des partages en direct quitte le handler (#23983)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-0sw89w` ·
**Issue** : #23983 · **Lot précédent** : cycle 303 (#23880)

## Relevé de terrain

`node scripts/ci/dev-verte.mjs` au démarrage : **`dev` VERTE** — verdict
`success` du 2026-12-14T22:09:10Z, sha `925cb08b`, run 49405250279, **portant
sur la tête de la branche**. Aucun rouge vivant à solder.

`node scripts/ci/lot-libre.mjs 23983 --moi claude/exciting-planck-0sw89w
--chemins …` : **libre par issue ET par contenu** — une seule branche vivante
sur `origin/dev`, et elle n'écrit aucun des deux chemins. Le squelette a été
poussé avant la première ligne de logique (directive 2026-09-06, #5243).

Le lot est le premier des deux suivis que le cycle 303 a laissés (#23982 est
l'autre), et c'est le plus urgent des deux : il ne corrige pas une dette
abstraite, il **débloque** — à 998 lignes pour un plafond DUR de 1000, la
prochaine addition au handler rougissait.

## Ce qui a été extrait, et pourquoi c'est une unité

`services/gateway/src/socketio/handlers/liveLocationRegistry.ts` — la cinquième
unité du découpage de `LocationHandler`, après `liveLocationBlockCut`,
`liveLocationReplay`, `liveLocationAdmission`, `liveLocationAudience` et
`liveLocationVerbQueue`.

Elle tient **deux états** — la carte des sessions, les minuteries du terme — et
les **cinq gestes qui les écrivent** : `open`, `closeSilently`, `set`, `delete`,
`publishSessionsOf`, `expireNow`, `broadcastStopped`, `dispose`.

Le découpage ne choisit pas une tranche : **le handler portait déjà ce nom pour
elle** — « LA PORTE D'ÉCRITURE du registre (#23600) : la carte, puis le miroir
de la socket qui héberge le partage ». L'issue l'avait nommée et chiffrée avant
le lot ; il n'y avait pas d'arbitrage à prendre.

## Ce que l'extraction GAGNE, et ce n'est pas un compte de lignes

Le handler déclarait, dans le doc-comment de sa carte :

> **Elle ne s'écrit donc plus directement : `_setSession` / `_deleteSession`
> sont les deux seules portes** […] une écriture qui sauterait la porte […]
> ferait DÉRIVER le sac le jour où un champ servi la rejoint, **et une dérive de
> miroir ne rougit pas**.

Cette phrase était gardée par **rien**. Tant que la carte était un membre
d'instance, n'importe quelle méthode du handler pouvait écrire
`this.sessions.set(...)` sans faire tomber un témoin — et le doc-comment dit
lui-même que le symptôme serait silencieux.

Ici la carte est **privée** et ne sort qu'en `ReadonlyMap`
(`LiveLocationRegistry.sessions`). Ses deux lecteurs — la coupure de blocage et
le rattrapage — ne peuvent plus l'écrire, **même par inadvertance** :

> **Une propriété écrite dans un doc-comment est une intention ; la même
> propriété portée par un type est une garde.** Le découpage par responsabilité
> ne déplace pas seulement des lignes : il déplace ce qui était déclaré vers ce
> qui est vérifié, et c'est le vrai rendement du budget de taille.

`LiveLocationBlockCutDeps.sessions` est narrowé en conséquence — il était
déclaré `Map<string, S>` alors que cette unité n'en lit que les entrées (mesuré :
son seul usage est un `[...this.deps.sessions]`). Le narrowing est ici un
RESSERREMENT de garde, pas un relâchement — l'inverse exact du piège de #22161 —
parce que le type large autorisait une écriture que la porte interdit.

## Ce que le découpage ne devait PAS casser, et qui tient

| contrainte de l'issue | état |
|---|---|
| `sessions` est la SOURCE, `set` / `delete` ses deux seules portes | **renforcée** — propriété du type, plus du commentaire |
| `LiveLocationReplay` reçoit le registre en LECTURE SEULE | tenu (il le déclarait déjà `ReadonlyMap`) |
| l'horloge injectée (`this.now`) traverse | tenue — `deps.now`, et six témoins l'exercent sous `jest.useFakeTimers` |
| les cinq fins de vie restent statuées dans l'en-tête du handler | tenues, avec un § de plus qui dit où la porte est partie |

## Le témoin, et ce qu'il voit que les 28 suites ne voient pas

Les 28 suites de la famille exercent la porte **à travers les verbes** : là, une
écriture qui saute le miroir est indiscernable d'une écriture qui le republie —
c'est le « une dérive de miroir ne rougit pas » de #23600, mot pour mot. Posés
sur l'unité, les mêmes faits deviennent observables, parce que chaque geste y
rend **deux** effets et qu'on peut demander les deux.

Neuf témoins, et **six mutations prouvées rouges, une par propriété** :

| mutation | rouges |
|---|---|
| `set` n'republie pas le miroir | 2 / 9 |
| `delete` lit le `socketId` APRÈS le retrait | 2 / 9 |
| `open` sans son `closeSilently` (l'ancien terme survit à la reprise) | 1 / 9 |
| `expireNow` sans sa garde « déjà terminé » | 1 / 9 |
| `dispose` vide la carte par un `clear` au lieu de la porte | 1 / 9 |
| la projection ne filtre plus sur l'horloge | 2 / 9 |

## L'erreur du cycle, et c'est la leçon

Le premier jet du témoin composait la clé de session **à la main** —
`'conv-1:user-1'`. Trois témoins sur neuf sont tombés, et le message de l'un
d'eux était trompeur : le sac portait une session à l'ancien terme, ce qui se lit
comme « `expireNow` n'a pas republié ». Il avait republié ; simplement, il avait
écrit une **seconde entrée** sous une clé que le registre ne tenait pas.

`sessionKey` préfixe la LONGUEUR du fil (`6:conv-1:user-1`) — pour que deux
identifiants concaténés ne puissent pas collisionner.

> **Une clé composée par une fonction se DEMANDE à cette fonction, jamais
> réécrite dans un témoin.** La réécriture ne rate pas bruyamment : elle vise à
> côté de l'entrée, et le symptôme ressemble à un défaut du code sous test. Dans
> le sens inverse — un témoin qui ÉCRIT par une clé maison et LIT par la bonne —
> il serait resté vert sur une porte inerte. Mesuré ici dans le sens pénible ;
> l'autre sens est celui qui coûte.

## Preuve

| gate | résultat |
|---|---|
| `liveLocationRegistry-23983` (9 témoins) | **9 verts** |
| les six mutations nommées ci-dessus | chacune fait tomber **le ou les témoins qui la nomment** |
| suites `LocationHandler\|liveLocation\|live-location\|serial-queue\|blockCut` | **28/28 suites, 313/313 témoins verts** |
| `gateway-file-size-budget` (4 suites) | **26/26 verts**, **sans nouvelle entrée dans `DETTE_HERITEE`** |
| `LocationHandler.ts` | **998 → 870 lignes** (cible de l'issue : ≤ 900) |
| `tsc --noEmit` passerelle | vert |

## Dimensions (treize)

| dimension | état |
|---|---|
| **Maintenabilité** (11) | mûre — une responsabilité nommée sort en unité, et la propriété qui la gouvernait en commentaire devient une propriété du type ; le handler repasse sous la cible avec 130 lignes de marge |
| **Complétude** (13) | mûre pour ce lot ; le second suivi du cycle 303 reste ouvert (#23982, les deux dernières copies de la file par clé) |
| les onze autres | sans objet — aucun comportement, aucune surface, aucune route, aucune donnée, aucun contrat de fil changé. C'est un refactor : **aucun témoin de la famille n'a changé d'attente** |
