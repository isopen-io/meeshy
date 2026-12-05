## Une garde qui dépend du contexte asynchrone d'un hook SE TAIT quand le runner change — et un rouge local n'accuse pas forcément le dépôt (2026-12-05, #21472)

La garde anti-cascade du web (`apps/web/src/test-support/act-leak-guard.ts`,
#9509) tenait sa PROPRIÉTÉ des `act()` d'un `AsyncLocalStorage` posé par
`enterWith` dans le `beforeEach` global, relu depuis le corps du témoin.

Mesuré le 2026-12-04, même dépôt, même fichier, deux runners :

```
bun 1.3.14 (épinglé par la CI)        → IN_BODY=hook      → la garde tient
bun 1.4.4  (conteneurs de session)    → IN_BODY=undefined → la garde NE TIENT RIEN
```

Sous 1.4.4, `owners.getStore()` rend `undefined` dans le corps du témoin ET
dans `afterEach` : chaque hook et le corps tournent dans des contextes
asynchrones frères. Les DEUX mécanismes de la garde tombaient avec lui, dont
celui qui n'en avait aucun besoin :

```ts
return owner !== undefined && isThenable(result) ? hold(owner, result, …) : result;
//     ^^^^^^^^^^^^^^^^^^^^^ sans propriétaire, AUCUNE portée n'est inscrite,
//                           donc `afterEach` n'a jamais rien à refermer.
```

Une garde qui ne garde plus ne rend aucun rouge : elle laisse passer. Le seul
témoin qui s'en plaignait — le sien — le disait par un compte inexpliqué
(`expect(pass).toBe(3)` reçu `0`), et c'est ce compte qui a fait conclure, au
cycle 229, que « la garde anti-cascade est rouge sur `dev` ». Elle est VERTE
sur `dev` : elle est rouge dans un conteneur, et ce n'est pas la même phrase.

> **Un mécanisme qui n'a pas besoin d'une capacité ne doit pas être branché
> dessus.** La fermeture forcée se contente du compteur de module (`current`) ;
> elle était pourtant gardée par le propriétaire, et donc perdue avec lui. La
> question à poser à toute garde à deux mécanismes : **lequel survit à la perte
> de la capacité du plus exigeant ?** — et si la réponse est « aucun », c'est un
> défaut de câblage, pas de conception.

> **Et une garde qui ne peut pas tout tenir doit le DIRE.** Son témoin MESURE
> désormais le régime (sonde `0-propriete-du-contexte.fixture.ts`) et affirme
> celui que l'hôte permet, au lieu d'échouer sur un compte que personne ne sait
> lire. S'y ajoute un témoin qui ne parle plus de noms d'erreur mais du DÉGÂT —
> « un dépassement ne fauche plus le fichier suivant en entier » : c'est la
> seule mesure qui dirait qu'une garde a cessé de garder, parce qu'elle ne
> dépend d'aucun de ses mécanismes.

### Le corollaire de lecture, qui vaut pour tout rouge local

Le `CLAUDE.md` racine énumère les rouges locaux qui n'accusent pas le dépôt :
trois artefacts à reconstruire, un binaire système absent. En voici une
cinquième espèce, qui ne se répare par aucune commande : **le runner n'est pas
le même.** La CI épingle `BUN_VERSION: 1.3.14`, les conteneurs de session
tournent sous le bun courant.

> Avant d'écrire « cassé sur `dev` », rejouer le témoin sous le bun que la CI
> ÉPINGLE — `curl` de la release, deux minutes — ou lire le job de `dev`
> lui-même. Le discriminant est une version, et il ne se lit pas dans le code.

### Ce que la même session a mesuré en passant, et qui corrige l'issue

#21472 attribuait 200 témoins rouges de `Tests · web` à une CASCADE partie de
`top-band-hold.test.tsx`. Mesuré sur le job de `dev` lui-même
(run 47434267699, sha `0c05d8a8`, aucun rapport avec la PR incriminée) :

```
PR #21463 : 200 fail / 37 356    dev nu : 200 fail / 37 368
ensembles de rouges : IDENTIQUES, 200/200
```

Et dans l'ORDRE du run : le premier rouge est au fichier **748**
(`top-band-hold`), les suivants au **2761**. Les 2 012 fichiers entre les deux
sont verts. **Il n'y a pas de cascade** : il y a un rouge isolé, et une grappe
de queue sans rapport, l'une et l'autre préexistantes sur `dev`.

> **« Ces deux rouges se suivent » n'est pas « celui-ci cause celui-là ».** La
> mesure qui tranche est l'ORDRE DU RUN, pas l'ordre du rapport final : le
> journal de CI numérote ses fichiers, et 2 012 verts entre deux rouges ferment
> la question en une commande.
