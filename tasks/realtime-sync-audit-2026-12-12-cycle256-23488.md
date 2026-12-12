# Cycle 256 — le troisième volet : un cliquet pour les singletons de MODULE (#23488)

**Date** : 2026-12-12 · **Branche** : `claude/cliquet-singleton-temoin-23488` ·
**Issue** : #23488 · **Milestone** : « La CI de dev rend son verdict sans jamais caler
sur un miroir » ·
**Instruit par** : le cycle 255 (#23493), qui ferme son lot en disant « fermer la classe
demande un cliquet, pas un épinglage de plus — #23488 »

## Comment ce cycle a choisi son lot

Le cycle 255 a corrigé, par un épinglage, la régression que son propre épinglage du cycle
précédent avait causée. Il a nommé la suite exacte, et la nomme comme une CLASSE : trois
rouges de `dev` en une nuit, deux singletons, trois correctifs locaux, et toujours aucune
garde. `node scripts/ci/lot-libre.mjs 23488` rend **LIBRE**.

## Ce que les deux cliquets existants ne pouvaient pas voir

Le dépôt a déjà deux gardes de cette famille, et leur forme est éprouvée :
`check-test-prototype-restoration.mjs` (#21718) et `check-test-global-restoration.mjs`
(#21721). **Aucune des deux ne pouvait attraper les rouges de la nuit**, et la raison
n'est pas un oubli — c'est leur définition :

| le rouge | le singleton | pourquoi il passe entre les deux cliquets |
|---|---|---|
| #23475 | `document.documentElement.lang` | le cliquet des globals ne lit que les racines à profondeur UN (`window.X`, `document.X`) ; `lang` vit à profondeur DEUX, sous `document.documentElement`, qui n'est pas un identifiant |
| #23487, puis #23493 | `sessionStore.session.status` | ni un prototype, ni un global : un magasin de MODULE, hors du domaine des deux |

Et la session est la plus chère des deux : `appQueryClient` s'abonne au magasin et **vide
tout le cache** à chaque changement d'identité (`lib/api/query-client.ts`). Une session
laissée posée n'est pas une fenêtre, c'est un **état permanent** pour tous les fichiers
suivants du processus `bun test`.

## La propriété gardée, et pourquoi elle n'a qu'un côté

> Un fichier de témoins qui ÉCRIT un état vivant dans un singleton partagé par tout le
> processus `bun test` le REND dans un hook de sortie du même fichier.

#23488 hésitait entre garder l'ÉCRIVAIN et garder le LECTEUR (« il garde le LEAKER sans
garder le LECTEUR »). Le tranchage est que **garder l'écrivain suffit** : si chaque
écrivain rend, aucun lecteur n'hérite de rien. Un cliquet du lecteur ne serait nécessaire
que pour les écrivains qui ne PEUVENT pas rendre, et il n'y en a aucun.

## Trois formes comptées, zéro table à périmer

1. **Le DOM profond** — `document.documentElement.lang` / `.dir`.
2. **`<ident>Store.setState(…)` où `<ident>Store` est IMPORTÉ.** Sous zustand, `setState`
   est toujours une écriture. L'exigence d'import est ce qui distingue le magasin de
   module d'une instance locale : `analytics-consent.test.ts` déclare son propre
   `const sessionStore = createSessionStore(…)`, qui ne fuit nulle part.
3. **`<ident>Store.getState().m(…)` dont la valeur est JETÉE.** Un appel dont on ne lit
   pas le résultat est là pour son EFFET ; un lecteur, on le lit
   (`expect(store.getState().peersOf('c'))`). **Ce discriminant est syntaxique**, donc il
   n'a aucune liste de mutateurs à tenir à jour — et il attrape `establish()`,
   `clearSession()`, `put()`, les trois formes les plus fréquentes.

## La mesure qui a tranché la forme du RENDU — et qui dit l'inverse de son aîné

Le cliquet des globals DOIT distinguer la restauration de la pose, les deux s'écrivant
`window.X = quelqueChose` : il relève donc les originaux SAUVÉS. La tentation était de
copier ce relevé. **La mesure l'a écarté :**

| forme du rendu, sur les 152 écritures en hook de sortie de la suite | compte |
|---|---|
| un LITTÉRAL de l'état par défaut du magasin (`NO_EFFECTS`, `{ session: { status: 'anonymous' } }`, `{ pending: null, … }`) | **151** |
| une CAPTURE de l'original | **1** |

Exiger une capture accuserait **151 sites corrects** — et rendre le défaut du module
remet bien le singleton dans l'état où le fichier l'a trouvé. Un faux positif coûte la
créance du cliquet entier (#21718), donc le tranchage penche toujours du même côté.

Le faux négatif que cela laisse — un hook de sortie qui poserait une valeur NON par
défaut — a été mesuré sur la cible la plus chère : les **20** hooks de sortie qui écrivent
`sessionStore` rendent tous `anonymous`, `clearSession()` ou une capture. Aucun.

## La population, et ce que ce lot en ferme

| mesure | avant | après |
|---|---|---|
| fuites de singleton de module | **86** dans **76** fichiers | **47** dans **41** fichiers |
| dont `sessionStore` | 19 | **0** |
| dont `documentElement.lang` | 16 | **0** |
| dont `documentElement.dir` | 4 | **0** |

Les trois cibles portées à zéro entrent dans `ZERO_ABSOLU` : aucune ligne tolérée, dans
aucun fichier. Les 47 restantes entrent dans `TOLERES`, table qui ne fait que DÉCROÎTRE et
qui refuse les deux sens de l'écart — pour que la réparation d'un fichier ne puisse jamais
couvrir le manquement neuf d'un autre.

Les 19 de `sessionStore` confirment, de première main, le chiffre que #23488 annonçait
(« 19 fichiers posent `status: 'guest'`, 13 ne le restaurent dans aucun hook de sortie ») :
le relevé par restauration en trouve 19 écrivains fautifs.

## Le helper est APPELÉ, pas préchargé — et c'est la mesure de #23475 qui l'impose

L'autre forme était un `afterEach` dans un module du `preload` de `bunfig.toml`, comme
`presence-isolation.ts`. Elle rend la famille entière d'UNE ligne, et c'est pour cela
qu'elle était tentante. Elle **retirerait sa valeur aux fichiers qui la posent dans un
hook d'installation et la relisent dans leurs corps** : sept fichiers font cela pour la
langue (#23475), et le chevauchement entre fichiers est mesuré (#21431).

Un fichier DEMANDE donc l'isolation — `isolateSessionStore()`,
`isolateInterfaceLanguage()` — elle ne lui est pas imposée. Le `afterAll` est au BORD du
fichier, jamais dans le corps d'un témoin : c'est l'endroit où rendre ne coûte rien, et
c'est exactement la conclusion du cycle 255.

## Les deux exemptions sont VÉRIFIÉES — sans quoi le cliquet afficherait un vert creux

Un cliquet qui exempte sans vérifier son exemption est pire qu'absent, parce qu'il parle.

- `RESTAURES_AU_PRELOAD` (`presenceStore`, `endToEndRegimeLedger`) exige que le module qui
  les rend soit **encore dans le `preload` de `bunfig.toml`**. Un retrait de `bunfig.toml`
  fait tomber l'exemption avec lui.
- `HELPERS_DE_RENDU` exige que le helper **écrive encore ses cibles** dans un hook de
  sortie. Vider le corps d'`isolateSessionStore` rougit.

## Preuve

| mesure | résultat |
|---|---|
| `check-test-singleton-restoration.mjs --self-test` | **17 invariants, 0 rouge** |
| le cliquet sur la tête de la branche | **vert** — 47 fuites, toutes au cliquet, 0 en ZÉRO ABSOLU |
| sabotage : retirer l'appel `isolateSessionStore()` de `receipts.test.ts` | **rouge ZÉRO ABSOLU**, la ligne nommée |
| sabotage : vider le corps d'`isolateSessionStore` | **rouge d'exemption périmée**, le helper nommé |
| `src/gate-ci-parity.test.ts` (le méta-garde du dépôt) | **5 pass** après inscription au composite |
| la suite ENTIÈRE de `apps/web`, sur l'arbre fusionné | *voir § « Ce que la suite a dit »* |

Le méta-garde mérite une mention : il a attrapé, en pleine course, le fait que le gate
était inscrit dans `ci.yml` mais pas dans le composite `bun run gate` — « aucune étape de
ci.yml ne lance un garde absent du composite ». Un garde non inscrit des deux côtés est
vert par omission d'un côté.

## Ce que la suite a dit — la seule mesure qui comptait

La mesure qui compte n'est pas celle du cliquet : c'est celle de ses **36 réparations**.
**Rendre un singleton RETIRE une valeur à un voisin qui en dépendait**, c'est la leçon du
cycle 255, et elle ne se mesure pas sur les fichiers touchés mais sur la suite ENTIÈRE.

| passe | fichiers | témoins | verdict |
|---|---|---|---|
| après les 36 réparations | 3 209 | 40 538 | **40 536 pass, 2 fail** |
| sur l'arbre FUSIONNÉ avec `dev` (6e76a975) | **3 210** | **40 548** | **40 548 pass, 0 fail** (618 s) |

La seconde passe a été relancée une fois : `dev` a avancé de sept commits
(#23368, « Notifications de ses nouveautés » sur la fiche d'une personne) **pendant** la
première, et ce lot touche `apps/web/src/routes` — là où vivent certains des 36 fichiers
équipés. Une mesure prise sur un arbre que `dev` a dépassé ne dit rien de l'arbre qui
fusionnera (§ « Local Test Parity », les deux sens du tableau des artefacts périmés). La
fusion est sans conflit, et **le cliquet est vert sur l'arbre fusionné** : le fichier de
témoins neuf de #23368 ne laisse écrit aucun singleton.

`dev` a avancé une TROISIÈME fois pendant cette seconde passe, vers `0780e98f`
(#22351, retrait nommé d'un membre de communauté). **Ce lot est Android seul** — mesuré :
il ne touche que `apps/android/**` et `tasks/`, et aucun témoin du web ne lit un fichier
d'`apps/android` (le seul des cinq fichiers du web qui NOMME ce chemin le fait dans un
doc-comment). La passe de 40 548 témoins reste donc représentative, et seuls les gardes
rapides ont été rejoués sur l'arbre final : le cliquet (vert, 19 invariants),
`check-android-manifest.mjs` — celui que le lot de `dev` pouvait périmer — et la parité
CI/composite. **Dire sur quoi un chiffre a été mesuré fait partie du chiffre**
(§ cliquet des schémas de réponse) : courir après une branche qui avance toutes les
quelques minutes est impossible, alors que nommer ce que la dernière fusion ne pouvait pas
invalider est vérifiable.

## Ce que ce cycle a trouvé EN PLUS, sans le chercher

Le premier verdict COMPLET rendu sur `dev` depuis 90 minutes (run 48937323880, sha
`e616a94b`) est rouge pour une cause **extérieure au dépôt**, et son compte est pire que
son rouge : `npx playwright install --with-deps chromium` lance `apt-get update`, que le
403 de `packages.microsoft.com` fait sortir non nul, donc Chromium n'est **jamais**
téléchargé. Sur les **75** gardes navigateur de la tranche : 16 rouges, 59 sautées,
**0 invariant mesuré**.

L'hypothèse d'une version de Playwright désaccordée a été TESTÉE et écartée —
`@playwright/test` épinglé à `1.65.1` (#19480), `npx playwright --version` résout bien le
paquet local, et `playwright-core@1.65.1/browsers.json` attend précisément la révision
`1255` que la trace réclame. Rien n'est désaccordé ; c'est l'étape apt qui tombe. La même
classe avait tué `gateway · tranche 3/3` au cycle 255 (« mort à l'étape apt, 0 témoin
joué »), donc ce n'est pas propre à ce job. Issue **#23498**, avec la mesure, les deux
formes de correctif et l'interdit de conclure sur une fréquence de deux runs.

**Aucun voisin cassé par les 36 réparations.** Les deux rouges étaient tous les deux à
moi, et tous les deux instructifs :

1. `src/gate-ci-parity.test.ts` — « aucune étape de `ci.yml` ne lance un garde absent du
   composite ». Le cliquet était inscrit dans `ci.yml` mais pas encore dans
   `bun run gate`. **Un garde non inscrit des deux côtés est vert par omission d'un côté**,
   et le dépôt a un méta-garde pour exactement ça.
2. `attachment-blocks.test.tsx` — le helper du lot lui-même. Le fichier DÉSENREGISTRE la
   fenêtre happy-dom dans son propre `afterAll`, donc un `document.documentElement` nu y
   lève `ReferenceError`. Une fenêtre absente est précisément le cas où il n'y a rien à
   rendre : l'absence est un succès, pas une erreur avalée. Et c'est la lecture sûre
   (`globalThis.document?.documentElement`) qui a fait rougir le cliquet **contre son
   propre helper** — en montrant qu'un alias local suffisait à sortir de sa portée.

> Les deux rouges de cette suite viennent du lot, aucun des 3 209 fichiers de la suite ne
> dépendait d'un singleton que les 36 réparations lui ont retiré. **C'était le risque
> principal du lot, et il ne s'est pas réalisé** — mais il ne pouvait être écarté que par
> cette mesure, jamais par le raisonnement.

**Suivi ouvert : #23497** — les 47 fuites restantes, dont quatre magasins de messagerie
temps réel (`typingStore`, `outboxStore`, `conversationStore`, `reactionStore`), la
famille même dont la fuite a coûté 1 367 rouges en cascade pour `presenceStore` (#21424).

## Le verdict de CI, et ce qu'il ne dit pas

**`dev` n'a pas de verdict frais, et la PR ne peut pas en avoir.** Mesuré pendant ce
cycle, et c'est #23473 remesuré :

- les **dix** check runs de la PR #23496 sont `completed/skipped` — la CI de PR est gelée
  par une variable de dépôt, donc **aucune condition observable** ne peut satisfaire la
  règle de #9226 (« toute PR vers `dev` fusionne dès la CI verte ») ;
- le dernier verdict rendu sur `dev` date de `e037746d`, à **16 commits** de sa tête, et
  son unique rouge (`Tests · web`, `starred-messages`) est celui que le cycle 255 a
  corrigé et fusionné dans cette même tête.

La preuve de ce lot est donc locale, et c'est la même suite que celle du job `Tests · web`
— mais c'est une preuve plus faible qu'un verdict, et il faut le dire plutôt que de
l'habiller : **un vert local que la CI contredit est un artefact périmé** (§ « Local Test
Parity » du `CLAUDE.md`), raison pour laquelle `packages/shared` a été reconstruit et le
client Prisma régénéré AVANT chaque passe citée ici.
