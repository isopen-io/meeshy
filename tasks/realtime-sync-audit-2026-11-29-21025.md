# 2026-11-29 — Le double du harnais socketio perdait une MÉTHODE, et le drain n'émettait plus rien (#21025)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-8n0de8` · **Issue** : #21025

Quatrième exemplaire du patron « un double PARTIEL d'un module perd en silence
tout ce que le module GAGNE », et le troisième trouvé dans la seule journée du
2026-11-29. Ouvert en livrant #21008, instruit en livrant #21006, fermé ici.

## Le défaut

`message-new-parity-mocks` remplaçait `PrivacyPreferencesService` par un objet à
DEUX méthodes (`getPreferences`, `getPreferencesForUsers`). Depuis que la
diffusion des accusés passe par l'unité partagée (#20978, puis #21006), la
production appelle aussi `shouldShowReadReceipts` : le double levait un
`TypeError`, **avalé par le `catch` best-effort de l'éventail**, et le drain
n'émettait AUCUN accusé — sans qu'un seul des onze fichiers de cette famille ne
rougisse.

Un seul d'entre eux surchargeait la méthode (celui des accusés du drain) ;
`drain-history-floor` et `drain-message-liveness` faisaient courir le drain sans
elle. Aucun ne MENT sur son sujet — mais aucun ne parcourait le chemin qu'il
décrit.

> **Sa variante est la plus discrète de la famille** : le double ne perd pas un
> schéma ni un nom d'événement, il perd une MÉTHODE. Rien ne cesse de compiler,
> et l'échec vit à l'exécution, dans un chemin gardé.

## La réparation

**La vraie classe est INSTANCIÉE** (`jest.requireActual` + surcharges ciblées),
donc toute méthode ajoutée à `PrivacyPreferencesService` existe dans le double le
jour où elle est écrite. C'est la discipline que le `CLAUDE.md` de la passerelle
prescrit — « prolonger plutôt que remplacer » — et la raison pour laquelle la
réparation n'est jamais « ajouter la méthode manquante » : celle-là referme un
trou et laisse le mécanisme qui l'a creusé.

### Les onze fichiers : AUCUN verdict changé, et ce n'est pas une déception

L'issue demandait d'instruire chaque témoin qui changerait de verdict. **Aucun
n'a changé** — 147 suites, 1 963 témoins verts — et la raison est instructive :
`shouldShowReadReceipts` RÉEL descend à `getPreferences`, qui est surchargé, donc
le verdict reste le même. Le chemin, lui, n'est plus le même :

| état | comment le silence arrivait |
|---|---|
| avant #21025 | `TypeError` **avalé** par le `catch` de l'éventail |
| après la conversion seule | clé `showReadReceipts` **ABSENTE**, lue `undefined`, donc falsy |
| après ce lot | `showReadReceipts: false` **ÉCRIT** sur la surcharge |

Les trois rendent le même verdict, et un seul le DIT.

> **Un défaut de harnais se remplace par une DÉCISION de harnais, jamais par une
> coïncidence.** S'arrêter au deuxième état aurait laissé un lecteur déduire le
> silence d'une omission — et la prochaine personne à « compléter » l'objet
> aurait changé le comportement des onze fichiers sans le savoir.

## Le cliquet, et pourquoi il compare à la VRAIE CLASSE

`src/socketio/__tests__/helpers/__tests__/parity-mocks-surface.test.ts` compare
la surface du double aux méthodes publiques de `Class.prototype`.

Un inventaire de noms de méthodes écrit à la main **aurait exactement le défaut
qu'il garde** : il se périmerait au prochain ajout. La vraie classe est la seule
référence qui ne se périme pas, et un double construit depuis elle satisfait le
cliquet par CONSTRUCTION — l'égalité est une conséquence, pas une coïncidence.

Mutation prouvée : revenir au double littéral à deux méthodes fait tomber deux
témoins.

Ses trois limites sont NOMMÉES sur lui, parce qu'un cliquet dont la limite n'est
pas écrite se lit comme une garde complète : il ne juge que le double qu'il
nomme ; il compare des NOMS et non des signatures (`strictFunctionTypes: false`
les laisse passer au compilateur aussi) ; et il ne dit rien de ce qu'une méthode
RETOURNE — un double qui rend une forme fausse est la famille voisine.

## Ce que le lot NE fait pas, avec sa raison

Les deux autres doubles de ce harnais (`StatusService`, `MaintenanceService`)
restent des littéraux. Ils sont **inventoriés sur le cliquet avec le coût de
leur perte**, et le discriminant est écrit :

| double | ce que sa perte coûterait |
|---|---|
| `StatusService` | trois méthodes appelées au branchement ; une quatrième appelée depuis un chemin GARDÉ lèverait **en silence** |
| `MaintenanceService` | cinq poseurs de rappels appelés à `initialize()`, **hors `catch`** — la perte serait bruyante, donc visible |

Le second est le seul de la famille dont le défaut se verrait. C'est ce qui
distingue une dette instruite d'une exemption : l'inventaire force la question au
prochain lot, il ne la tranche pas.

## Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `parity-mocks-surface.test.ts` (neuf) | **4 verts**, mutation prouvée |
| `src/socketio/__tests__/` (les onze fichiers et leurs voisins) | **147 suites, 1 963 témoins verts** |
