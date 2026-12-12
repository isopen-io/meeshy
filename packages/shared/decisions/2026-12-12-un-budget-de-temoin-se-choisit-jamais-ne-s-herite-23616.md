# Un budget de témoin se CHOISIT, il ne s'hérite jamais (#23616)

**Date** : 2026-12-12 · **Issue** : #23616 · **Statut** : appliqué

## Contexte

`dev` était ROUGE à sa tête (`02593b7d`, run 49020610657, verdict du
2026-12-12T20:27Z) sur `Tests · shared` :

```
FAIL __tests__/sticker-ref.vectors.test.ts
  > un point de code seul fait une clé si et seulement s'il est un emoji, sur tout l'Unicode
  TestTimeoutError: Test timed out in 5000ms.
```

Il n'y avait **aucun défaut de sticker**. Le même témoin passe en **1 462 ms**
sur un conteneur au repos, et la suite entière y rend **540/540 fichiers et
13 588/13 588 témoins verts en 73 s**. Il a dépassé parce que la CI met les 540
fichiers de cette suite en concurrence sur le CPU d'un runner : facteur de
contention mesuré **≥ 5 000 / 1 462 = 3,42×**.

`packages/shared/vitest.config.ts` ne déclarait pas `testTimeout` : ses 13 588
témoins couraient sous le **défaut de vitest, 5 000 ms** — une valeur mesurée
contre aucune suite de ce dépôt.

## Décision

**Chaque projet de test du dépôt DÉCLARE le budget de ses témoins, et un cliquet
refuse qu'un projet le réhérite** (`packages/shared/__tests__/ci/witness-budget-chosen-gate.test.ts`).

| projet | budget | où il se décide |
|---|---|---|
| `packages/shared` (vitest, 541 fichiers) | **30 000 ms** | `vitest.config.ts` |
| `services/gateway` (jest, 3 461 suites) | 10 000 ms | `jest.setup.js:4` (inchangé) |
| `services/gateway` · status-tests | 30 000 ms | `jest.config.status-tests.json` (inchangé) |
| `services/agent` (jest, 53 suites) | **10 000 ms** | `jest.config.json` |

30 s pour `packages/shared` = **13,9×** son témoin non déclaré le plus lent
(2 164 ms, `sticker-catalogue.test.ts`) — le même ordre de grandeur de marge que
le raisonnement déjà ratifié pour `behaviour-matrix.test.ts` (60 s pour 4,2 s),
et la valeur que le dépôt emploie déjà pour un budget généreux. 10 s pour
`services/agent` = 22,8× son témoin le plus lent (439 ms), et la valeur que
l'autre projet jest a choisie.

Les treize témoins de `packages/shared` qui déclarent déjà le leur (30 s à
120 s) gardent le leur : le réglage ne porte que sur ceux qui ne demandent rien.

## Pourquoi un cliquet, et non un quatorzième budget déclaré

La classe était connue du dépôt depuis le **cycle 61 bis** : le commentaire de
`__tests__/vectors/behaviour-matrix.test.ts:467` la décrit mot pour mot
(« piste n°3, restée ouverte quatre cycles »), et prévient qu'elle est « une
bombe à retardement pour tout lot un peu large », le budget se resserrant à
chaque fichier de test ajouté. Elle a été soldée **site par site**.

Relevé AST à l'ouverture de #23616 : **13 témoins sur 9 519 déclaraient un
budget**, et **deux témoins non déclarés étaient plus LENTS que celui qui est
tombé** (2 164 ms, 2 134 ms). Au facteur mesuré, le rouge suivant était déjà
chargé — il n'avait pas encore été tiré.

> **Un délai d'attente en temps de MONTRE, sous concurrence, mesure la CHARGE DU
> RUNNER et non le code.** Il ne rougit jamais seul, seulement en suite, et son
> message désigne le témoin le plus lent au lieu d'un défaut, qui n'existe pas.
> Le dépôt paie deux fois : le cycle perdu, et la lecture qui part chercher une
> régression là où il n'y en a aucune.

Solder un site ne ferme pas la classe — c'est la **leçon 261** appliquée à un
budget : une énumération tenue à la main porte une seconde affirmation (« ce sont
LES sites ») que personne ne vérifie.

## Le site de la DÉCISION n'est pas forcément le fichier de configuration

La passerelle CHOISIT son budget depuis toujours, mais **pas dans sa
configuration** : `jest.setup.js` appelle `jest.setTimeout(10000)`, et
`jest.config.json` ne porte aucun `testTimeout`. Un cliquet qui ne lirait que
les configurations l'accuserait à tort. Il résout donc le budget **EFFECTIF** —
la configuration, ou l'un de ses fichiers d'amorçage. La mutation qui retire
`jest.setTimeout` de l'amorçage le fait tomber en nommant les deux
configurations de la passerelle : c'est la preuve que le crédit est bien rendu
là où la décision vit.

## Alternatives écartées

- **Déclarer un quatorzième budget sur le seul témoin tombé.** C'est ce que le
  dépôt a fait treize fois ; la classe est restée ouverte quatre cycles, et deux
  témoins plus lents attendaient déjà.
- **Borner le balayage Unicode.** Sa preuve porte « sur tout l'Unicode » :
  1 114 112 appels au lecteur de clé, dont 1 331 ms sur les 1 462 ms mesurés
  (l'allocation du tableau pèse 38 ms, les bornes 83 ms). Le borner
  l'affaiblirait — on ne resserre pas une preuve pour verdir un runner.
- **`isolate: false`** (vitest l'annonce 15,8 s à 17,5 s plus rapide). C'est un
  autre lot : il change le partage d'état entre fichiers et demande sa propre
  validation.
- **Toucher `hookTimeout`.** Aucune mesure ne le met en cause.

## Conséquences

- Un blocage réel tombe toujours — 30 s plus tard, et une fois.
- Le coût de la suite ne change pas : **72,4 s** après, contre 73,25 s avant.
- La durée d'un témoin n'est plus gardée par un délai d'attente ; elle se lit sur
  la durée de la suite, visible à chaque run.
