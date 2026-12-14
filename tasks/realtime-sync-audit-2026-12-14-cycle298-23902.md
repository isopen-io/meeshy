# Cycle 298 — la réouverture du rejeu de salon relit les gardes VOISINES (#23902)

**Date** : 2026-12-14 · **Branche** : `claude/exciting-planck-6zol7t` · **PR** : #23940

## Relevé de terrain, et ce qu'il a trouvé d'abord

`node scripts/ci/dev-verte.mjs` a rendu **ROUGE** sur `dev` — verdict `failure`
du 2026-12-14T05:36Z, sha `2d9c6751`, quatre jobs rouges (shared, passerelle
tranche 3/3, couverture fusionnée, Verdict CI).

**Le verdict était PÉRIMÉ de 11 commits, et rien n'avait jugé la tête.** Les deux
défauts qu'il nommait étaient déjà réparés sur `dev` :

| rouge du verdict | réparé par |
|---|---|
| `socket-event-platform-parity-gate` + `socket-payload-shape-gate` (shared) | PR #23922 (`fix-kernel-state-parity-gates-23921`) |
| `atRestDeliveryQueue` (6) + `attachment-delete-forwarded-copy` (1) | PR #23912 (`fix-offline-queue-test-drift-23911`) |

Mesuré sur la tête (`d195d8ebe`), arbre préparé (`prisma generate` +
`shared build`) : **les quatre suites passent**. Et **aucun run n'existe** pour
aucun des 11 commits — tous évincés par la cadence de fusion (#21661). La tête
de `dev` n'est donc pas rouge : elle est **non jugée**.

> C'est exactement le piège que `dev-verte.mjs` existe pour nommer, et il l'a
> nommé : « la branche a avancé de 11 commits depuis ce verdict — il ne dit rien
> d'eux ». Le premier appel, lui, disait encore « ce verdict porte sur la tête » :
> entre les deux, un `git fetch`. **Un verdict porte sur un SHA, et la question
> « de quand date mon idée de la tête ? » se pose avant de lire le verdict.**

## Le lot

`lot-libre.mjs` a fait **céder** sur #23913 (réclamée par #23914, déclarée à
06:03) et sur #23908 (#23909, 05:19) — corollaire d'asymétrie, sans négociation.
#23902 était libre.

### Le défaut

Le rejeu relit sa garde **après** avoir refermé, pour rouvrir la ligne si elle ne
s'applique plus (#21034). Cette relecture ne regardait que la garde de l'entrée
traitée : la ligne se rouvrait dès que *celle-là* cédait, pendant qu'une **autre**
garde la refusait toujours — un occupant **actif dans un fil CLOS**, ou dans le
salon d'une communauté dont il n'est pas membre.

### La prémisse de l'issue est FAUSSE, et c'est la leçon du cycle

#23902 — écrite par le cycle 298 précédent — affirme « deux gardes par ligne, qui
coexistent », et borne le défaut à « une passe, jusqu'à une heure ». **Mesuré :
le registre n'en garde qu'UNE.** Son hachage porte un champ par ligne
`Participant` (`hset(KEY, participantId, payload)`), et son doc-comment l'assume.
La seconde garde **efface** la première.

Donc : le défaut est **permanent**, pas d'une passe ; et le correctif demandé —
« relire les autres gardes **inscrites** » — est **irréalisable tel quel**, il n'y
a rien à relire. Détail :
`tasks/lessons/la-premisse-d-une-issue-est-une-affirmation-comme-les-autres.md`.

### Et la prémisse fausse avait faussé le PÉRIMÈTRE

Premier jet : seule la **réouverture** corrigée, là où l'issue place le défaut.
En relisant #23755 — **ouverte**, et dont le critère de fin EST la prémisse de
#23902 — on trouve le chemin dominant : quand la garde de l'entrée survivante ne
s'applique **jamais**, `replayOne` solde l'entrée au premier `stillRefused`
faux et laisse la ligne **ACTIVE**. La réouverture n'est jamais atteinte.
Mesuré : `{closed:0, kept:0, dropped:1}`, `isActive = true`.

La question se pose donc aux **deux** points de décision. Une issue qui borne un
défaut par une FENÊTRE désigne le chemin où la décision est différée ; celui où
elle n'est jamais prise ne ressemble à aucune fenêtre.

### La réparation

Les voisines se **dérivent de la base** (`siblingGuardsRefuse`), jamais des
entrées inscrites — seule forme possible, et strictement plus forte : elle couvre
la garde qui n'a **jamais** été inscrite. Elles se relisent **sans** `sameClosure`
ni la comparaison de communauté d'origine : ces clauses existent pour ne pas
**rejouer** une décision sur un état qui a changé, et la question posée ici est
l'inverse — *« cette ligne a-t-elle le droit d'être active aujourd'hui ? »*.
**Fail-CLOSED** : seul un refus franc rouvre.

### Un double PARTIEL a mordu, et c'est la leçon du `CLAUDE.md` qui l'a expliqué

Trois témoins de `salon-withdrawal-replay-client-race` sont passés au rouge — les
trois qui exercent la **réouverture**. Cause : leur `conversation.findFirst`
ignore le `select` et ne rendait que `communityId`, donc `conversationIsClosed`
lisait `isActive: undefined` et déclarait **close toute conversation**. Deux
doubles complétés ; la production, elle, projette les colonnes.

## ROUGE prouvé quatre fois

| mutation | ce qui tombe |
|---|---|
| la réouverture ignore les voisines (le défaut d'origine) | **3** — les deux refus et le fail-closed |
| fail-OPEN sur l'absence de preuve (`=== false` → `!== true`) | **1** — celui écrit pour elle, seul |
| les deux gardes voisines INVERSÉES | **2** — les deux refus |
| le DROP PRÉCOCE ne demande rien aux voisines | **3** — dont l'effacement de bout en bout |

Aucune mutation ne fait tomber tous les témoins : un rouge **nomme** la moitié
qui a cédé.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| témoins neufs | **10** |
| suites `conversations` + salon + unban | **152 suites / 1 825 témoins verts** |
| `gates-transverses.mjs gateway` | 3 rouges, tous dans la famille des binaires absents — verdict PARTIEL annoncé par l'outil |
| voie de parité `gateway` | **136 suites / 2 503 verts** ; 3 rouges = famille `heif-convert` documentée |
| `dev` contenue | `d195d8ebe` |

Binaires sondés : `heif-convert`, `avifenc`, `jpegtran` **ABSENTS** ; `ffmpeg`,
`redis-server` présents.

## Ce qui reste, nommé

- **#23755 reste ouverte, et sa justification de CORRECTION tombe.** Le rejeu ne
  dépend plus de l'entrée qui a survécu : il dérive les gardes de la base aux
  deux points de décision. La coexistence garderait une valeur de TRAÇABILITÉ
  (savoir quelle garde a échoué), pas de correction — à re-scoper, pas à livrer
  tel quel. Un commentaire le dit sur l'issue.
- **L'ensemble des gardes est fermé à deux**, et `siblingGuardsRefuse` le dit par
  son `if`. Une troisième garde devra y entrer, et **aucun cliquet ne l'y
  forcera** : la dette se consigne ici.
- **La tête de `dev` reste non jugée** par la CI au moment de ce lot ; le
  `schedule` de `ci.yml` rend un verdict complet toutes les deux heures.
