## Un gate posé contre l'aveuglement d'un outil n'exerçait que son cœur PUR (cycle 265, #23575)

**Mesuré le 2026-12-12.** Le relevé de réservation
(`scripts/releve-branches-vivantes.mjs`, #5242) — l'outil que le `CLAUDE.md`
racine fait jouer avant la première ligne d'un lot — **ne rendait plus aucun
verdict, pour aucun lot du dépôt** :

```
$ node scripts/releve-branches-vivantes.mjs
impossible de lire le distant (origin/dev) : Command failed:
  git diff --name-only origin/dev...origin/claude/stickers-cloud-brief
Rejouer : git fetch origin --prune && git rev-parse --verify origin/dev
```

Une branche sans ancêtre commun fait échouer le diff TROIS points ; les diffs
vivaient dans un `Promise.all`, donc une seule branche annulait les 1 100
autres, et le `catch` global accusait `origin/dev` — qui allait parfaitement
bien — en prescrivant un `fetch` qui ne peut rien y faire.

### Ce qui compte, et ce n'est pas le bug

`ci.yml` lance `node scripts/releve-branches-vivantes.mjs --self-test` à chaque
run, et le commentaire au-dessus de cette ligne dit, mot pour mot, ce que le
gate existe pour empêcher :

> *Sans cette ligne, un relevé devenu aveugle rendrait « aucune contention »
> sans que rien ne rougisse : exactement la forme d'autorisation que son
> en-tête dit combattre.*

**Le gate est resté VERT pendant tout le temps où le relevé était mort.** Il
exerce `releve`, `disputes` et `verdict` — le cœur PUR — sur un monde
SYNTHÉTIQUE (`MONDE_TEMOIN`), et n'appelle jamais `lisLeMonde`, le bord qui lit
git. Le défaut était dans le bord.

> **Un gate qui construit lui-même le monde qu'il mesure ne peut pas voir le
> code qui va CHERCHER ce monde.** La question à poser à un témoin n'est pas
> « exerce-t-il la règle ? » mais **« d'où vient la donnée sur laquelle il
> l'exerce — de la production, ou de lui-même ? »**. Un monde fabriqué par le
> témoin rend la règle témoignable et le COLLECTEUR invisible, et le collecteur
> est précisément la moitié qui touche le monde réel, donc la moitié qui casse.

C'est la forme du § « un témoin qui ne peut pas tomber n'est pas un témoin »
(`services/gateway/CLAUDE.md`) prise par un bout qu'il ne nomme pas : non pas
une COPIE de la production testée à sa place, mais une production vraie testée
sur une entrée qui ne vient jamais de là où la vraie vient.

### La correction, et sa limite ÉCRITE

L'isolation est par branche, et la classification distingue deux états qui ne se
subsument pas — doctrine des trois états du dépôt appliquée à la lecture d'une
branche :

| état | discriminant | verdict |
|---|---|---|
| `horsReleve` — sans ancêtre commun | code de sortie de `git merge-base` | la branche est NOMMÉE, le verdict des autres TIENT |
| `illisible` — toute autre raison | on ne sait pas | **2**, fail-closed |

Trois points de méthode, chacun payé :

- **Le discriminant est un code de sortie, pas un message.** Trancher sur
  `/no merge base/` dépendrait de la version de git et de la locale ; un témoin
  gèle le fait qu'un message RESSEMBLANT ne suffit pas à exclure.
- **Le repli sur le diff DEUX points est refusé à dessein.** Il n'exige aucun
  ancêtre, mais rend **74 723 fichiers** sur la branche fautive : la branche
  contendrait sur quasiment chaque chemin interrogé. L'en-tête du script le dit
  déjà de lui-même — « un verdict plausible et faux, ce qui est pire qu'un
  candidat de trop ». Pour une orpheline, on ne peut prouver **ni** la
  contention **ni** son absence.
- **`enAttente` LÈVE désormais sur une branche non mesurée.** Ses `|| []`
  rendaient une telle branche indiscernable d'une branche fusionnée : « n'écrit
  rien ». C'était le fail-open, et il était invisible parce qu'il avait la forme
  d'une précaution.

Et la limite du nouveau témoin est **écrite dans son doc-comment** plutôt que
laissée à croire couverte : la décision est pure et témoignée, la COLLE de
`lisLeMonde` (le diff lève, on sonde `merge-base`, on lit son code) ne l'est
pas. `git()` étant fixé sur `REPO_ROOT`, la couvrir demande un dépôt git
temporaire — un lot à part.

### Le symptôme à reconnaître

`lot-libre.mjs <issue> --chemins …` répondait **« LIBRE »** sur la question par
ISSUE, puis « relevé par chemins indisponible » sur celle par CHEMINS. Un mot
rassurant, puis une étape sautée. *Une étape sautée est indiscernable d'une
étape propre* (#21126) — ici elle était précédée d'une autorisation.

Apparenté : **#7457**, qui supprime les branches orphelines. C'est la bonne
cible de fond, et elle ne dispense pas de celle-ci : l'outil de réservation ne
doit pas pouvoir être mis à terre par une branche mal rangée.
