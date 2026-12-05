# Cycle 228 — les gestes dont un contenu est l'ARGUMENT (#21492, #21495–#21498, #21501)

**Date** : 2026-12-04 · **Branche** : `claude/exciting-planck-r9och7` · **Origine** : audit adversarial de la PR #20718

## D'où viennent ces six lots

La PR #20718 (#20717, #20721, #20720) a été fusionnée dans `dev` par le porteur à
19:25:32. L'audit adversarial que la directive impose avant la fusion d'un lot de
contrôle d'accès **tournait encore** à ce moment-là. Il a rendu sept constats :
un (A1, la racine d'une republication simple) était déjà corrigé vingt minutes
avant la fusion ; les six autres sont devenus ces issues.

## La forme commune, qui vaut mieux que les six constats

> **#20721 a fermé les portes qui NOMMENT un commentaire — réagir, liker,
> traduire, synchroniser son roster — et laissé ouvertes celles qui le DÉSIGNENT
> sans le nommer.**

J'avais énuméré les APPELANTS du verdict. Cette énumération était juste et m'a
donné le bon emplacement pour la règle. Elle ne pouvait structurellement pas
trouver une porte qui n'appelle pas le verdict : lister les réponses d'un
commentaire, répondre sous lui, retirer une réaction qu'on n'a jamais posée. La
question qui les attrape est **« quels sont tous les gestes dont ce contenu est
l'ARGUMENT ? »**, et elle se répond en relevant les routes et les événements dont
un paramètre porte son identifiant.

J'ai de plus écrit dans un commit « que seuls les chemins d'AJOUT et de LECTURE
interrogent » — une affirmation d'exhaustivité jamais vérifiée (leçon 261 du
dépôt). L'audit a trouvé le troisième chemin de lecture le jour même.

## L'exemption du retrait, et ce qu'elle ne couvre pas

Le porteur garde permis le retrait d'une réaction : « le geste ne sert rien du
contenu et défait ce que le lecteur avait posé avant le blocage ». **Quand il n'y
a rien à défaire, il n'y a rien que cette phrase protège** — et les deux chemins
de retrait servaient alors `likeCount` et `reactionSummary` d'un contenu caché,
celui du commentaire diffusant en prime un événement qui NOMME le lecteur.

> Une exemption porte sur un GESTE, pas sur une PORTE. Devant une exemption,
> demander : ce geste a-t-il une branche où il ne fait rien ? Cette branche n'est
> pas exemptée.

Le jumeau au niveau publication avait **déjà la moitié de la réponse** et
l'écrivait : « Rien retiré ⇒ rien annoncé. Un `unreacted` décrit une TRANSITION. »
Il n'en avait pas tiré que ce n'est pas non plus une **réponse**. Le chemin
commentaire n'avait même pas la première moitié.

## Ce que le cliquet de taille a imposé, et pourquoi c'est juste

`comments.ts` et `interactions.ts` étaient à **999 lignes** — une sous le plafond
de 1 000. Toute addition les fait franchir le cliquet #4426, et la règle du dépôt
est d'EXTRAIRE avant d'ajouter. Trois modules en sont sortis, par responsabilité :
`separationGates.ts` (les trois portes de ce lot et leur prose),
`comments-replies.ts` (la liste des réponses), `interactions-pin.ts`
(l'épinglage).

Le **cliquet des schémas de réponse** a immédiatement relevé le déplacement des
deux routes d'épinglage : son inventaire figé est clé par chemin de fichier. Son
entrée a suivi — même verbe, même adresse, nouveau domicile.

> Un cliquet qui gèle un inventaire par CHEMIN voit les déménagements. C'est un
> coût (il faut le mettre à jour) et une propriété (une route ne se cache pas en
> changeant de fichier).

## Ce que ce cycle a trouvé sur `dev`, et qui n'est pas de ce lot

En cherchant à prouver le lot, trois faits sur l'état de `dev` :

1. **`Gardes du dépôt` et `Qualité TS (bun)` sont rouges** — `@serenity-kit/opaque`
   est dans `services/gateway/package.json` et dans `pnpm-lock.yaml`, **absent de
   `bun.lock`**. `Qualité TS` échouant, **tout l'aval est `skipped`** : aucun lot
   du dépôt ne peut obtenir une CI verte. Réparé dans ce lot, et c'est la partie
   délicate : les conteneurs de session ont bun **1.4.4**, la CI épingle **1.3.14**,
   et un `bun install` ordinaire aurait réécrit `lockfileVersion` 1 → 3 (#20026).
   `bun.sh` étant refusé par le proxy, le binaire épinglé s'obtient par
   `npm pack @oven/bun-linux-x64@1.3.14` — trois lignes ajoutées, format inchangé,
   les deux gates verts. Issue : **#21512**.
2. **`Tests · voie de parité` est rouge** — le courriel d'alerte du coffre My
   Kernel émet `/kernel/destroy`, que `apps/web` ne sert pas. Non réparé, et c'est
   une décision : servir la page ou cesser d'émettre l'adresse sont deux produits
   différents, et ce choix appartient au lot du coffre. Issue : **#21509**.
3. **`dev` ne sait pas où elle en est.** Mesuré à 21:05 sur ses quinze derniers
   runs `CI` : **12 annulés, 1 abouti** (un échec, à 20:06). Un run inspecté de
   près a été annulé **sans qu'aucun job lui soit alloué**, une seconde après la
   création du run suivant.

   **CORRECTION — j'ai d'abord écrit que le groupe de concurrence annulait chaque
   run précédent. C'est FAUX, et #20232 le réfute depuis le 2026-11-21** :
   `ci.yml` exempte explicitement `dev` et `main`
   (`cancel-in-progress: ${{ github.ref != 'refs/heads/dev' && … }}`), et cette
   issue a mesuré onze annulations réparties sur sept refs et quatre workflows
   dans la même minute — ce qu'un groupe keyé par ref ne peut pas produire.

   > L'explication par la concurrence est celle qu'on trouve en premier et la
   > seule qui tienne sans rien mesurer : des runs annulés dans l'ordre des
   > poussées RESSEMBLENT à une annulation par concurrence. Il faut lire la
   > condition pour voir qu'elle les exempte, et compter les jobs pour voir
   > qu'aucun n'avait démarré. C'est la forme d'un faux coupable évident — et
   > j'ai posé le mien dans un corps de PR avant de lire l'issue qui le
   > réfutait.

   Le mécanisme réel reste à nommer : c'est #20232. **Son coût s'est mesuré ce
   soir** — sans verdict sur `dev`, un rouge d'intégration n'est pas découvert
   par la CI de `dev` mais par la prochaine branche qui tente de prouver quelque
   chose, et il lui est d'abord imputé. Les quatre rouges ci-dessus ont chacun
   demandé une mesure d'attribution avant de pouvoir être renvoyés à leur lot.

## Preuve

- `tsc --noEmit` : **0**. Cliquet de typecheck des tests : **76**, son plafond.
- Voie de parité du gateway : **2 330 / 2 334**, les 4 rouges étant les 3 suites
  HEIF du conteneur (binaires absents, présents en CI).
- 180 suites commentaires / fil / réactions / interactions : **2 421 témoins
  verts**.
- Un rouge prouvé par mutation par porte, et **aucun témoin de retrait réel n'a
  bougé** sous aucune d'elles.

## Ce qui reste ouvert

**#21499** (la lecture de blocage sérielle et redondante de `getPostById`),
**#20723** (les auteurs portés côté `canUserConsumePost`), **#21509**, **#20722**,
**#20724**, **#7416**.
