## `git checkout -B <branche> origin/dev` arme un `git push` VERS `dev`

**Date** : 2026-12-19 · **Lot** : #24770 · **Mesuré** : push refusé par git, pas par moi.

### Ce qui s'est passé

Le `CLAUDE.md` prescrit, quand la PR d'une branche a fusionné : *« restart la
branche sous le même nom depuis la dernière `dev` »*. La forme naturelle est :

```bash
git checkout -B claude/<ma-branche> origin/dev
```

Elle fait exactement ce qu'on lui demande — **et elle pose `origin/dev` comme
UPSTREAM de la branche.** Un `git push` nu depuis cet état ne vise plus la
branche de travail : il vise `dev`, c'est-à-dire la seule chose que les
instructions de session interdisent de pousser.

C'est `branch.autoSetupMerge` qui a refusé, pas moi :

```
won't match the local branch, see option 'simple' of branch.autoSetupMerge
```

Le garde-fou a tenu. Il n'a tenu que parce que la configuration par défaut de
git est `simple` ; sous `upstream` ou `matching`, le push partait.

### La leçon

> **Un `checkout -B` depuis une réf DISTANTE hérite de cette réf comme
> upstream.** La commande qui restaure une branche depuis `dev` est donc aussi
> celle qui arme le push interdit, et rien dans sa forme ne le dit.

Deux parades, la seconde étant la seule qui ne dépend pas d'une configuration :

1. Reposer l'upstream tout de suite :
   `git branch --set-upstream-to=origin/<ma-branche> <ma-branche>`.
2. **Pousser explicitement**, toujours :
   `git push origin HEAD:<ma-branche>`. Une destination écrite ne peut pas
   être héritée de travers.

### Ce que ça dit du contexte

Le signal d'alerte était un message du crochet de fin de session : « 32 commits
non poussés ». Ils n'étaient pas à moi — c'étaient ceux de `dev`, que mon
`checkout -B` venait d'adopter. **Un compte de commits non poussés ne dit pas
à qui ils appartiennent**, et la bonne réaction n'est pas de pousser mais de
demander *d'où viennent-ils, et où ce push irait-il ?* :

```bash
git merge-base --is-ancestor origin/<ma-branche> HEAD   # avance rapide ?
git log --format='%an' origin/<ma-branche>..HEAD | sort | uniq -c
git status -sb   # la première ligne NOMME la destination
```

La troisième commande est celle qui tranche : `## <branche>...origin/dev` est le
symptôme, lisible en une ligne, et il ne ressemble pas à un problème.
