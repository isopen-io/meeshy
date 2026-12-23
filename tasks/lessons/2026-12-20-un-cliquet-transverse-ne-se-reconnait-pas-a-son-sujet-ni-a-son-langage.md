## Un cliquet transverse ne se reconnaît ni à son SUJET, ni au LANGAGE de son dossier

**Date** : 2026-12-20 · **Lot** : #25058 (cycle 317 de la routine) ·
**Coût** : un run de CI complet rendu ROUGE, et deux runs iOS sur Mac perdus avec lui.

### Ce qui s'est passé

Le lot livrait du Swift (`packages/MeeshySDK`), un script Node
(`scripts/check-grdb-enum-column-fallback.mjs`), une étape de workflow, et un
ADR dans `packages/MeeshySDK/decisions/`.

Avant de proposer la PR, j'ai joué les gardes du domaine — les trois gardes iOS
de texte, le relevé dérivé et son auto-test, et la suite `__tests__/ci/` de
`packages/shared`. J'ai **sauté** `node scripts/ci/gates-transverses.mjs`, en
raisonnant : *mon diff ne touche ni la passerelle, ni le web, ni `shared` — les
trois zones de la commande.*

La CI a rendu **rouge** sur
`services/gateway/src/__tests__/journal-one-file-per-entry-guard.test.ts` : un
fichier de `decisions/` doit commencer par `## ` et ne porter **qu'un seul**
titre `## `. Mon ADR commençait par `# ` et portait huit `##`.

### Pourquoi le raisonnement était faux

Le `CLAUDE.md` racine le dit déjà, et je l'avais lu :

> **Un cliquet transverse ne se reconnaît pas à son SUJET, donc un choix de
> gates « par domaine » ne l'atteint jamais** — aucun de leurs noms ne contient
> un mot du domaine d'un lot.

Ce que cette phrase ne disait pas encore, et que ce lot ajoute : **le piège ne
porte pas seulement sur le sujet, il porte sur le LANGAGE.** « Mon diff ne
touche pas la passerelle » était **vrai** — et sans rapport. Le cliquet qui m'a
attrapé vit sous `services/gateway/src/__tests__/`, il est écrit en TypeScript,
il tourne avec la suite de la passerelle… et il **n'inventorie aucun TypeScript** :
il parcourt les six paires `decisions.md` / `decisions/` du dépôt, qui sont du
**Markdown**, dont une que mon diff écrivait.

> Un cliquet se range par **le dossier qui l'exécute**, jamais par **le corpus
> qu'il lit**. Les deux n'ont aucune raison de coïncider, et c'est précisément
> ce qui fait de lui un cliquet transverse.

Le signal juste n'était donc pas « quel langage j'écris » mais **« quels
fichiers mon diff touche, et qui les INVENTORIE ? »** — et personne ne peut
répondre à cela de tête : c'est la raison d'être de la commande.

### La règle pour la prochaine fois

**Jouer `gates-transverses.mjs` pour les TROIS zones dès qu'un diff ajoute ou
renomme un fichier, quel qu'en soit le type** — y compris un `.md`, un `.json`,
un workflow. La question « ma zone est-elle concernée ? » n'est pas répondable
avant la commande ; elle est répondue PAR elle.

Corollaire de coût, propre aux lots iOS : sous le gel de la CI des PR, la
preuve passe par un `workflow_dispatch` qu'on ne dépense qu'une fois, après
avoir gelé l'arbre (leçon du cycle 316). **Un rouge trouvé après le dispatch ne
coûte donc pas un rouge : il coûte la volée entière**, dont deux runs iOS qui
attendaient un runner Mac depuis quarante minutes. Les cliquets transverses se
jouent AVANT le gel, avec les gardes de domaine, jamais après.

### Post-scriptum : cette leçon a elle-même rougi le cliquet

Le fichier que vous lisez a été écrit avec un titre `#` et des sections `##`, et
a fait tomber **le même cliquet**, sur l'autre paire qu'il garde
(`tasks/lessons.md` / `tasks/lessons/`). Écrire la leçon ne l'applique pas :
la relire contre son propre diff est une étape.
