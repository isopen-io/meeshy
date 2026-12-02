# 2026-11-28 — Une affirmation de fraîcheur est une affirmation sur une TOPOLOGIE (#20780)

**Date** : 2026-11-28 · **Branche** : `claude/separation-cache-topologie-20780` · **Issue** : #20780
**Source** : audit adversarial de #20711 (constat F10), qui venait d'étendre ce cache
à une SECONDE garde de confidentialité.

## Le défaut

`socketio/separatedRooms.ts` tient le cache des séparations dans un `Map` de
MODULE, et son doc-comment affirmait :

> « La fraîcheur ne tient donc pas au TTL mais à l'INVALIDATION … Le TTL reste
> comme second filet, jamais comme garantie. »

`invalidateSeparationAround` n'est appelée que par les deux écrivains de
`blockedUserIds`, donc **uniquement dans le processus qui a SERVI l'écriture**.
La phrase était vraie sur UNE réplique et fausse au-delà : sur la réplique qui
n'a pas servi l'écriture, la garantie réelle EST le TTL — les 5 secondes que la
phrase présente comme un simple filet. Ce que la fenêtre laisse passer est du
CONTENU : le texte et les médias d'un commentaire, ou la source republiée,
livrés à qui vient de bloquer.

## Ce que la mesure a tranché, et pourquoi elle renverse le choix évident

L'issue instruisait trois formes et demandait de DÉCIDER avant d'écrire. Deux
mesures ont décidé.

| mesure | résultat |
|---|---|
| répliques de passerelle déclarées, **tous** les composes et scripts | **zéro** — aucun incident possible aujourd'hui |
| un bus d'invalidation inter-réplique existe-t-il ? | non, mais l'IDIOME oui : `AgentAdminRelay` (abonné dédié, `lazyConnect`, `connect()` avant `subscribe()`, `stop()`) et `CacheStore.publish` |

La seconde rendait la forme 1 (Redis pub/sub) bien moins chère que mon premier
jet ne l'estimait — **et c'est la mesure qui l'a quand même écartée** :

> **Aucune des formes 1 et 2 ne rendrait la phrase inconditionnelle.** Un bus
> Redis a son propre état BAS — `REDIS_URL` absent en développement, bus tombé,
> abonné décroché — où la fraîcheur retombe sur le TTL de toute façon. Le
> doc-comment devait donc être réécrit sous les TROIS formes, et c'est la
> TOTALITÉ du critère de fin de l'issue.

S'y ajoute qu'un abonné Redis permanent coûte une surface opérationnelle
(connexion, reconnexion, mode dégradé silencieux) pour un bénéfice présent nul,
et que l'issue place elle-même ce travail « AVANT, ou DANS, celui qui ajoute une
seconde passerelle ».

## Ce que la forme 3 seule ne fait pas

Elle corrige une prose. Or **une prose se périme par le MÊME mécanisme que la
garantie qu'elle décrit**, et l'issue l'écrit elle-même : « une affirmation de
fraîcheur se périme quand la topologie change — sans qu'une ligne de code
bouge ». Personne ne relit le doc-comment d'un cache en ajoutant une réplique.

> **Quand une affirmation dépend d'une propriété du DÉPLOIEMENT, corriger
> l'affirmation ne la protège pas : il faut garder la propriété.**

D'où le second livrable : un cliquet sur la TOPOLOGIE
(`__tests__/unit/config/separation-cache-single-gateway-20780.test.ts`). Une
passerelle déclarant plus d'une réplique — dans un compose ou par `--scale` —
rougit chez celui qui l'écrit, en nommant la conséquence et les deux remèdes.
C'est ce qui exécute **mécaniquement** la dernière ligne du critère de fin de
#20780 — « le lot qui ajoute une seconde passerelle CITE cette issue » — au lieu
de l'espérer.

Et il garde la topologie, **pas le mécanisme** : le jour où la forme 1 ou 2 est
écrite, c'est `REPLIQUES_AUTORISEES` qui s'ouvre, avec la raison qui l'autorise.

## La portée du balayage, qui est une affirmation comme les autres

Mon premier relevé a cherché `replicas` dans `docker-compose*.yml` **à la
racine** et conclu « zéro ». La conclusion était juste et la portée fausse : les
composes vivent dans `infrastructure/docker/compose/`, et c'est un gate voisin
qui l'a montré. Remesuré :

| | |
|---|---|
| fichiers de compose du dépôt | **13** |
| dont LIENS de la racine vers `infrastructure/docker/compose/` | **4** — les lire tous compterait quatre fois les mêmes services |
| dont INSTANTANÉ daté (`docs/infrastructure/snapshots/`) | **1** — une photo du 2026-01-25, qui ne se déploie pas |
| déployables, donc balayés | **8** |
| services de passerelle qu'ils déclarent | **4** (`gateway` ×3, `gateway-staging`) |

Et le discriminant de SERVICE est borné à la section `services:` : `prod` et
`staging` déclarent `gateway_uploads` / `gateway_sounds` sous `volumes:`, que
« le nom contient gateway » prendrait pour des passerelles. **Un inventaire qui
compte des volumes pour des répliques est une affirmation fausse sur le monde,
pas une garde** — et c'est la mutation 3 ci-dessous qui le prouve.

## Preuve

**ROUGE prouvé dans les TROIS sens :**

| mutation | verdict |
|---|---|
| `deploy.replicas: 2` sur `gateway` de la prod | 1 rouge, avec la conséquence et les deux remèdes dans le message |
| un script portant `--scale gateway=3` | 1 rouge sur la porte DISJOINTE des scripts — un compose juste ne la couvre pas |
| le discriminant perd sa portée `services:` | le témoin de CADRAGE tombe, en nommant les 4 VOLUMES qui entreraient comme passerelles |

```
npx jest …/separation-cache-single-gateway-20780   → 4/4
npx jest …/journal-one-file-per-entry-guard        → 18/18 (la décision est UNE entrée, la carte la porte)
npx tsc --noEmit -p tsconfig.json (passerelle)     → 0 erreur
voie de parité de la passerelle                    → 115/118 suites, 2207/2211 témoins
```

Les 4 restants sont les HEIC documentés par le `CLAUDE.md` racine
(`heif-convert` absent des conteneurs de session, installé par la CI).

## Ce que ce lot ne fait pas

**Aucun bus d'invalidation n'est écrit**, et aucune ligne de comportement ne
change : le cache, son TTL, son éviction et ses deux écrivains sont intacts. Le
lot rend vraie une phrase qui était fausse, et rend rouge le changement qui la
rendrait fausse à nouveau. Si le porteur préfère la forme 1 dès maintenant,
l'idiome est identifié et le cliquet de ce lot reste utile.

**Le TTL n'est pas abaissé** : c'est un arbitrage de charge qu'aucune mesure ne
demande tant qu'il n'y a qu'une réplique, et qui dégraderait les sept diffusions
de CONTENU pour lesquelles ce cache existe.
