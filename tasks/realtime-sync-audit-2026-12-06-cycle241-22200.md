# Cycle 241 — Deux sessions ont livré #21946 en parallèle, et « ce lot est-il pris ? » n'était pas une commande (#22200)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-r7hy95` ·
**Issue** : #22200 · **Instruit par** : #5243, #5242, #21126, #21946

## Comment ce cycle a choisi son lot — et pourquoi il a CÉDÉ le lot désigné

Cinquième fois de suite que la routine n'a pas eu à chercher : le cycle 239 avait
**désigné** #21946 nommément, en disant pourquoi il venait après (*« un lot dont
la preuve dépend d'un instrument cassé répare l'instrument d'abord »*).

Le relevé de terrain a trouvé le lot déjà fait **deux fois**.

| PR | branche | 1er commit poussé | état |
|---|---|---|---|
| #22162 | `claude/exciting-planck-hsesii` | **02:54:51Z** | ouverte, 22 fichiers, 14 commits |
| #22179 | `claude/exciting-planck-ug6ftu` | **05:52:06Z** | ouverte, 22 fichiers, 8 commits |

Les deux ferment #21946. Les deux viennent de cette routine. Les deux portent un
journal intitulé « Cycle 240 ». **`git merge` des deux rend neuf conflits**, dont
`socket-rate-limiter.ts`, `MeeshySocketIOHandler.ts`, `MessageHandler.ts`, le
harnais partagé `socket-rate-limiter-double.ts` et le journal (add/add).

Le corollaire d'asymétrie (#5243) ne laisse aucune latitude ici — *« une session
qui découvre, au relevé, qu'une branche vivante écrit déjà ses chemins cède ce
travail et en prend un autre : elle ne négocie pas, **ne fusionne pas en
avance**, ne double pas »*. Ce cycle n'avait écrit **aucune ligne** sur ce
terrain. Il a donc cédé, et pris la collision elle-même comme lot.

> **Et il a cédé l'ARBITRAGE aussi, pas seulement le code.** La tentation était
> de trancher entre les deux conceptions et de fusionner la gagnante — c'est
> littéralement ce que « ne fusionne pas en avance » interdit, sur deux branches
> que d'autres sessions pilotaient encore (`run_attempt: 2` sur les deux, PR
> mises à jour dans les quinze minutes du relevé).

### Le CI ne tranchait pas, et le croire aurait été une erreur de plus

Le premier discriminant trouvé semblait décisif : **#22179 verte sur les 22 jobs
de passerelle, #22162 rouge sur `Tests · gateway · tranche 2/3` et
`couverture fusionnée`** — un rouge dans son propre terrain, contre un vert dans
le même.

