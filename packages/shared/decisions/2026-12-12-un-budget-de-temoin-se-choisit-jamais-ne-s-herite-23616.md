## 2026-12-12 : Un budget de témoin se CHOISIT, il ne s'hérite jamais — chaque projet de test déclare le sien, un cliquet refuse qu'il le réhérite (#23616)

**Date** : 2026-12-12 · **Issue** : #23616 · **Statut** : appliqué

### Contexte

`Tests · shared` a dépassé les 5 000 ms **deux fois** sur `dev` sans qu'une ligne
de `packages/shared` ait changé (runs 48856868778 et 49020610657), la seconde
fois à la tête de la branche :

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé si et seulement s'il est un emoji, sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

Les deux fois, **13 587 témoins sur 13 588 étaient verts** et il n'y avait aucun
défaut de sticker : le rouge nommait le témoin le plus LENT, pas une cause.

`packages/shared/vitest.config.ts` ne déclarait pas `testTimeout` : ses témoins
couraient sous le **défaut de vitest** — une valeur mesurée contre aucune suite
de ce dépôt.

### La mesure qui tranche

**Un délai d'attente en temps de MONTRE, sous concurrence, mesure la CHARGE DU
RUNNER et non le code.** Mesuré sur 4 cœurs le 2026-12-12 :

| témoin | isolé | en suite | facteur |
|---|---|---|---|
| `sticker-catalogue.test.ts` | **185 ms** | **2 164 ms** | **11,7×** |
| `glory-frames-generated.test.ts` | 589 ms | 724 ms | 1,2× |
| `ci/socket-event-emitter-gate.test.ts` | 1 232 ms | 1 391 ms | 1,1× |

La contention n'est ni uniforme ni prévisible — elle dépend de ce qui tourne en
même temps. C'est pourquoi la suite reste VERTE en local (541/541) pendant que la
CI tombe : le facteur se tire au sort à chaque run, et un runner plus étroit tire
plus haut.

### Décision

**Chaque projet de test du dépôt DÉCLARE le budget de ses témoins, et un cliquet
refuse qu'un projet le réhérite** (`packages/shared/__tests__/ci/witness-budget-chosen-gate.test.ts`).

| projet | budget | où il se décide |
|---|---|---|
| `packages/shared` (vitest, 541 fichiers) | **30 000 ms** | `vitest.config.ts` |
| `services/agent` (jest, 53 suites) | **10 000 ms** | `jest.config.json` |
| `services/gateway` (jest, 3 461 suites) | 10 000 ms | `jest.setup.js:4` (inchangé) |
| `services/gateway` · status-tests | 30 000 ms | `jest.config.status-tests.json` (inchangé) |

30 s = **21,6×** le témoin non déclaré le plus lent de la suite (1 391 ms) — le
même ordre de grandeur de marge que le raisonnement déjà ratifié pour
`behaviour-matrix.test.ts` (60 s pour 4,2 s), et la valeur que le dépôt emploie
déjà pour un budget généreux. 10 s pour `services/agent` = **22,8×** son témoin
le plus lent (439 ms), et la valeur que l'autre projet jest a choisie.

Les quatorze témoins qui déclarent déjà le leur (30 s à 120 s) gardent le leur :
le réglage ne porte que sur les **9 508** qui ne demandent rien.

### Pourquoi un cliquet, et non un quinzième budget déclaré

La classe était connue du dépôt depuis le **cycle 61 bis** : le commentaire de
`__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot pour mot
(« piste n°3, restée ouverte quatre cycles ») et prévient qu'elle est « une bombe
à retardement pour tout lot un peu large », le budget se resserrant à chaque
fichier de test ajouté.

Elle a été soldée **site par site** — et la **quatorzième fois est tombée le jour
même de ce lot** : #23416 a posé `30_000` sur le témoin ci-dessus, pendant que
9 508 autres continuaient d'hériter. **Deux remèdes au même défaut, le même jour,
l'un sur le site et l'autre sur la classe** : c'est la démonstration la plus
nette qu'un site soldé ne ferme rien.

> Solder un site ne ferme pas la classe — **leçon 261** appliquée à un budget :
> une énumération tenue à la main porte une seconde affirmation (« ce sont LES
> sites ») que personne ne vérifie. Un commentaire, lui, explique le site où il
> vit ; il n'a aucun moyen d'atteindre les 9 508 autres.

### Le site de la DÉCISION n'est pas forcément le fichier de configuration

La passerelle CHOISIT son budget depuis toujours, mais **pas dans sa
configuration** : `jest.setup.js` appelle `jest.setTimeout(10000)`, et
`jest.config.json` ne porte aucun `testTimeout`. Un cliquet qui ne lirait que les
configurations l'accuserait à tort. Il résout donc le budget **EFFECTIF** — la
configuration, ou l'un de ses fichiers d'amorçage. La mutation qui retire
`jest.setTimeout` de l'amorçage le fait tomber en nommant les deux configurations
de la passerelle : c'est la preuve que le crédit est rendu là où la décision vit.

### Alternatives écartées

- **Déclarer un quinzième budget sur le seul témoin tombé.** C'est ce que le
  dépôt a fait quatorze fois ; la classe est restée ouverte quatre cycles.
- **Borner le balayage Unicode.** Sa preuve porte « sur tout l'Unicode » :
  1 114 112 appels au lecteur de clé. Le borner l'affaiblirait — on ne resserre
  pas une preuve pour verdir un runner. (#23416 l'a mesuré de son côté : la
  boucle sans tableau intermédiaire ne gagne que 13 %.)
- **`isolate: false`** (vitest l'annonce 15,8 à 17,5 s plus rapide). C'est un
  autre lot : il change le partage d'état entre fichiers et demande sa propre
  validation.
- **Toucher `hookTimeout`.** Aucune mesure ne le met en cause.

### Conséquences

- Un blocage réel tombe toujours — 30 s plus tard, et une fois.
- Le coût de la suite ne change pas : **64,4 s** sur l'arbre fusionné.
- La durée d'un témoin n'est plus gardée par un délai d'attente ; elle se lit sur
  la durée de la suite, visible à chaque run.
