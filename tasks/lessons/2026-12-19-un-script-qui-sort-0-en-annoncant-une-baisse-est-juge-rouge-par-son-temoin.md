## Un script de cliquet qui sort 0 **en annonçant une baisse** est jugé ROUGE par son témoin

*2026-12-19, lot #24933 (cycle 314) — `dev` rendue rouge par une fusion
automatique, sur un gain non verrouillé.*

### Le fait

`apps/ios/scripts/check_house_rules.sh` mesure 42 cliquets de texte. Le lot a
retiré `SettingsActionQueue`, donc son `.sink { … Task { … } }` : le total
`sink-task` est passé de 33 à 32. Le script l'a dit, et il est sorti **0** :

```
house_rules: des totaux ont baissé — relancer `--write-baseline` dans le même commit pour verrouiller le gain :
  en baisse sink-task : 33 -> 32
house_rules: 42 règles tenues.
```

J'ai lu « 42 règles tenues » et le code de sortie 0, et j'ai conclu vert. En CI,
le job « Gardes iOS » a rougi :

```
FAIL: test_house_rules.CommittedBaseline.test_every_rule_is_green_and_goes_red_when_lowered (rule='sink-task')
AssertionError: 0 != 1
```

### La règle

> **Le script qui MESURE et le témoin qui JUGE ne rendent pas le même verdict sur
> la même mesure.** Lire le code de sortie du script ne suffit pas quand un
> TEST, ailleurs, relit la même référence avec une exigence plus stricte.

Le script traite un gain non verrouillé comme une invitation ; le témoin le traite
comme une divergence entre la référence committée et l'arbre. Les deux sont
défendables — ce qui ne l'est pas, c'est de croire que le premier parle pour le
second.

**Le discriminant est une phrase, pas un code de sortie** : dès qu'une sortie de
cliquet contient « des totaux ont baissé », « relancer `--write-baseline` » ou
« en baisse », le lot DOIT écrire la référence, quel que soit le code de sortie.
Et la vérification se fait en jouant le témoin, pas le script :

```bash
cd apps/ios && bash scripts/check_house_rules.sh --write-baseline
python3 -m unittest discover -s scripts -p 'test_house_rules.py'   # c'est LUI qui juge
```

### Ce que ça a coûté, et pourquoi c'est plus qu'un oubli

La CI des PR de ce dépôt est gelée (`PR_CI_GEL`) : une PR vers `dev` fusionne
automatiquement sur des checks `skipped`. Le verdict réel ne venait que de mon
`workflow_dispatch`, qui a rougi **dix minutes avant** la fusion automatique —
trop tard pour l'arrêter. Le rouge a donc atterri sur `dev`.

> **Sous une fusion automatique, la fenêtre entre « je pousse » et « c'est
> fusionné » n'est pas celle du verdict.** Un cliquet qui ne rougit qu'en CI
> n'est pas une PR à corriger : c'est une `dev` à réparer. D'où l'ordre : jouer
> le TÉMOIN localement, pas seulement le script, **avant** de pousser.

### La famille

C'est la cousine de #21126 (*une suite sautée est VERTE*) et de la leçon du
relevé partiel : trois formes du même défaut — **une sortie bénigne qui
n'est pas un verdict**. Ici la sortie n'est même pas silencieuse : elle dit
exactement quoi faire, en clair, et c'est le code de sortie 0 à côté d'elle qui
l'a fait lire comme une remarque.

Corollaire pour tout cliquet à référence committée : chercher s'il a un TÉMOIN
jumeau (`test_*.py`, un `*Ratchet*Tests.swift`), et jouer le témoin.
