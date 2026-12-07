# Cycle 244 — `dev` et `main` étaient rouges sur un cliquet que la commande d'ouverture ne regarde pas (#22529, #22530)

**Date** : 2026-12-07 · **Branche** : `claude/exciting-planck-d6omby` ·
**Issues** : #22529 (livrée), #22530 (décision porteur) · **Milestone** : #323 ·
**Instruit par** : cycle 243 (vérifier ce que le rouge AFFIRME ; un plafond
interrogé au franchissement), leçon 261 (une énumération porte DEUX
affirmations), cycle 107 (un outil qui crie à tort finit désarmé)

## Comment ce cycle a choisi son lot — et les trois pistes qu'il a jetées

`node scripts/ci/dev-verte.mjs` a répondu **VERT**. Il n'y avait donc pas de
rouge à reprendre, et le cycle est parti sur la mission de la routine : la
messagerie temps réel. Trois pistes ont été ouvertes et **trois ont été
abandonnées sur mesure**, ce qui est le résultat le plus utile de la première
moitié du cycle.

**Piste 1 — les événements serveur que personne ne lit.** Relevé des 238 noms de
`SERVER_EVENTS` contre les trois racines clientes : 19 sans aucun lecteur, dont
`user:profile-changed` (#19384), émis vers les liés Connaissance+ et lu par
personne. Piste JETÉE : `packages/shared/__tests__/ci/socket-event-orphan-gate.test.ts`
porte déjà ces 19, chacun avec sa raison écrite. **Le dépôt avait l'outil ; je
l'ai redérivé à la main.** Avant de qualifier un relevé de constat, chercher le
cliquet qui le tient — ici onze gardes couvrent ce catalogue (nom, émetteur,
émetteur client, gestionnaire, orphelin, parité de plateforme, forme de charge,
champ mort, lockstep, enum Swift, forme Swift).

**Piste 2 — « cité » n'est pas « branché ».** La limite que ce cliquet
s'ÉCRIT — « un nom cité sans être branché resterait invisible ici » — est
chiffrée pour le web seul : « **iOS et Android ne sont pas mesurés** ». C'était
donc une mesure nommée et non faite. Faite ici, sous trois discriminants de
force croissante :

| discriminant | iOS | Android |
|---|---|---|
| nom référencé hors de l'énumération / du miroir | 0 | 0 |
| … en PRODUCTION, pas seulement en tests | 0 / 202 | 0 / 194 |

**La classe est VIDE sur les deux plateformes.** Aucun cliquet n'est proposé, et
c'est la leçon du cycle 107 qui le décide : mon premier essai, qui connaissait
`route(` et `socket.on(` mais pas `relayCallControl(`, a rendu **12 faux
positifs** — `call:invite-declined`, `call:conversation-changed` et dix autres,
tous branchés par un verbe de relais que le balayage ignorait. Un balayage qui
se trompe sur douze noms la première fois n'a pas sa place dans un gate ; le
résultat reste un RELEVÉ.

**Piste 3 — le plafond interrogé au franchissement, chez les autres cliquets.**
C'était le suivi que le cycle 243 avait explicitement laissé « à ouvrir comme
lot de balayage ». Relevé : 8 fichiers citent `origin/dev`, mais **six ne le
citent qu'en COMMENTAIRE** (provenance d'une mesure) ; deux seulement lisent une
base à l'exécution. Le second est `scripts/check-verbosity-native.mjs` — la
JUMELLE native de celui que le cycle 243 venait de corriger, et la question
« cette entité a-t-elle une jumelle ? » n'avait pas été posée.

**Et l'hypothèse s'est dissoute sous la mesure.** Sa structure est DÉJÀ la bonne :
`overBudget` (mesure contre budget) est un invariant d'état, évalué sans
condition ; seul `raised` (budget contre base) est un prédicat de transition. Et
`raised` n'est pas mort : les runs montrent que les événements `pull_request`
sont `skipped` (`PR_CI_GEL`) mais que `workflow_dispatch` sur une branche
**tourne** — base `origin/dev` ≠ tête, donc le prédicat s'exerce sur le chemin
de preuve standard du dépôt.

