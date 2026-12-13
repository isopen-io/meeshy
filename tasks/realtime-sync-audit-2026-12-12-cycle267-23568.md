# Cycle 267 — la parité socket a un site unique, et un pont non câblé est muet (#23568)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-nzbg6j` ·
**`dev` contenue** : `a7530cdc1c` · **Issue** : #23568 ·
**Milestone** : « Un appel vidéo tient en qualité et en énergie, passe derrière tout
pare-feu, et dit sa qualité » · **Instruit par** : les cycles 264 à 266, et le rouge que
le 266 a causé

## Comment ce cycle a choisi son lot

`dev` VERTE sur sa tête (`a7530cdc`, après le correctif du rouge du cycle 266). #23568
LIBRE par issue. Elle dit elle-même « ce n'est pas encore mesuré par un témoin » — donc
la première chose faite a été de mesurer.

## La mesure, avant la première ligne

L'issue tient : `grep -rln handleMissedCall services/gateway/src/routes` ne rend **rien**.
Mais la mesure a rendu plus que le constat — elle a rendu la **FORME** du défaut, et c'est
elle qui a décidé du site.

La route REST de fin d'appel mirroite **quatre** comportements du gestionnaire socket,
chacun sous un commentaire « Parité socket call:end » — `invalidateSignalCache`,
`finalizeCallSummary`, `broadcastCallEndedIfTerminal`, `broadcastParticipantLeft` — et
manquait le **cinquième**.

> **Une règle qu'il faut retaper à chaque site est une règle qu'un site finira par ne pas
> avoir.** Le remède n'était donc pas de compléter la liste de la route, mais de lui
> retirer le soin de la tenir.

Et l'asymétrie mesurée est pire que l'absence : la poussée d'annulation passait DÉJÀ par
`broadcastCallEndedForTerminatedCall`. **Le téléphone de l'appelé cessait de sonner sans
qu'il apprenne jamais qu'on l'avait appelé** — l'image miroir exacte du cycle 266, où la
notification partait et la sonnerie continuait.

## Le site s'est choisi par un COMPTE, pas par un goût

`broadcastCallEndedIfTerminal` a **exactement quatre appelants, et tous les quatre sont
non-socket** : les deux routes REST et les deux chemins de grâce du dernier survivant.
Ce n'est donc pas « la fonction de diffusion où l'on ajoute une notification » : c'est
l'endroit où ce transport doit au pair ce que le socket lui doit. Le lot corrige quatre
chemins, pas deux.

Le pont suit **exactement** le patron de `CallCleanupService` — rappel injecté au
démarrage, et `createMissedCallNotifications` plutôt que `handleMissedCall`, pour la
raison que la ligne jumelle écrit déjà.

## Deux corrections invisibles, et un cliquet

- **Les deux canaux sont INDÉPENDANTS.** La fonction retournait tôt quand aucun diffuseur
  n'était câblé ; poser la notification après ce retour l'aurait rendue tributaire d'un
  canal étranger — **la forme même du défaut corrigé.** Témoin posé.
- **Pas de double notification, tenu par CONSTRUCTION** : `missedCallNotifiedAt` (TTL
  10 min, sept chemins terminaux) dédoublonne par `callId`. Le troisième critère de
  l'issue était déjà satisfait ; le témoin le GÈLE au lieu de le supposer.
- **Cliquet** : un pont non câblé est un no-op **silencieux** — setter présent, champ
  `null`, garde `if (!notifier) return` qui avale tout.
  `call-service-bridges-wired-guard` exige que `server.ts` câble les six, inventaire
  mesuré 6/6 sans exemption.

## Le gate que le cycle 266 m'a appris a payé dès ce cycle

Le rouge du cycle 266 venait d'un cliquet TRANSVERSE absent de mon jeu de gates. J'y ai
donc ajouté, pour ce cycle, les budgets **et** le balayage des gardes de premier niveau
(`src/__tests__/[a-z-]+.test.ts`). Il a rendu un ROUGE que ni les suites d'appel, ni la
voie de parité, ni `tsc --noEmit` ne voient :

```
● tsc-never-loaded-tests-ratchet › ne dépasse jamais le plafond mesuré
  Expected: <= 76   Received: 78
```

Mes deux fichiers de témoins neufs ajoutaient deux diagnostics — `jest.fn(async () => {})`
est typé **zéro argument**, donc `toHaveBeenCalledWith('call-23568')` est un `TS2554`.
Réparé à la source (`jest.fn(async (_callId: string) => {})`), pas au plafond.

> **Un cliquet qu'on vient d'ajouter à son jeu de gates se paie au premier cycle, et
> c'est ainsi qu'on sait qu'il valait la peine.** `tsconfig.json` exclut les tests et
> ts-jest ne les typecheque plus : ce cliquet est le SEUL typecheck des témoins du dépôt,
> et il est invisible à toute commande qu'on jouerait « par domaine ».

## Preuve

| gate | résultat |
|---|---|
| `CallService.restMissedCallNotify-23568.test.ts` (neuf) | **7 pass** ; RED d'abord : 6 rouges (`setMissedCallNotifier` absent) |
| `call-service-bridges-wired-guard.test.ts` (neuf) | **3 pass** ; prouvé ROUGE en décâblant le pont |
| suites d'appel de la passerelle | **211 suites / 2 356 témoins verts** |
| gardes transverses de premier niveau | **85 suites / 878 témoins verts** (dont le cliquet `tsc`, après correction) |
| cliquets de budget | verts (19 témoins) |
| voie de parité passerelle | 127/130 ; les 3 rouges sont `heif-convert`, `avifenc`, `jpegtran` ABSENTS du conteneur |
| `tsc --noEmit` et `tsc -p tsconfig.test.json` | verts |

## Ce que ce lot ne ferme pas

- **#23569** — le verbe QUITTER ne transporte aucune raison. Décision produit d'abord.
- **#23558** — la symétrie de l'annulation de l'initiateur après le décroché.
- Découper `CallService.test.ts` (6 145 lignes), dette relevée au cycle 266 et sans issue.
