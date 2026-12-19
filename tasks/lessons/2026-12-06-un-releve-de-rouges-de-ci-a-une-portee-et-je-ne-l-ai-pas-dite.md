## Un relevé de rouges de CI a une PORTÉE, et la taire fait passer trois diagnostics pour sept

**Date** : 2026-12-06 · **Cycle** : 239 (#22029) · **Famille** : « un compte est
une AFFIRMATION, et sa portée en est une aussi »

### Ce que j'ai fait

`dev-verte.mjs` a ouvert le cycle sur un rouge nommant **sept** jobs :

```
jobs rouges : Gardes du dépôt, Tests · gateway · couverture fusionnée,
Tests · gateway · tranche 3/3, Tests · voie de parité (web et passerelle),
Tests · web, Verdict CI, Web · gardes navigateur (Playwright) · tranche 2
```

J'en ai diagnostiqué **trois** — `Gardes du dépôt` (cliquet de catalogue TS),
`voie de parité` (`claude-md-paths-exist-guard`), `Tests · web` — vérifié que
leurs causes avaient disparu de la tête, et écrit :

> « les trois causes distinctes ont été rejouées sur la tête, et **les trois
> avaient été réparées par des fusions** »

La phrase est vraie. **Ce qu'elle laisse croire est faux** : j'ai enchaîné sur
« dev est soignée » et je suis parti travailler. Deux des quatre jobs que je
n'avais pas ouverts étaient encore rouges, dont un **déterministe** qui bloque
la CI de toute PR du dépôt (#21879).

### Pourquoi je ne l'ai pas vu

Parce que le relevé **se lit comme s'il se résumait à ses causes**. Trois jobs
rouges par une même cause devenant un « rouge soigné », j'ai traité la liste
comme un ensemble de causes à élucider plutôt que comme un inventaire à épuiser.
Et les quatre restants avaient de bonnes excuses toutes faites : `Verdict CI` est
un agrégat (il ne dit rien de neuf), `couverture fusionnée` dépend des tranches,
`tranche 3/3` était verte sur mon arbre — **trois raisons valables de ne pas
ouvrir trois jobs, et aucune pour le quatrième**, que je n'ai simplement pas
compté.

> **Un job qu'on n'a pas ouvert n'est pas un job vert.** Le piège n'est pas de
> mal diagnostiquer : c'est de SORTIR de l'inventaire par la porte des causes.
> Dès qu'on explique un rouge par une cause, les jobs qui partagent cette cause
> disparaissent du relevé — et avec eux, l'idée qu'il restait une liste.

### Le coût réel

Zéro sur le lot : il est juste, et ses six jobs sont verts. Le coût est sur la
**confiance du rapport** — j'ai annoncé une branche saine à quelqu'un qui n'était
pas là pour vérifier, puis j'ai dû me corriger deux heures plus tard quand la
CI de ma propre PR a rendu les deux rouges que j'avais déclarés absents. Un
rapport qui se corrige tout seul coûte plus que l'absence de rapport.

Et la correction a eu un second temps, plus instructif : j'avais déclaré
`Tests · web` soigné **sur une mesure locale** (deux fichiers de témoins, 45/45
verts). Le job est resté rouge, et les issues #21984 / #22024 disent pourquoi —
la rougeur vient d'une **fuite d'état ENTRE témoins** (racine React fuitée,
store partagé). Elle est donc par construction **invisible à l'exécution d'un
sous-ensemble**.

> **Lancer deux fichiers d'un job n'est pas lancer le job**, et pour un défaut
> d'ORDRE c'est la seule chose qui ne peut pas le voir. « Ces témoins passent
> chez moi » et « ce job passe » sont deux phrases ; la première ne contient pas
> la seconde, et quand le défaut est une fuite entre témoins, elle la CONTREDIT
> sans le dire.

### La règle

1. **Un relevé de jobs rouges s'épuise job par job, pas cause par cause.** Ce
   qui se note n'est pas « j'ai trouvé 3 causes » mais « 7 jobs, voici le
   verdict de chacun » — y compris « non ouvert », qui est un verdict honnête et
   le seul qui se remarque.
2. **Avant d'écrire qu'une branche est saine, la comparer job à job** :
   `gh api .../runs/<base>/jobs` contre `.../runs/<mien>/jobs`, les deux
   filtrés sur ce qui n'est ni `success` ni `skipped`. C'est une commande, pas
   une impression — et c'est elle qui a fini par rendre le vrai tableau.
3. **Un job agrégateur (`Verdict CI`) ne se diagnostique pas, il se dérive** :
   il est rouge SI un autre l'est, donc le compter parmi les causes gonfle le
   relevé et le classer « rien de neuf » en retire deux de l'inventaire.
4. **Un rouge expliqué par une mesure LOCALE n'est expliqué que si la mesure a
   la même portée que le job.** Sinon, dire laquelle on a faite.

### Ce qui l'attrape, concrètement

```bash
# le relevé qui ne laisse pas sortir par les causes
for r in <run_base> <run_mien>; do
  echo "=== $r"; gh api repos/<o>/<d>/actions/runs/$r/jobs \
    --jq '.jobs[] | select(.conclusion!=null and .conclusion!="success" and .conclusion!="skipped") | "\(.conclusion)|\(.name)"' | sort
done
```

Puis, pour chaque rouge partagé, **confronter la LIGNE d'échec** et pas le nom du
job : `Playwright · tranche 2` était rouge des deux côtés sur une ligne
identique au caractère (donc base), quand `Traducteur · tests Python` était
rouge des deux côtés sur **le même témoin à des runs différents** (donc base
aussi, mais il fallait remonter cinq runs pour le prouver). *Même job rouge n'est
pas même échec* — et c'est ce qui distingue « pas à moi » de « pas regardé ».
