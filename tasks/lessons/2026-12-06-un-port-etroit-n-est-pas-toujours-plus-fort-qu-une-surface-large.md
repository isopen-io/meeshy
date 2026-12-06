## 2026-12-06 — Un port étroit n'est pas toujours plus fort qu'une surface large, et j'ai corrigé la surgénéralisation d'une issue par la surgénéralisation inverse

**Date** : 2026-12-06 · **Cycle** : 241 (#22161) · **Famille** : « écrire une
règle ne l'applique pas au lot qui l'écrit » · « une preuve a un PÉRIMÈTRE »

### Ce que j'ai bien vu

#22161 relevait douze suites passant, dans un objet de dépendances,
`rateLimiter: { checkLimit: async () => true }`, concluait « deux méthodes sur
sept, les cinq autres `undefined` », et prescrivait leur conversion à
`limiterInstanceDouble`.

**Onze des douze doublent un port STRUCTUREL que la production déclare**
(`Pick<SocketRateLimiter, 'checkLimit'>`, `CaptureRateLimiter` à une méthode) :
contre ce contrat, le double est COMPLET. Les convertir aurait élargi onze
doubles au-delà de ce que leur production peut toucher — et rendu INERTES leurs
témoins de refus, qui pilotent `checkLimit` par `mockResolvedValueOnce(false)`.
Cette partie est juste, et un audit adversarial l'a confirmée par mesure
indépendante.

### Ce que j'en ai déduit, et qui était faux dans le sens dangereux

J'ai écrit la règle inverse — « aucun champ de dépendance ne déclare la surface
complète » — et narrowé les trois sites qui la déclaraient, dont le paramètre de
`checkSocketRateLimit`.

`SocketRateLimiter` porte **quatre membres PRIVÉS**. Son type est donc NOMINAL :

```
TS2739: Type '{ checkLimit; spend; giveBack; getRateLimitInfo; reset; destroy;
  getTrackedCount; }' is missing the following properties from type
  'SocketRateLimiter': limits, cleanupInterval, localKey, cleanup
```

**Déclarer la classe n'exigeait pas « sept méthodes » : elle exigeait la vraie
instance.** C'est strictement plus fort, et c'est la propriété que mon narrowing
a supprimée. Après lui, ceci compilait, sans cast :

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

Et le pire : mon cliquet avait une moitié « aucun cast sur un champ de
limiteur ». En narrowant, **j'ai supprimé le fil de déclenchement que cette
moitié existait pour être** — sans cast à poser, elle passait trivialement aux
trois sites qu'elle devait garder. Les deux moitiés, ensemble, autorisaient la
forme qu'elles déclaraient impossible.

### Pourquoi je ne l'ai pas vu : ma preuve ne lisait pas les fichiers qu'elle prouvait

J'ai écrit cinq fois « `tsc` le prouve, aucun de ces sites ne portant de cast ».
Mesuré : `tsconfig.json` **exclut** `src/**/__tests__/**/*` et
`src/**/*.test.ts`, et `tsconfig.jest.json` pose `isolatedModules: true`, donc
ts-jest ne typecheque plus rien depuis #10203. Le seul typecheck des tests est
le cliquet #6160, qui **musèle `TS2322`, `TS2339`, `TS2345`, `TS2740`**.

| mutation d'un double | code | muet ? |
|---|---|---|
| `rateLimiter: {}` | `TS2741` | non |
| `{ checkLimit }` contre un port `spend` | `TS2353` | non |
| `checkLimit: () => true` (synchrone) | `TS2322` | **OUI** |
| le limiteur muet ci-dessus | *aucun diagnostic* | — |

Ma prémisse était vraie *par accident de code*, et le mécanisme de preuve que je
citais n'existait pas.

> **Avant d'écrire « `tsc` le prouve » d'un fichier de test, vérifier que le
> `tsconfig` invoqué le LIT** (`tsc -p … --listFiles | grep`). Une preuve dont
> le périmètre n'a pas été ouvert est une affirmation — et c'est exactement le
> reproche que je faisais à #22161.

### Et j'ai eu un VERT qui disait l'inverse, que je n'ai pas interrogé

À un moment j'ai lancé `tsc` avec, dans l'arbre, une sonde de l'auditeur qui
assignait un littéral complet à `SocketRateLimiter` — et j'ai lu **exit 0**.
C'était faux (reproduit ensuite : `TS2739`, exit 2), probablement un run abîmé
par l'OOM du conteneur. J'ai gardé ce vert comme un fait et je m'en suis servi
pour *pré-réfuter* l'audit avant de l'avoir lu.

> **Un vert qui contredit une attente ne pose aucune question** (le `CLAUDE.md`
> racine le dit des artefacts périmés : « un rouge pose une question, un vert
> n'en pose aucune »). Quand un vert m'arrange, le rejouer isolément, sur un
> fichier que j'ai écrit, est le minimum — surtout dans un conteneur qui vient
> de tuer un processus pour manque de mémoire.

### La règle que j'applique désormais

1. Devant un type de dépendance, demander **« qu'est-ce qu'il INTERDIT, et à
   qui ? »** — jamais « nomme-t-il ce qu'il emploie ? ». Une classe à membres
   privés interdit tout littéral : c'est une garde, pas une verbosité.
2. **Ne jamais narrower un type qui garde un seau de débit** sans mesurer ce que
   le port accepte et que la classe refusait. Les deux régimes sont des
   décisions : nominal là où le site PASSE le limiteur, structurel là où la
   suite PILOTE un refus.
3. Avant d'écrire « `tsc` prouve », **ouvrir le périmètre du `tsconfig`** et
   nommer le gate réel, codes muets compris.
4. **Un lot qui corrige la surgénéralisation d'une issue doit se relire contre
   sa propre généralisation**, dans le même commit. J'ai étendu « onze doubles
   sont complets contre leur port » en « donc aucun champ ne doit déclarer la
   classe » : la seconde phrase ne suit pas de la première, et elle ouvrait la
   porte que le lot prétendait fermer.
5. **Quand un audit adversarial contredit une de mes mesures, remesurer AVANT de
   répondre.** J'avais commencé à rédiger une réfutation sur la foi du vert
   ci-dessus ; la mesure m'a donné tort en trois lignes.