> **Une hypothèse de structure se vérifie sur les RUNS, pas sur le `if`.** Le
> code disait « fenêtre aveugle » ; le planificateur disait « sauf sur le chemin
> par lequel tout se prouve ». Trois pistes jetées valent mieux qu'un lot écrit
> sur la première.

## Ce que la piste 3 a trouvé en passant, et qui était le vrai lot

En lisant les runs d'`android.yml` pour savoir si `raised` s'exerçait, une ligne
sortait du lot : **`push main` → `failure`**.

```
47711186473  push  failure  2026-12-06T22:37:02Z  210ddfbf0   ← main
```

Deux jobs rouges, et l'un est l'étape « Cliquet du texte natif (épure) ».
Rejoué localement sur `origin/dev` NU : **exit 1 aussi.**

```
ECHEC android:feature/settings : 60 libellés d'explication pour un budget de 58
ECHEC ios:Meeshy/settings : 11 libellés de plus de 80 caractères pour un budget de 10
```

Ce cliquet garde les jobs d'`ios.yml` **ET** d'`android.yml`. **Toute branche
coupée depuis `dev` héritait donc d'un rouge qui ne lui appartenait pas** — mot
pour mot la pathologie que `scripts/check-any-debt.sh` documente en commentaire
depuis #16660.

> **Et la commande d'ouverture de la routine ne pouvait pas le dire.**
> `scripts/ci/dev-verte.mjs` annonçait `dev : VERT` à la minute où les deux
> plateformes natives étaient rouges, parce qu'il ne lit que le verdict de
> `ci.yml`. Le cycle 232 avait outillé « `dev` est-elle verte ? » pour ne plus
> remonter la liste des runs à la main ; sa PORTÉE est `ci.yml`, et rien ne le
> dit à l'appelant. **Un verdict porte sur un SHA — le cycle 243 l'avait
> écrit — et aussi sur un ENSEMBLE DE WORKFLOWS.** C'est la leçon 261 appliquée
> à un outil plutôt qu'à une liste : il répond exactement à la question qu'il
> pose, et on lit la question qu'on avait en tête.

## Les deux moitiés n'ont pas la même nature, et c'est tout l'arbitrage

**iOS — un oubli de comptabilité, réparable sans décider quoi que ce soit.**
Bissecté : la famille passe de 10 à 11 au merge `086ad5919`
(`claude/publications-position-ville-ios`), qui ajoute
`settings.privacy.attach_city.summary` à **107 caractères** sans toucher au
budget. Le remède que le gate IMPRIME — « range l'explication derrière un
(i) » — ne s'applique pas : cette clé EST déjà un `.summary` derrière un (i).
Pour le compteur `long`, les seuls remèdes sont raccourcir ou relever, et
`--write` n'abaisse que.

Deux choses que le gate seul n'aurait pas imposées, et que le lot fait :

- **les SEPT langues sont raccourcies, pas la seule que le cliquet mesure.** Le
  cliquet lit le français ; le lecteur lit la sienne. Ne corriger que `fr`
  aurait rendu le gate vert en laissant six lecteurs devant la phrase longue —
  corriger la MESURE au lieu du PRODUIT ;
- **le texte long était écrit à DEUX endroits.** La valeur du catalogue et le
  `defaultValue:` de `PrivacySettingsView.swift:141`. Le gate ne lit que le
  catalogue : le satisfaire sans toucher la source aurait laissé la phrase
  longue dans le binaire dès que la clé manque.

> **Un cliquet nomme UN porteur de la valeur qu'il mesure ; la valeur peut en
> avoir deux.** C'est la forme du cycle 122 (« qui AFFICHE ce que le résolveur
> élit ? ») sur un compteur de texte : la question n'est pas « le gate repasse-t-il
> au vert ? » mais **« où cette chaîne est-elle écrite, et toutes ses copies
> sont-elles corrigées ? »**.

