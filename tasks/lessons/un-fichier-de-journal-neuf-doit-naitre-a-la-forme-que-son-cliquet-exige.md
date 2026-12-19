## Un fichier de journal neuf doit naître à la forme que son cliquet exige (cycle 230, #21498)

J'ai écrit un fichier de décision avec un titre `#` et neuf sous-titres `## `,
la forme d'un document ordinaire. Le contrat de #7711 — un fichier par entrée —
en veut une autre : **la première ligne est un titre `## `, et c'est le SEUL de
ce niveau hors bloc de code**, parce que c'est ce qui fait qu'un fichier du
dossier EST une entrée et non un hub qui recommence.

`journal-one-file-per-entry-guard.test.ts` l'a dit, mais pas où je regardais :
il vit dans la **voie de parité**, donc il est tombé au premier job de la CI, à
quarante minutes de file d'attente de la poussée — pendant que 2 718 suites de
la passerelle, la voie de parité web et les quatre gates de poids étaient verts
en local.

> **Les gardes qui tiennent la FORME des journaux ne tournent pas dans les
> suites qu'on rejoue en développant.** Un lot de code se vérifie par les
> témoins de son module ; un lot qui ajoute un DOCUMENT se vérifie par le
> cliquet de son journal, et il n'y a aucune raison de penser à lui — le
> document n'est pas du code, donc il ne ressemble pas à quelque chose qui peut
> rougir.

Ce qu'il faut faire au moment d'ajouter un fichier à un journal du dépôt
(`tasks/lessons/`, `*/decisions/`) :

```bash
cd services/gateway && npx jest src/__tests__/journal-one-file-per-entry-guard.test.ts
```

Il garde trois invariants, et le troisième est celui qui surprend :

| invariant | ce qu'il refuse |
|---|---|
| la carte ne reçoit plus d'entrée | un titre `## ` dans `decisions.md` / `lessons.md` |
| chaque lien de la carte existe | un renvoi vers un fichier absent |
| chaque fichier du dossier est UNE entrée | une première ligne qui n'est pas `## `, ou un second `## ` |

Les sous-sections s'écrivent donc en `### `, et **le lien dans la carte fait
partie du lot** : un fichier qu'aucune ligne de la carte ne nomme est
introuvable par les renvois datés que tout le dépôt emploie.
