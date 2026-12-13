## 2026-12-13 — Un commit de dix-sept minutes sur la branche d'une autre session est une branche VIVANTE, pas un héritage

*Mesuré en livrant #23781, qui a été livré DEUX FOIS en parallèle le même soir.*

### Le fait, daté

Une autre session commite l'accusé socket à **17:29:37Z** sur sa branche. Ma
session démarre à **17:46**. Je joue
`node scripts/ci/lot-libre.mjs 23781 --moi <ma-branche>` → **LIBRE**, et c'est
**juste** : la PR concurrente n'est ouverte qu'à **17:53:05Z**. À **18:15:06Z**
elle fusionne dans `dev`. J'apprends tout à **18:33** par une notification de
conflit. Cinq fichiers en conflit, les cinq au cœur du lot.

### Ce n'est pas un défaut d'outil : j'ai joué une forme sur deux

Le `CLAUDE.md` racine donne la commande sur **une seule ligne**, sous **deux**
formes :

```bash
node scripts/ci/lot-libre.mjs <issue> --moi <ta-branche>   # 0 tu écris · 1 tu cèdes
node scripts/ci/lot-libre.mjs <issue> --chemins <a> <b>    # + le CONTENU, délégué au relevé par chemins
```

La première interroge les **PR par numéro d'issue** — à 17:47 elle disait vrai.
La seconde interroge le **CONTENU**, c'est-à-dire les branches vivantes qui
écrivent déjà mes chemins, et elle aurait nommé la branche concurrente.

> C'est l'**asymétrie de forme** de #22200 rejouée un cran plus bas. Là-bas, de
> deux étapes du même relevé, celle qui était une commande à code de sortie a
> été jouée par les deux sessions et celle qui était en prose par une sur deux.
> Ici les deux sont des commandes, sur la même ligne du même fichier — et j'ai
> joué **la plus courte**. **Une liste de formes se lit comme une alternative ;
> c'en était une conjonction.**

### Et j'avais la preuve en main, sans la lire pour ce qu'elle était

Je n'ai pas manqué un signal faible. J'ai lancé `git log origin/dev..<sha>` et
**vu** un commit non fusionné sur la branche d'une autre session, touchant
exactement mes fichiers — puis je l'ai **repris par `cherry-pick`**.

Je l'ai lu comme du travail laissé pour moi, et deux choses rendaient cette
lecture confortable : le corps de l'issue disait que les moitiés étaient « déjà
écrites et mesurées », et la branche portait un nom voisin de celui des sessions
précédentes de la même routine.

**Le discriminant n'est pas « ce commit est-il fusionné ? » mais « quel ÂGE
a-t-il, et sa branche respire-t-elle ? »** — et la seconde moitié ne se lit pas
dans un `git log`, qui ne rend que des commits. Elle se lit dans le relevé des
branches vivantes, que je n'ai pas lancé.

La doctrine le dit déjà, mot pour mot, et je l'ai lue après coup :

> « Une session qui découvre, au relevé, qu'une branche vivante écrit déjà ses
> chemins **cède ce travail et en prend un autre** — elle ne négocie pas, ne
> fusionne pas en avance, ne double pas. »

### La règle

**Avant la première écriture, la question « ce lot est-il pris ? » se pose DEUX
fois : par ISSUE et par CHEMINS.** La première borne ce que les autres ont
*annoncé* ; la seconde, ce qu'ils ont *écrit*. Un lot annoncé nulle part et déjà
écrit est exactement le cas que la seconde existe pour attraper — et c'est le
cas NOMINAL d'une session qui vient de démarrer sur une routine, puisqu'une PR
s'ouvre à la fin du travail, pas au début.

**Corollaire, et c'est le plus coûteux** : reprendre un commit d'une autre
branche par `cherry-pick` n'est pas une façon de *continuer* un travail, c'est
une façon de le **dupliquer**. Le geste qui aurait coûté une commande en a coûté
un cycle entier de travail à trier.

### Ce qu'un `--chemins` ne sauve pas, et qu'il faut dire

La fenêtre reste ouverte entre le relevé et la poussée : la PR concurrente est
née **six minutes** après mon relevé, et aucun relevé ne voit l'avenir. La
doctrine l'écrit — elle réduit la fenêtre, elle ne supprime pas la collision.
Ce qui aurait changé ici n'est pas la fenêtre mais le **contenu** : la branche
concurrente écrivait déjà mes chemins **dix-sept minutes avant mon démarrage**.