La nuance « **déjà** accordé » est gardée délibérément, pour 3 caractères de
plus que la variante qui la perd : le réglage ne DEMANDE pas la permission, il
s'adosse à une permission existante, et c'est l'information qui rassure.
Résultat : 75 caractères, et non 80 — le gate teste `> 80`, donc 80 passerait,
mais un budget calé au ras de sa mesure rougit au premier mot ajouté (cycle 243
sur `login`).

**Android — la MÊME feature, et la correction a dû être corrigée.**

La première rédaction de ce journal, et l'issue #22530 ouverte avec elle,
affirmaient que deux commits du porteur se contredisaient et qu'il fallait
trancher quelles explications tombent. **Les deux affirmations étaient
fausses.** La chronologie, mesurée après coup :

| heure | événement | compte | budget |
|---|---|---|---|
| 20:35 | `ea122248b` | 60 | 58 → **60** |
| **21:26** | **PR #22430 fusionne** (« repasse sous 58 explications ») | 60 → **58** | 60 |
| 21:35 | `bd1b62439` | 58 | 60 → **58** |
| après | le lot « joindre ma ville aux publications » | 58 → **60** | 58 ⇒ ROUGE |

Les deux commits du porteur étaient **justes à leur instant** ; entre eux, une
PR avait livré la baisse. Et `395b3e65` — le dernier verdict VERT que
`dev-verte.mjs` rapporte — est exactement ce merge : 58 pour un budget de 58,
au ras.

Le diff des clés d'explication entre `395b3e65` et `origin/dev` rend **deux
ajouts, zéro retrait** :

```
+ settings_privacy_attach_city_to_publications_info
+ settings_privacy_attach_city_to_publications_subtitle
```

C'est le jumeau ANDROID du réglage dont ce lot raccourcit le résumé iOS. **Une
seule feature a rendu les deux plateformes rouges**, chacune sur son compteur :
iOS sur `long`, Android sur `explanations`. Ni l'une ni l'autre n'a touché son
budget.

> **J'avais déduit un conflit de deux commits adjacents sans regarder ce qui
> s'était fusionné ENTRE EUX.** Deux commits sur la même ligne, en sens
> opposés, à une heure d'écart, ressemblent à une hésitation ; c'étaient deux
> encaissements corrects d'un compte qui bougeait sous eux. La question juste
> n'était pas « lequel des deux a raison ? » mais **« qu'est-ce qui a changé le
> COMPTE entre les deux ? »** — et elle se répond par un diff de clés, pas par
> une lecture de messages de commit. C'est la leçon du cycle 243 (« vérifier ce
> que le rouge AFFIRME ») retournée contre ma propre issue : je l'ai appliquée
> au rouge et pas à mon constat.

### Et le relèvement est INDÉLIVRABLE par une PR

Ce n'est pas une question de mandat. Mesuré :

```
$ VERBOSITY_BASE_REF=origin/dev node scripts/check-verbosity-native.mjs
ECHEC android:feature/settings : le budget de libellés d'explication passe de 58 à 60 — un budget ne peut que baisser
```

`raised` compare le budget de la branche à celui de la base : sur une branche,
toute hausse est ROUGE par construction. Elle n'est verte que là où
base == tête, donc **en poussée directe dans `dev`** — et c'est ainsi que les
deux commits de budget du porteur sont arrivés, ce qui aurait dû me mettre sur
la piste une heure plus tôt.

> **Un cliquet « un budget ne peut que baisser » rend un relèvement légitime
> indélivrable par revue.** Un lot qui ajoute du texte ne PEUT pas livrer sa
> propre comptabilité dans la PR qui l'ajoute : la ligne de budget y est rouge.
> C'est exactement le mécanisme par lequel les deux moitiés de ce rouge sont
> nées — et il garantit que les relèvements contournent la revue. Suivi à
> ouvrir ; c'est le constat le plus structurel du cycle.

## Conséquence sur la preuve de ce lot, et elle est inhabituelle

