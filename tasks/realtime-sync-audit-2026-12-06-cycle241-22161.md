# Cycle 241 — Deux prémisses fausses sur le même lot, et la seconde était la mienne (#22161)

**Date** : 2026-12-06 · **Branche** : `claude/limiteur-port-etroit-22161` ·
**PR** : #22255 · **Issue** : #22161 · **Instruit par** : #22029 (le cliquet
aîné), #21946 et #21945, cycle 240

## Comment ce cycle a choisi son lot

Cinquième fois de suite que la routine n'a pas eu à chercher : le cycle 240 avait
OUVERT #22161 en livrant #21946 et l'avait nommément désignée dans ses suivis.

Et pour la deuxième fois de suite, le premier travail a été de vérifier ce que
l'issue AFFIRMAIT. Le cycle 240 avait trouvé un bandeau de périmètre périmé ;
ici c'est la PRÉMISSE entière qui est tombée — **puis celle du lot, qui l'a
remplacée.**

### Le terrain

| relevé | mesuré |
|---|---|
| PR ouvertes touchant `gateway/src/{utils,socketio}` | une — #22209 (limiteur REST) ; #22179 est le doublon DIRTY de #21946 |
| branche existante pour #22161 | aucune |
| corollaire d'asymétrie (#5243) | rien à trancher |
| `dev-verte.mjs` | ROUGE, quatre jobs, tous épuisés par le cycle 240 (tranche de couverture annulée, sa projection, `Tests · web` chez #21984/#22024, tranche 2 Playwright) |
| binaires de la CI absents du conteneur | `heif-convert`, `avifenc`, `jpegtran` |
| **CI des PR** | **GELÉE** — voir § dédié |

## Prémisse 1 (celle de l'issue) : FAUSSE

#22161 relevait douze suites passant `rateLimiter: { checkLimit: async () => true }`
dans un objet de dépendances, concluait « deux méthodes sur sept, les cinq
autres `undefined` », et prescrivait leur conversion à `limiterInstanceDouble`.

**Onze des douze doublent un port STRUCTUREL que la production DÉCLARE** :

| production | port déclaré | sites |
|---|---|---|
| les dix surfaces d'appel | `Pick<SocketRateLimiter, 'checkLimit'>` | `call-preview-events` ×2, `call-recording-events`, `call-controls`, `call-control-gate`, `call-invite-events` ×2, `call-live-frame-events`, `call-reaction-events`, `call-moderation-events` |
| la capture | `CaptureRateLimiter` — UNE méthode | `contentCaptureNotices`, `ContentCaptureHandler` |
| `call-client-reports` | la classe | converti par #21946 |

Contre ce contrat, `{ checkLimit }` est COMPLET. Les convertir aurait élargi
onze doubles au-delà de ce que leur production peut toucher, ET rendu INERTES
leurs témoins de refus, qui pilotent `checkLimit` par
`mockResolvedValueOnce(false)`. **Confirmé par mesure indépendante de l'audit
adversarial**, qui a suivi chaque chemin d'aval et n'a trouvé aucun
contre-exemple.

Pourquoi l'issue s'est trompée : elle a cherché la perte **là où elle avait été
trouvée la fois précédente** (#22029, dans les doubles). Sa phrase
d'explication le dit sans le savoir — « leur chemin de production appelle
`checkLimit` EN DIRECT **au lieu de** passer par `checkSocketRateLimit` » — ce
qui range un fait de TYPE sous un accident d'implémentation.

## Prémisse 2 (la mienne) : FAUSSE AUSSI, et dans le sens qui ouvre une porte

J'en ai déduit la règle inverse — « aucun champ ne déclare la surface
complète » — et narrowé les trois sites qui la déclaraient
(`checkSocketRateLimit` et ses deux relais de passage) en
`Pick<SocketRateLimiter, 'spend'>`.

`SocketRateLimiter` porte **quatre membres PRIVÉS** (`limits`,
`cleanupInterval`, `localKey`, `cleanup`). Son type est NOMINAL :

```
TS2739: Type '{ checkLimit; spend; giveBack; getRateLimitInfo; reset; destroy;
  getTrackedCount; }' is missing the following properties from type
  'SocketRateLimiter': limits, cleanupInterval, localKey, cleanup
```

Déclarer la classe n'exigeait pas « sept méthodes » : **elle exigeait la vraie
instance.** Après mon narrowing, ceci compilait sans cast :

```ts
const muet: Pick<SocketRateLimiter, 'spend'> = {
  spend: async () => ({ allowed: true, window: 0, resetInMs: 0, clusterCounted: false }),
};            // un limiteur qui autorise TOUT SEAU
```

> **Un port étroit n'est pas toujours plus fort qu'une surface large.** Quand le
> type large est NOMINAL, le déclarer INTERDIT tout double écrit à la main ; le
> narrower échange cette interdiction contre une liste de méthodes. **Le
> narrowing est un resserrement de CONTRAT et un relâchement de GARDE**, et sur
> un seau de débit seul le second compte.

Et le pire : la seconde moitié de mon cliquet refusait un CAST. En narrowant,
**j'ai supprimé le fil de déclenchement qu'elle existait pour être** — sans cast
à poser, elle passait trivialement aux trois sites qu'elle devait garder. Les
deux moitiés, ensemble, autorisaient la forme qu'elles déclaraient impossible.

**Les trois narrowings sont REVERTIS.** Les deux régimes coexistent par
décision, et le cliquet gèle lequel s'applique où :

| régime | qui | ce qu'il permet | pourquoi |
|---|---|---|---|
| **NOMINAL** | `checkSocketRateLimit` + ses deux relais | la vraie instance SEULE | ces sites PASSENT le limiteur, ils ne pilotent aucun refus |
| **STRUCTUREL** | les dix surfaces d'appel, la capture | un double écrit à la main | leurs suites PILOTENT le refus |

## Et « `tsc` le prouve » était faux sur le MÉCANISME

J'ai écrit cinq fois que `tsc` prouvait la prémisse 1. Mesuré :
`tsconfig.json` **exclut** `src/**/__tests__/**/*` et `src/**/*.test.ts`, et
`tsconfig.jest.json` pose `isolatedModules: true`, donc ts-jest ne typecheque
plus rien depuis #10203. Le seul typecheck des tests est le cliquet #6160, qui
**musèle `TS2322`, `TS2339`, `TS2345`, `TS2740`**.

| mutation d'un double | code | muet ? |
|---|---|---|
| `rateLimiter: {}` | `TS2741` | non |
| `{ checkLimit }` contre un port `spend` | `TS2353` | non |
| `checkLimit: () => true` (synchrone) | `TS2322` | **OUI** |
| le limiteur muet | *aucun diagnostic* | — |

La prémisse était vraie *par accident de code* ; le mécanisme invoqué n'existait
pas. **Avant d'écrire « `tsc` le prouve » d'un fichier de test, vérifier que le
`tsconfig` invoqué le LIT** — c'est le reproche même que je faisais à #22161.

## Le vert que je n'ai pas interrogé

À 12:08 j'ai lancé `tsc` avec, dans l'arbre, une sonde de l'auditeur assignant
un littéral complet à `SocketRateLimiter`, et j'ai lu **exit 0** — puis je m'en
suis servi pour annoncer une réfutation de l'audit avant de l'avoir lu. Rejoué
isolément : `TS2739`, exit 2. Le run d'origine était probablement abîmé par
l'OOM du conteneur, qui s'était signalé dans la même sortie.

> **Un vert qui contredit une attente ne pose aucune question**, et c'est ce qui
> le rend coûteux. Le `CLAUDE.md` racine le dit des artefacts périmés : « un
> rouge pose une question, un vert n'en pose aucune ». Quand un vert m'arrange,
> le rejouer isolément est le minimum — surtout dans un conteneur qui vient de
> tuer un processus pour manque de mémoire.

## Le cliquet : TROIS règles, dont aucune ne subsume les autres

`__tests__/security/socket-limiter-dependency-port-ratchet.test.ts` +
`__tests__/helpers/socket-limiter-dependency-port-sweep.ts`

| règle | ce qu'elle refuse | pourquoi les autres ne la couvrent pas |
|---|---|---|
| **1 · gel des NOMINAUX** | affaiblir un site nominal en port structurel | le défaut que ma 1re rédaction a commis ; rien d'autre ne le voit, le narrowing compilant parfaitement |
| **2 · aucun `indécidable`** | les sept formes d'élargissement non résolubles (`& {…}`, `interface … extends`, union, intersection, alias ambigu, `Pick` à `keyof`) | un `indécidable` silencieux est indistinguable d'un vert pour la règle 1 |
| **3 · un double non TYPÉ vient d'un helper dérivé** | un littéral dont un cast — du champ OU de l'objet de deps ENTIER — annule la vérification | le cast est le seul contournement de la règle 1, et le cas DOMINANT de ces suites le pose six lignes sous le champ |

Les trois sont prouvées ROUGES sous la mutation qu'elles nomment ; la règle 3
nomme le fichier et la ligne exacte. Cinq témoins de non-vacuité et de
discrimination passent AVANT.

## Trois pièges du balayage, payés en le corrigeant

- **Un discriminant qui COUPE son entrée juge une autre entrée que la sienne.**
  Lire le type par `[^;,}]+` tronquait `Pick<SocketRateLimiter, 'checkLimit'>` à
  sa virgule, donc publiait `indécidable` les dix sites les plus conformes du
  dépôt. Le type se lit par ÉQUILIBRAGE des chevrons.
- **Une PORTÉE est une affirmation.** Le dépôt porte DEUX classes de limiteur ;
  cinq handlers déclarent `limiter: RateLimiter` (le REST). Les publier
  `indécidable` les faisait rougir une règle qui ne les concerne pas.
- **Une carte d'alias PLATE rend un verdict non déterministe.** Clé = nom nu,
  dernier fichier gagnant, tests compris : un `export type …RateLimiter` dans un
  harnais certifiait `structurel` une déclaration de production, et le verdict
  dépendait de l'ordre de `readdirSync`.

Et, du premier relevé : **la racine d'une largeur de surface n'est pas forcément
un champ** — le site le plus large du dépôt finissait par une VIRGULE, dans une
liste de paramètres.

## La CI des PR est GELÉE, et un `check_suite.completed` ne le dit pas

Le premier run de la PR a rendu **18 check-runs tous `skipped`**, noms encore
porteurs de `${{ matrix… }}` (signature d'un job sauté avant expansion) :
`ci.yml` ne se déclenche sur `push` que pour `main` et `dev`, et ses jobs
portent une garde `PR_CI_GEL`. `mergeable_state` lisait `clean` **précisément
parce que rien n'était ni en attente ni rouge**, et un événement
`check_suite.completed` est arrivé là-dessus.

> **Une suite SAUTÉE est verte, donc son silence ne prouve rien** (#21126) —
> ici à l'échelle d'un WORKFLOW ENTIER. Le discriminant n'est pas la conclusion
> du `check_suite` mais le compte des check-runs réellement JUGÉS. La pratique
> du dépôt est `workflow_dispatch` sur la branche, et une PR voisine (#22209) le
> montre : un run `workflow_dispatch` à côté d'un run `pull_request` sauté.

## Preuve

| gate | verdict |
|---|---|
| `tsc --noEmit` (gateway) | **vert** |
| `socketio/__tests__/` + `utils/__tests__/socket-rate-limiter*` + les deux cliquets | **160 suites / 2068 témoins verts** |
| les trois règles du cliquet | **rouges sous mutation, vertes sur l'arbre** |
| suite ENTIÈRE du gateway | **3339/3346 suites, 48242/48261 témoins** — les 7 rouges attribués : 6 aux binaires absents (17 témoins, reconfirmés à part), 1 au typecheck tué par l'OOM (vert au rejeu) |
| `gateway-file-size-budget`, dette `any`, `claude-md-paths`, journaux | **verts** |
| `apps/web` · `capture-ledger` (garde inter-paquets lisant `socket-rate-limiter.ts`) | **7/7 verts** |
| CI `workflow_dispatch` | à relancer sur le commit corrigé |

## Suivis ouverts

- **#22161 est fermée par CORRECTION de sa prémisse**, pas par exécution de son
  plan : les onze conversions ne doivent PAS être faites.
- **La divergence de SIGNATURE reste muette** (`TS2322` musclé par #6160) :
  aucun gate ne voit un double dont une méthode est restée synchrone. Hérité de
  #22029, inchangé, et désormais ÉCRIT avec son mécanisme.
- **Les deux cliquets du limiteur ne sont pas dans la voie de parité** (124
  entrées, aucune ne nomme « limiter ») : ils ne rougissent pas au premier job.
  Dette antérieure.
- **#22130** — les 118 doubles partiels de quatre modules de constantes pures.
  **À relire sous la règle de ce cycle avant d'être exécuté** : si l'un de ces
  modules est consommé par un port structurel, le même renversement s'applique ;
  et si l'un est une classe à membres privés, le narrowing y serait le même
  piège.
- **C5–C7 de l'audit** (cosmétiques, non traités) : le balayage peut rougir sur
  un champ écrit dans un commentaire de bloc sans préfixe `*` ;
  `NOMINAUX_GELES` apparie par FICHIER et non `fichier:ligne` ; le témoin de
  non-vacuité s'adosse à un nom de fichier.
- **Suivi S6 du cycle 240**, **divergence de clé `ReactionHandler` /
  `AttachmentReactionHandler`**, **`LOCATION_LIVE_STOP` idempotent**, **#22060**,
  **#21993**, **#21661**, **#21721**, **#21625 pt 2**, **#21683** — intacts.