Ouvert job par job (règle du cycle 238, et la leçon du 2026-12-06 sur la portée
d'un relevé de rouges), le rouge de #22162 est :

```
##[error]The runner has received a shutdown signal.
error: script "test:coverage" was terminated by signal SIGTERM (Polite quit request)
```

**Une annulation d'infrastructure, pas un témoin rouge.** Et la `couverture
fusionnée` en dépend. Le discriminant n'existait pas.

> C'est `dev-verte.mjs` qui a raison pour les runs — *« une ANNULATION n'est pas
> un verdict rouge, c'est l'ABSENCE de verdict »* — et la même règle vaut un
> cran plus bas, **au JOB**. Un job `failure` dont la cause est un SIGTERM de
> runner n'accuse personne. Sans l'ouvrir, ce cycle aurait recommandé une
> conception sur la foi d'un rouge qui n'était pas un rouge.

Symétriquement, les rouges de #22179 (`Web · gardes navigateur · tranche 2`,
`Tests · web`) portent sur un diff qui touche **zéro fichier de `apps/` ou
`packages/`** (mesuré) : hérités de la base, pas du lot.

### Le rouge de `dev` était périmé — quatrième fois que la routine le mesure

`dev-verte.mjs` ouvrait sur un **ROUGE** de 215 minutes, **16 commits depuis**,
sur `Web · gardes navigateur (Playwright) · tranche 2` + `Verdict CI`. Cause
unique, lue dans le journal du job :

```
ECHEC settings-notifications-volet : 47 mots au premier écran pour un budget de 45
```

Rejoué sur la tête de `dev` (artefacts préparés — `shared` reconstruit, client
Prisma généré — puis `bun run build`, `capture-verbosity.mjs`,
`check-verbosity.mjs`) :

| mesure sur `dev` 4d8b735a2 | résultat |
|---|---|
| `settings-notifications-volet` | **188 mots · 45 au premier écran** — exactement au budget |
| `check-verbosity.mjs` | **`ok 93 vues sous leur budget`**, code 0 |

La cause avait été réparée par une fusion. `dev` n'était pas mon lot non plus.

## Le défaut retenu, et ce qui le rend instructif

La cause de la collision **n'est pas l'absence d'outil**.
`scripts/releve-branches-vivantes.mjs` (#5242) existe, il est bon, et il aurait
vu le conflit — la branche de #22162 poussait le chemin disputé depuis trois
heures. La règle de tranchage est dans le `CLAUDE.md` racine depuis #5243. Et la
leçon était **déjà écrite**, jusqu'aux deux commandes à jouer :

> « **Deux commandes au démarrage d'un lot** (l'état de l'issue, les branches
> distantes récentes sur les chemins visés) **contre une heure de lot** :
> l'asymétrie est le cœur de la règle. »
> — `tasks/lessons/un-element-de-travail-se-reconfirme-quand-on-l-attaque…`

**Règle écrite, outil écrit, précédent écrit. Collision quand même.**

Ce que les journaux des deux sessions montrent, et c'est la mesure du cycle :

| étape du relevé de terrain | sa forme | jouée au cycle 240 |
|---|---|---|
| « `dev` est-elle verte ? » | **une commande, un code de sortie**, citée dans `CLAUDE.md` | **les deux sessions** |
| « ce lot est-il pris ? » | une **enquête manuelle**, en prose, citée nulle part | **une sur deux** |

#22162 l'a jouée à la main (« Six PR ouvertes, aucune ne touche
`services/gateway/src/{utils,socketio,handlers}` — mesuré fichier par fichier »),
correctement, et rien n'existait à 02:54. Le journal de #22179 ne porte **aucune**
mention de PR ouverte, de #5243 ni de branche vivante — vérifié par grep sur les
deux journaux.

> **Une étape sautée est indiscernable d'une étape propre.** C'est #21126 — *une
> suite sautée est VERTE*, déjà dans le `CLAUDE.md` racine — portée du test au
> protocole de réservation : un relevé non joué ne rougit pas, il rend le
> **silence**, et le silence a exactement la forme d'une autorisation.
>
> **Une leçon qui nomme une commande n'est pas une commande.** Ce qui fait jouer
> `dev-verte.mjs` n'est pas qu'il soit sage : c'est qu'il tient en une
> invocation, qu'il rend un code de sortie, et qu'il est écrit comme un **bloc de
> commande** dans `CLAUDE.md`.

### Le second défaut est de MOMENT, pas de justesse

`releve-branches-vivantes.mjs --chemins` réclame les chemins qu'on s'apprête à
écrire. Or #5243 exige la décision **avant la première ligne** — instant où l'on
connaît son numéro d'issue et pas encore son terrain. L'outil juste demandait de
**deviner le terrain pour pouvoir demander qui l'occupe**.

> **Un outil peut être correct et arriver trop tard dans la décision qu'il
> sert.** La question à lui poser n'est pas « répond-il juste ? » mais « a-t-on
> déjà l'entrée qu'il réclame, au moment où l'on doit décider ? ».

## Ce que le lot fait

`scripts/ci/lot-libre.mjs` — une commande, un code de sortie (**0** tu écris ·
**1** tu cèdes · **2** lecture impossible), dans l'idiome de `dev-verte.mjs`
(fonctions pures exportées, `--self-test`, `--json`) :

1. **L'ANNONCE** : les PR ouvertes réclamant l'issue par un mot-clé de clôture de
   GitHub, ou par l'issue en **fin de titre** (la convention du dépôt).
2. **Le CONTENU** : délégué à `releve-branches-vivantes.mjs` sur `--chemins` —
   jamais réimplémenté, le relevé portant déjà le piège du squash et celui de la
   base dépassée.
3. **Il dit QUI cède** : la réclamation la plus ANCIENNE garde, ce qui mécanise
   le corollaire d'asymétrie au lieu de le laisser à l'appréciation de celui qui
   a le plus investi.
4. Le bloc de commande entre dans `CLAUDE.md` § « La branche poussée tôt », **là
   où #5243 vit déjà** — c'est ce qui fait qu'une étape se joue.

### Pourquoi ce n'est PAS un gate de PR

Deux PR ouvertes sur une même issue est **toujours** un défaut — contrairement à
la contention de chemins, qui est l'état normal d'un dépôt à vingt sessions. Un
gate serait donc défendable, et il pourrait ne rougir que la plus **récente**, ce
qui serait #5243 mécanisé. Mais il rendrait rouge une PR dont l'auteur n'a rien
fait de mal, le temps que l'arbitrage se fasse, et il demande le contexte de PR
en CI. **Suivi assumé (→ #22200 le dit), pas ce lot.** Seul `--self-test` entre
en CI, à côté de son jumeau par chemins — l'endroit du dépôt pour les instruments
qui ne sont pas des invariants.

## Trois pièges rencontrés en l'écrivant, chacun déjà une règle du dépôt

**1. La regex ratait la PR de la collision qui motive l'outil.** Le gabarit de PR
du dépôt écrit `- **Closes**: #21946`, et la première forme
(`\b(?:close[sd]?|…)\b[^\S\n]*:?[^\S\n]*#(\d+)`) ne tolérait pas l'emphase
markdown. C'est le self-test qui l'a dit, sur un cas copié du corps réel de
#22179.

> **Un faux négatif d'un outil de réservation rend « libre ».** La forme d'une
> autorisation, une fois de plus — même défaut que l'étape sautée, dans
> l'instrument écrit pour la fermer. D'où `[*_]*`, et seulement l'emphase :
> « Closes the door, see #21946 » n'est pas une réclamation, et c'est un cas du
> self-test.

**2. La délégation avalait son propre signal.** `releve-branches-vivantes.mjs`
sort **non nul quand il TROUVE** de la contention — c'est l'information qu'on
vient chercher. Mon `execFileSync` le lisait comme une panne et n'affichait
qu'« indisponible », donc la moitié « contenu » de l'outil était muette
exactement dans le cas utile.

> **Un code de sortie non nul n'est pas une panne quand le rouge EST
> l'information.** On ne conclut à l'indisponibilité que si rien n'est venu sur
> la sortie standard.

**3. La frontière réclamer / citer.** Les PR de ce dépôt citent couramment trois
ou quatre issues voisines (`Relates to`, « instruit par »). Les compter aurait
rendu l'outil bavard, **donc ignoré** — le défaut même qui tient
`releve-branches-vivantes.mjs` hors de la CI, écrit dans son propre en-tête.
Seuls les mots-clés de clôture comptent ; la frontière est celle de GitHub.

## Preuve

| porte | mesure |
|---|---|
| `lot-libre.mjs --self-test` | **32 cas tenus**, code 0 |
| balayage des 59 issues citées par les 13 PR ouvertes | **1 double** (la collision réelle), 14 simples, **0 faux positif** |
| rejoué sur la collision RÉELLE, sans `--moi` | `PRISE — 2 PR`, nomme #22162 comme gardienne, code **1** |
| rejoué comme la SECONDE session (`--moi …ug6ftu`) | `TU CÈDES au profit de #22162`, code **1** |
| rejoué comme la PREMIÈRE (`--moi …hsesii`) | `TU GARDES`, + « 1 autre PR réclame après toi », code **0** |
| sur une issue libre (#22200, `--moi` ma branche) | `LIBRE`, code **0** |
| usage invalide | code **2** — une panne de lecture n'est jamais un verdict |
| délégation `--chemins services/gateway/src/utils` | rend les **2 branches vivantes** et leurs 6 fichiers |
| `claude-md-paths-exist-guard` | **11 témoins** verts — le chemin neuf existe, dette déclarée inchangée (7) |
| `journal-one-file-per-entry-guard` + `lessons-numbering-single-key-guard` | **22 / 22** |
| `check-ci-build-order`, `check-ci-summary-coverage`, `check-makefile-workspaces` | verts |
| `ci.yml` | YAML valide (`yaml.safe_load`) |
| `check-verbosity.mjs` sur la tête de `dev` | `ok 93 vues`, code 0 — le rouge hérité était périmé |

**La preuve rejouée APRÈS la dernière écriture**, et non avant : c'est la règle
que le cycle 239 s'est écrite en se faisant prendre à citer un gate vert mesuré
sur un arbre que sa propre suite avait remplacé.

### Le dog-fooding a trouvé DEUX défauts de l'outil, dont un qui l'aurait discrédité

`node scripts/ci/lot-libre.mjs 22200 --moi claude/exciting-planck-r7hy95` →
`LIBRE`, code 0. Mais l'interrogation utile n'était pas celle-là : c'est le
**balayage des 59 issues citées par les 13 PR ouvertes**, lancé pour chercher des
faux POSITIFS — la moitié de la vérification d'un détecteur qui ne se mécanise
pas (« les faux positifs se cherchent en OUVRANT ce qu'il accuse »).

**1. Le module n'était pas importable.** Le balayage devait appeler
`reclamations()` depuis un script jetable ; il n'a rendu que la ligne d'usage de
l'outil. `main()` partait au premier `import`, faute du garde
`import.meta.url === file://${process.argv[1]}` que portent ses deux voisins.
Les fonctions pures exportées juste au-dessus — exportées précisément pour être
relues et réutilisées — ne l'étaient pas.

> Le défaut a été trouvé par la seule chose qui importe réellement le module :
> rien dans le dépôt ne l'important, le `--self-test` tournant en CLI, **aucun
> témoin ne pouvait le voir.**

**2. L'outil accusait SA PROPRE PR**, et c'est le défaut le plus coûteux qu'il
pouvait avoir :

```
DOUBLE  #21946 <- #22162(…hsesii)  #22179(…ug6ftu)  #22201(…r7hy95)
```

#22201 est la PR qui livre cet outil. Son corps **raconte** la collision et cite
le texte `` `Closes #21946` `` dans un passage de code. Le balayage y a lu une
réclamation.

> **Toute PR qui PARLE d'une réservation aurait été accusée d'en faire une** — et
> **un faux positif sur une PR juste coûte la créance de l'outil entier** :
> personne ne cède sur un verdict qu'il a déjà vu se tromper. C'est la forme de
> la leçon du cycle 239 — *le fixtur d'une garde est du SOURCE que les autres
> balayages lisent* — portée du test à la **PROSE** : un outil qui lit du texte
> libre doit distinguer ce que le texte **DIT** de ce qu'il **MONTRE**.

`sansCode()` retire les blocs clôturés (d'abord : ils peuvent contenir des
accents graves) puis les passages en ligne, avant toute recherche. Quatre témoins
neufs, dont celui qui interdit l'excès inverse : `` `Closes #21078` puis Closes
#21946 `` **est** une réclamation — un passage cité ne masque pas une vraie
déclaration voisine.

**Après correction, le balayage rend exactement UN double sur 59 issues citées**
(14 réclamations simples, toutes justes) : la collision réelle, #22162 contre
#22179, et plus rien d'autre.

### Le verdict de dog-fooding

`node scripts/ci/lot-libre.mjs 22200 --moi claude/exciting-planck-r7hy95` →
`LIBRE`, code 0. L'outil ne se contente pas de passer son self-test : il a été
interrogé sur son propre lot, sur les données vivantes du dépôt.

## Suivis ouverts

- **#21946 n'est PAS livrée par ce cycle** — deux PR concurrentes l'implémentent
  (#22162, #22179), elles ne peuvent pas fusionner ensemble, et **l'arbitrage
  reste à faire**. Il porte sur la dégradation, et les deux réponses sont
  défendables :

  | | #22162 | #22179 |
  |---|---|---|
  | magasin | module neuf `socket-rate-limit-cluster.ts` (325 l.) **+ la `Map` locale gardée** | délégation à `RateLimiter`, `Map` retirée |
  | Redis muet | **dégrade** vers le seau du processus — jamais plus faible qu'avant | aucun hôte ⇒ `MemoryStore` du processus ; Redis joignable en PANNE ⇒ **fail-open** |
  | doctrine | « un fail-open pur échange *le plafond est celui du processus* contre *il n'y a plus aucun plafond* » | « un débit est une borne d'ABUS, pas une garde d'autorisation » — l'arbitrage des **quatre** budgets jumeaux du dépôt (#21078) |

  La seconde est alignée sur « UNE source de vérité » (§ Single Source of Truth)
  et sur ses quatre jumeaux ; la première est strictement plus forte sur
  `SOCKET_AUTH` (bourrage d'identifiants par WS) pendant une panne Redis. **Ce
  cycle ne tranche pas** : ce n'est pas à un instrument de décider une
  conception, et les deux branches étaient pilotées par d'autres sessions
  pendant le relevé.
- **L'audit adversarial de #22179 rend un BLOQUANT, et il ne porte pas sur la
  conception** (lancé parce que la directive l'exige pour tout lot de contrôle
  d'accès ou de protocole). Il est consigné ici parce que personne d'autre ne
  l'a demandé, et qu'une PR éligible à la fusion automatique le porte :

  | | constat |
  |---|---|
  | **F1, bloquant** | `RateLimiter.consume/peek/release` journalisent chaque échec en `logger.error`, et l'échantillonnage de `logger-enhanced` ne couvre que `trace`/`debug`. Le lot y branche **56 budgets Socket.IO** dont `CALL_ICE_CANDIDATE` (un débit **par candidat**) : un Redis qui redémarre (`LOADING`/`READONLY`/OOM, client en `enableOfflineQueue: false` donc rejet immédiat par commande) rend **des milliers de lignes `error` par minute**. Staging et production partageant le serveur physique (#9232), l'amplification d'un incident de staging atteint la production **par le disque**. Le lot a vu la famille et l'a bornée (`constructionSignalee`) au seul endroit où elle ne mord pas. |
  | **F2** | l'identité de fenêtre est une **heuristique**, pas une identité : sous `RedisStore`, `resetAt` est recomposé à chaque lecture (`now` avant l'aller-retour, `ttl` après), donc `Math.ceil(resetAt / 1000)` peut retomber sur la même seconde pour deux fenêtres consécutives à `windowMs = 1000` — et le cliquet gèle précisément `>= 1000`. Latent (aucun appelant de `giveBack` sur un budget d'une seconde), mais le commentaire affirme « jamais de collision ». |
  | **F3** | le régime de fail-open est **plus large que le corps de la PR ne le dit** : `CacheStore` garde un client non nul même quand la connexion échoue, donc « Redis injoignable » — le redémarrage ordinaire — tombe dans le fail-open et non dans le repli mémoire. Et **`SOCKET_AUTH`** (anti-bourrage d'identifiants) est parmi les 56 budgets ouverts. Aucun témoin ne garde ce régime, alors que le budget jumeau de #21078 en a un. |
  | **F4** | l'inventaire « 56 budgets » est **faux** : un 57e, `REQUEST_TRANSLATION` (`MeeshySocketIOManager.ts:1817`), porte le même défaut et est invisible aux deux cliquets du lot. |

  **Non-défauts, soupçons retirés par l'audit** — et deux d'entre eux étaient des
  suivis que cette routine traînait depuis des cycles : aucun site d'appel laissé
  synchrone (41 vérifiés), le repli mémoire tient bien un plafond,
  `RATE_LIMIT_DISABLED` est sans portée en staging comme en production, aucun
  `socket:undefined` atteignable, et **la divergence de clé
  `ReactionHandler` / `AttachmentReactionHandler` N'EXISTE PAS** (chaîne vérifiée :
  `realUserId === userIdOrToken` toujours) — le commentaire de
  `AttachmentReactionHandler.ts:106-111` qui la décrit est trompeur, et aurait
  envoyé un prochain lot réparer un défaut absent.

  **Ce cycle ne porte pas ces corrections** : elles vivent sur la branche d'une
  autre session, et #5243 lui interdit d'y écrire autant que de fusionner en
  avance. Le constat est remonté au porteur.

- **Un gate de PR sur la double réclamation** — rougir la PR la plus récente,
  #5243 mécanisé. Écrit dans #22200, hors de ce lot.
- **#22130** — les 118 doubles partiels de `api-schemas` (62), `socketio-events`
  (30), `message-limits` (16), `video-call` (10). Terrain non disputé, candidat
  naturel du cycle suivant.
- **#22060**, **#21993**, **#21683**, **#21625 point 2** — hérités, intacts.
- **`LOCATION_LIVE_STOP` idempotent sans le savoir** et **la divergence de clé**
  entre `ReactionHandler` (`userId`) et `AttachmentReactionHandler`
  (`userIdOrToken`) : terrain des deux PR en cours, **cédés** au titre de #5243.

## Épilogue — mesuré après coup, et deux de mes affirmations corrigées

### L'arbitrage s'est tranché tout seul, par la PREMIÈRE fusion

À 09:32:38Z, **#22162 a été fusionnée** (`ab2322b84`) et #21946 fermée deux
secondes plus tard. #22179 est passée `mergeable=false, dirty` : son cycle entier
est perdu, exactement comme le relevé l'annonçait. **La conception à DEUX couches
gardées a gagné — par antériorité, pas par jugement.**

> Le corollaire d'asymétrie n'a pas seulement dit à ce cycle de céder : il a
> décrit l'issue de la course trois heures avant qu'elle ne se termine. C'est la
> meilleure preuve de valeur que `lot-libre.mjs` pouvait recevoir, et elle est
> arrivée sans lui.

### CORRECTION 1 — le rouge de `dev` n'était PAS périmé, et mon vert local était le mauvais chiffre

Ce journal a écrit plus haut que la cause du rouge de `dev` avait été réparée par
une fusion, sur la foi d'une mesure locale : `settings-notifications-volet` à
**45/45** et `check-verbosity.mjs` rendant `ok 93 vues`, code 0.

**Faux.** La CI mesure **47**, de façon reproductible, et `dev` est rouge sur ce
job au moment où ces lignes sont écrites (runs 47623959176 et 47622884786, même
étape, même message, mêmes nombres). Mon propre dispatch l'a hérité.

| | `firstScreen` |
|---|---|
| ce conteneur | **45** (gate vert, code 0) |
| la CI | **47** (gate rouge) |

Même `viewport`, même `deviceScaleFactor: 2`, locale épinglée `fr-FR`.

> C'est, mot pour mot, le sens que le `CLAUDE.md` racine appelle **le pire des
> deux** : *un VERT local que la CI contredit*, et *« un rouge pose une question,
> un vert n'en pose aucune »*. J'ai passé ce cycle à exiger des autres qu'un
> compte dise sur quoi il a été mesuré, puis j'ai cité mon propre vert sans
> demander ce qui le rendrait faux. **La rigueur appliquée aux affirmations des
> autres ne se transporte pas d'elle-même aux siennes** — leçon du 2026-12-05,
> rejouée telle quelle.

Le défaut est suivi par **#22168**, et la question de fond — *le cliquet du
premier écran peut-il tenir sans moteur de rendu épinglé ?* — par **#22180**, à
qui ce relevé donne un point de mesure : **le cliquet n'est pas vérifiable
localement aujourd'hui**, donc celui qui corrigera #22168 ne pourra pas prouver
son correctif sur son poste. Je n'écris pas ce correctif, pour cette raison
exacte.

### CORRECTION 2 — l'audit portait sur la branche qui n'a PAS atterri, et son bloquant survit quand même

J'ai signalé le bloquant F1 comme pesant sur #22179, « éligible à la fusion
automatique ». C'est #22162 qui a fusionné. La portée de l'audit devait donc être
**re-vérifiée contre le code réellement fusionné**, et non reportée telle quelle.

Vérifié : le module fusionné appelle `limiteur.consume` / `.peek` / `.release`
(`socket-rate-limit-cluster.ts:259, 279, 305`) par `createCustomRateLimiter` —
**les trois sites même que l'audit a identifiés comme journalisant un
`logger.error` par échec sans borne** (`rate-limiter.ts:385, 413, 469`), `error`
n'étant pas échantillonné. Son `borne()` borne la valeur et le délai, pas le
journal.

**Le bloquant survit à l'arbitrage, et il est désormais sur `dev`.** → **#22212**
(ouvert après recherche : aucun doublon ; #22183 porte le fail-open, autre
question).

> **Un audit porte sur un ARBRE, comme un verdict de CI porte sur un SHA.** Le
> reporter d'une branche à une autre parce que « c'est le même lot » est
> l'erreur que ce cycle a reprochée trois fois aux statuts de jobs, commise sur
> son propre instrument de relecture. Ici il se trouve que le constat tient ;
> rien ne le garantissait, et c'est la vérification qui le dit, pas la
> ressemblance des deux PR.

### Ce qui reste à la main du porteur

La fusion de #22201 dans `dev` a été **refusée par le classificateur de
permissions** de la session. Le lot est prouvé (24 jobs verts, le seul rouge
hérité et suivi) et l'arbre fusionné rejoué vert ; il attend une main.

### CORRECTION 3 — j'ai prédit qu'un ré-essai passerait, et il a échoué

La preuve rejouée sur la tête fusionnée `fe0ed1a52` rend **23 verts, 3 rouges** :
`tranche 2` (hérité, #22168), **`tranche 4` (neuf)** et `Verdict CI`.

J'ai annoncé, avant de la lancer, que la tranche 4 passerait au ré-essai, au
motif que le code web sous test est identique à `ab2322b84` où elle est verte.
**La prémisse était juste ; la prédiction était fausse.** J'avais confondu « non
déterministe » avec « échoue rarement ».

Ce que le ré-essai a rendu est plus probant qu'un vert ne l'aurait été :

| essai | victime | valeur |
|---|---|---|
| attempt 1 | `clair` 320×568 | `visible:false` |
| attempt 2 | **`sombre` 320×568** | `visible:false` |

**La même assertion, une variante différente à chaque exécution** — et dans
l'essai 1, `sombre` PASSAIT (`visible:true`) quelques lignes plus haut, dans le
même processus. Une victime qui tourne sur un arbre identique ne peut pas être un
défaut de disposition.

> **Un vert de ré-essai aurait clos la question ; un rouge dont la VICTIME a
> changé l'a mieux tranchée.** Le réflexe (« ré-essayer pour voir si ça passe »)
> cherche la mauvaise information : ce qui distingue un défaut d'une
> non-détermination n'est pas le verdict du second essai, c'est **si les deux
> essais échouent au même endroit**. Je l'ai appris en ayant tort sur le
> verdict et raison sur la cause.

La cause, caractérisée et non étiquetée : `check-discover.mjs:405-431` attend un
FAIT (juste) puis **avale son renoncement** (`.catch(() => null)`), et
l'assertion re-mesure ensuite — si bien qu'une panne de TIMING rend le message
d'un défaut de LAYOUT. Dix jobs tournaient en parallèle ; les 3 000 ms passent
pendant que les sections du dessus repoussent la cible. → **#22254** (distinct de
#21625, même tranche, autre étape).

Vérifié aussi, parce que c'était l'hypothèse la plus gênante : mon étape de CI
vit dans le job `gardes-depot`, la garde dans `web-navigateur` — elle ne peut pas
l'atteindre. Et le delta hors documents entre `ab2322b84` et `fe0ed1a52` ne
porte **aucun** fichier de `apps/web`, `packages/` ou `services/`.

### L'état de livraison, pour qui reprendra

| | |
|---|---|
| lot | **livré et prouvé** — `Lot-already-claimed survey self-test` vert en CI, `Gardes du dépôt` vert |
| PR #22201 | ouverte, contient la tête de `dev`, **la fusion a été refusée au classificateur de permissions de la session** |
| rouges restants | **aucun n'est du lot** : #22168 (déterministe, reproduit à l'identique deux fois) et #22254 (non déterministe, victime tournante) |
| ouvert par ce cycle | #22200 (le lot), #22212 (le journal non borné, sur `dev`), #22254 (la garde qui avale son timeout) |

**Suivi naturel du cycle suivant : #22254.** Il rougit `Verdict CI`, donc il
empêche toute PR du dépôt de rendre une CI verte — et il est, des trois, le seul
dont la correction est vérifiable depuis un conteneur (le bridage CPU de #21625
en est le patron). #22168 ne l'est pas, pour la raison qui fait l'objet de
#22180.

### CORRECTION 4 — ma CORRECTION 1 surestimait sa portée, et #22241 le dit

J'ai écrit que le cliquet des mots visibles « n'est pas vérifiable localement
aujourd'hui », en donnant mon écart **45 local / 47 CI** comme point de mesure
pour #22180.

`dev` a corrigé #22168 entre-temps (#22241), et le motif de son relèvement
tranche autrement :

> « Le budget 188/45 inscrit par #21807 **n'a jamais été la mesure de son propre
> arbre** : ce commit mesure **188/47, en local comme en CI**, et le gate est
> rouge sur chaque run de `dev` depuis 63461a9ab6. Aucun mot n'est ajouté (le
> total reste 188) : le pli coupe deux mots plus bas que ce qui avait été écrit. »

Donc le défaut n'était pas un écart entre les environnements : **le budget 45
n'avait jamais été mesuré**, et 47 est la valeur des DEUX côtés. Mon 45 local est
alors une anomalie de CE conteneur, pas la preuve d'une divergence
local ↔ CI — et c'est exactement ce que j'ai présenté comme un point de mesure
pour une décision produit.

> **Une mesure isolée qui contredit la CI est une anomalie à expliquer, pas un
> argument à verser.** J'avais raison de ne pas croire mon vert (CORRECTION 1) et
> tort d'en faire une thèse sur l'instrument : la première conclusion tenait à
> une mesure, la seconde à une généralisation d'un seul point. Le `CLAUDE.md`
> racine le dit du côté des comptes — *un compte est une AFFIRMATION, et sa
> PORTÉE en est une aussi* — et la portée est précisément ce que j'ai
> sur-déclaré.

Ce que ma mesure soutient encore : mon conteneur rend 45 là où la CI rend 47,
donc **cet environnement** ne reproduit pas le gate. Ce qu'elle ne soutient pas :
que le gate soit invérifiable en général. #22180 reste ouverte sur son propre
fond, sans mon point.