`ios.yml` lance le MÊME script que `android.yml`, et ce script mesure les DEUX
plateformes en une invocation. **La PR de ce lot ne peut donc pas être verte**
sur `ios.yml` : elle retire un des deux `ECHEC`, l'autre lui survit et ne lui
appartient pas. Aucune branche du dépôt ne peut être verte sur `ios.yml` ni
`android.yml` tant que #22530 n'est pas tranchée.

C'est écrit dans le corps de la PR plutôt que contourné : un lot qui retire une
cause sur deux le dit, il ne se déclare pas vert.

## Preuve

Rejouée sur l'arbre **FUSIONNÉ** avec `origin/dev` (directive #18654) :

| garde | verdict |
|---|---|
| `scripts/__tests__/check-verbosity-native.test.mjs` | **15/15** |
| `node scripts/check-verbosity-native.mjs` | plus aucun `ECHEC ios:Meeshy/settings` |
| comptage direct de la famille | **10** libellés longs pour un budget de 10 |
| les sept valeurs | toutes ≤ 80, mesurées une par une (ar 74, de 76, en 79, es 70, fr 75, it 72, pt-BR 71) |
| `apps/ios/scripts/check_localization.py` | échoue **à l'identique avant et après** — préalable |

Pas de compilation Swift (ni Xcode ni simulateur en conteneur) : deux valeurs de
chaîne, aucune clé, aucune signature, aucune logique. La compilation est le run
`ios.yml` de la PR.

## Suivis ouverts

- **#22530 — la décision du budget Android.** Bloque `ios.yml` et `android.yml`
  pour tout le dépôt.
- **`dev-verte.mjs` ne voit que `ci.yml`.** La commande que le `CLAUDE.md`
  prescrit en PREMIÈRE étape a une portée qu'elle n'annonce pas, et ce cycle a
  commencé par la croire. Deux remèdes possibles — l'étendre aux trois
  workflows, ou lui faire DIRE ce qu'elle a regardé — et le second est le moins
  cher. À ouvrir.
- **`apps/ios/scripts/check_localization.py` échoue sur `dev` et n'est câblé
  nulle part** (ni `ios.yml`, ni `meeshy.sh`) : 5 clés orphelines des Réglages
  en deux strates. Un relevé non joué ne rougit pas — c'est la leçon #21126 sur
  un script plutôt que sur une suite sautée. À ouvrir.
- **Le web porte une jumelle PLUS COURTE du même réglage** —
  `settings.privacy.attach_city.info` (72 car.) — qui omet la clause de
  permission. Unifier est une décision de produit (dimension 6), pas ce lot.
- **La classe « cité sans être branché » est vide sur iOS et Android** (mesurée
  ci-dessus). La limite du `socket-event-orphan-gate` peut citer ce chiffre ;
  elle n'a pas besoin d'un cliquet.
- **Cinquième cycle de suite où le premier travail utile a été de vérifier ce
  que le rouge — ou le VERT — AFFIRMAIT** (240 : un bandeau périmé ; 241 : la
  prémisse, deux fois ; 242 : la porte désignée ; 243 : trois rouges sur quatre
  déjà morts ; 244 : un VERT qui ne regardait pas les deux tiers des gates).
- **Suivis des cycles précédents intacts** : **#22338**, le cliquet `mountedRef`
  sans `= true`, la colonne « monté sous `StrictMode` », la divergence de
  SIGNATURE des doubles (`TS2322`, #6160), **#22130**, C5–C7 de l'audit,
  **S6 du cycle 240**, la divergence de clé `ReactionHandler` /
  `AttachmentReactionHandler`, **`LOCATION_LIVE_STOP` idempotent**, **#22060**,
  **#21993**, **#21661**, **#21721**, **#21625 pt 2**, **#21683**, et les trois
  suivis du cycle 243 (balayage des plafonds de transition — **mesuré ici, la
  classe est d'UN site et sa structure est déjà juste** ; les trois vues sans
  plafond ; l'instabilité de la mesure de l'épure entre runners).
