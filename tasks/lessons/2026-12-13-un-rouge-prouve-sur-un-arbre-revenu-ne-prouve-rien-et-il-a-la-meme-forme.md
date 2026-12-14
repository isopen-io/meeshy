## Un ROUGE prouvé sur un arbre REVENU ne prouve rien — et il a exactement la même forme qu'un rouge juste (2026-12-13, #19404)

**Date** : 2026-12-13 · **Lot** : #19404 (cycle 297) · **Mesuré** : deux fois dans la même session.

### Ce qui s'est passé

Le dépôt exige de **prouver le ROUGE** : une garde se livre en montrant qu'elle
tombe sous la mutation qu'elle nomme. La boucle employée était :

```bash
python3 - <<'PY'   # muter la production
...
PY
run                                        # lancer la suite, lire les ✕
git checkout -- services/gateway/src/routes/messages-writes.ts   # « revenir »
```

`git checkout --` ne revient pas à l'arbre d'AVANT LA MUTATION : il revient au
dernier commit. Le correctif de production n'étant pas encore committé, **la
première itération l'a effacé** — et les deux mutations suivantes se sont jouées
sur le fichier NU, celui qui porte le défaut.

Elles ont rendu des ✕. Les bons noms de témoins, le bon compte, la bonne mise en
page. Rien dans la sortie ne disait qu'elles jugeaient un autre arbre que celui
qu'elles prétendaient juger.

Puis le même geste a recommencé, sur le fichier de TEST cette fois : un
`git checkout --` de fin de boucle a effacé les cent cinquante lignes de témoins
neufs, qu'il a fallu réécrire en entier.

### Pourquoi c'est la forme la plus coûteuse

Un rouge est censé être la preuve. Celui-ci est **un rouge qui atteste la
mutation qu'on n'a pas faite** :

| ce qu'on croit prouver | ce qui est prouvé |
|---|---|
| « sous cette mutation, mon témoin tombe » | « sur l'arbre d'origine, mon témoin tombe » |

La seconde phrase est vraie, utile, et **ne dit rien du témoin**. Elle redit que
le défaut existait — ce qu'on savait déjà en ouvrant l'issue.

> Le dépôt sait qu'**une suite SAUTÉE est verte** (#21126) et qu'**un témoin qui
> ne peut pas tomber n'est pas un témoin**. Ceci en est le troisième sommet :
> **un témoin qui tombe pour une raison qu'on n'a pas choisie rend un VERDICT
> D'UNE AUTRE QUESTION** — c'est la forme exacte du double d'`io` non chaînable
> du cycle 296, portée cette fois non au harnais mais au **protocole de preuve
> lui-même**.

Et la détection ne vient pas du rouge : elle est venue d'une mutation dont le
script Python a JETÉ (`StopIteration`, `AssertionError` — le texte à remplacer
n'existait plus) **pendant que la suite rendait quand même ses ✕**. Sans ce
hasard, trois mutations auraient été portées au journal comme preuves.

### La règle

1. **Le revert d'une mutation de preuve se fait depuis une COPIE, jamais depuis
   git.** `cp fichier $SCRATCH/fichier.fixed` avant la première mutation, `cp`
   en sens inverse après chacune. Git ne connaît pas l'état qu'on veut
   retrouver.
2. **Ou committer d'abord.** Un correctif committé rend `git checkout --`
   correct — et c'est la vraie raison de la doctrine « pousser le squelette dans
   les quinze minutes » (#5243) : elle ne sert pas qu'à réserver le lot, elle
   rend le revert SÛR.
3. **Un script de mutation qui jette doit arrêter la boucle.** Ici le `assert`
   a fait son travail et personne ne l'a lu, parce que la suite parlait plus
   fort juste après. Enchaîner `python3 ... && run`, jamais `python3 ... ; run`.
4. **Vérifier que la mutation a bien eu lieu avant de lire le verdict** —
   `git diff --stat` sur le fichier muté coûte une ligne et tranche.

### Ce qui a été refait

Les cinq mutations du lot ont été rejouées sur l'arbre CORRECT, avec revert par
copie, après commit du correctif. Les verdicts tiennent : écriture directe sans
garde ⇒ 4 témoins ✕ · garde redescendue sous la destruction ⇒ 1 ✕ · verdict
ignoré ⇒ 1 ✕ · quatrième écrivain qui cesse de recalculer ⇒ 1 ✕ · discriminant
aveugle ⇒ 1 ✕.
