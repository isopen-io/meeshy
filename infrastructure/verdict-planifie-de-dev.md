# Le verdict planifié de `dev` (#21661)

**Décidé le 2026-12-05.** `dev` reçoit un run de CI complet toutes les deux
heures, déclenché par `schedule:` dans `.github/workflows/ci.yml`, dans un
groupe de concurrence qui n'est pas celui des poussées.

## Le problème, mesuré

Les 50 derniers runs du workflow `CI` déclenchés par une POUSSÉE sur `dev`, du
2026-12-04 19:23 au 2026-12-05 02:48 UTC (7 h 25) :

| issue | nombre |
|---|---|
| `cancelled` | **43** |
| `failure` | 5 |
| `in_progress` | 1 |
| `pending` | 1 |
| **`success`** | **0** |

Le dernier run vert de poussée sur `dev` datait du 2026-12-04 13:21 UTC — **13 h
30 plus tôt**, et une centaine de fusions en arrière.

La cause n'est pas `cancel-in-progress` (il est FAUX sur `dev` depuis le
2026-09-01, #4395, et cette décision reste en vigueur) : c'est la **file** du
groupe de concurrence, qui ne garde qu'UN run en attente. Chaque fusion évince
celui qui patientait, et comme la cadence de fusion (quelques minutes) est bien
plus courte que la durée d'un run, presque aucun commit de `dev` n'est jamais
testé en intégration.

Conséquence directe : « CI verte, puis fusion » (#9223) n'était pas
**vérifiable** sur la branche qui en dépend.

## Ce qui est en place

1. **`schedule: - cron: '15 */2 * * *'`** dans `ci.yml`. Un événement
   `schedule` tourne sur la branche par DÉFAUT du dépôt, et elle est `dev` : le
   cron est donc littéralement « teste `dev` telle qu'elle est maintenant ».
2. **Un groupe de concurrence à part** pour cet événement
   (`verdict-planifie`). Dans le groupe des poussées il serait évincé par la
   fusion suivante, comme les 43 autres.
3. **`node scripts/ci/dev-verte.mjs`** répond à « `dev` est-elle verte, et de
   quand date la mesure ? » en une commande, et distingue un ROUGE d'une
   ANNULATION — une annulation n'est pas un verdict.
4. **`node scripts/ci/check-verdict-planifie.mjs`** garde les trois propriétés
   dont ce verdict dépend, et la décision de #4395 qu'il ne doit pas défaire.

## Pourquoi deux heures, et pas une

La période d'un cron ne peut pas être plus courte que la **durée** de ce qu'il
lance sans que les fires s'évincent entre eux. Durée de mur des cinq derniers
runs de `dev` allés au bout, mesurée le 2026-12-05 : **19, 58, 102, 121 et 149
minutes** (médiane ~102) — l'essentiel n'étant pas du calcul mais de l'attente
de runners. Une heure rendrait donc un fire sur deux inutile.

Le réglage est **auto-régulé** : la file ne gardant qu'un run en attente, au
plus un verdict planifié tourne pendant qu'un seul patiente, quelle que soit la
durée réelle. Le dépôt obtient un verdict toutes les deux à deux heures et
demie, contre un toutes les treize heures et demie au moment de la mesure.

## Ce qu'il coûte

Un run complet et vert de `ci.yml` : **126 minutes-runner** réparties sur 26
jobs (mesuré sur le run 47342959710, le dernier vert de `dev`). Douze fires par
jour ⇒ **~1 500 minutes-runner par jour**, soit environ 25 heures-runner. Le
dépôt est public, donc ces minutes ne sont pas facturées ; le coût réel est en
créneaux de runners, partagés avec les poussées.

**Si la contention devient visible**, la période se monte à quatre heures en
changeant un seul caractère du cron. C'est le levier à tirer en premier — avant
d'envisager un groupe par SHA (piste (b) de #4395, rejetée pour son coût) ou une
file de fusion (piste 3 de #21661, qui change la façon de travailler de
plusieurs sessions en parallèle).

## Ce que ce lot NE fait pas

- Il ne rend pas `dev` verte. Au moment de la décision, le dernier verdict était
  ROUGE sur deux étapes : le cliquet du catalogue TS (déjà réparé sur la tête
  par #21675) et le poids de la première peinture (#21663, #21666, portés par une
  PR ouverte). **Un verdict plus fréquent ne répare rien — il rend seulement
  visible ce qui est à réparer, et attribuable à qui l'a introduit.**
- Il ne fait pas du verdict planifié une base de comparaison pour la zone
  touchée des poussées. `scripts/resolve-docker-detect-base.mjs` ne retient que
  les runs de poussée ; un vert planifié teste pourtant l'arbre ENTIER et serait
  une base légitime. L'ignorer est sûr (plus de zones tournent), donc c'est un
  suivi, pas un défaut.
