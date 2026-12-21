## Une leçon qui NOMME une commande en prose n'est pas une commande

**Date** : 2026-12-06 · **Issues** : #22200, #21946, #5243, #5242, #21126
**Cycle** : 241 de la routine de messagerie temps réel

### Le fait

Deux sessions ont livré **#21946** en parallèle, chacune un cycle complet :

| PR | branche | 1er commit poussé | relevé de contention dans son journal |
|---|---|---|---|
| #22162 | `claude/exciting-planck-hsesii` | **02:54:51Z** | **oui**, à la main — juste à cette heure-là, rien n'existait |
| #22179 | `claude/exciting-planck-ug6ftu` | **05:52:06Z** | **aucun** — zéro mention de PR ouverte, de #5243, de branche vivante |

`git merge` des deux rend **neuf conflits**, dont `socket-rate-limiter.ts`,
`MeeshySocketIOHandler.ts`, `MessageHandler.ts`, le harnais partagé et le journal
de cycle (add/add). Au moment où la seconde a poussé sa première ligne, la
première avait une **PR ouverte depuis 2 h 32 portant `Closes #21946`**.

### Ce qui rend le cas instructif : la leçon était DÉJÀ écrite

Ce n'est pas un angle mort du dépôt. `tasks/lessons/` porte déjà
**« Un élément de travail se reconfirme quand on l'ATTAQUE, pas quand on l'a
listé »**, tirée d'une collision quasi identique, et elle nomme jusqu'aux deux
commandes à jouer :

> « **Deux commandes au démarrage d'un lot** (l'état de l'issue, les branches
> distantes récentes sur les chemins visés) **contre une heure de lot** :
> l'asymétrie est le cœur de la règle. »

L'outil existe aussi : `scripts/releve-branches-vivantes.mjs` (#5242) aurait vu
le conflit — la branche de #22162 poussait le chemin disputé depuis trois heures.
Et la règle de tranchage est dans le `CLAUDE.md` racine depuis #5243.

**Règle écrite, outil écrit, précédent écrit. Et la collision a quand même eu
lieu, trois mois plus tard, sur la même routine.**

### Pourquoi — l'asymétrie de FORME, pas de sagesse

Les deux sessions ont joué le même rituel de terrain. Elles ont divergé sur une
étape, et la raison n'est pas l'attention :

| étape | sa forme | jouée au cycle 240 |
|---|---|---|
| « `dev` est-elle verte ? » | **une commande, un code de sortie**, citée dans `CLAUDE.md` | **les deux sessions** |
| « ce lot est-il pris ? » | une **enquête manuelle**, en prose, citée nulle part | **une sur deux** |

> **Une étape sautée est indiscernable d'une étape propre.** C'est la leçon
> #21126 — *une suite sautée est VERTE* — portée du test au protocole de
> réservation : un relevé non joué ne rougit pas, il rend le **silence**, et le
> silence a exactement la forme d'une autorisation.

D'où la leçon, et elle vise la PROSE, pas la négligence :

> **Une leçon qui nomme une commande n'est pas une commande.** Tant que l'étape
> reste une phrase — même excellente, même avec son asymétrie de coût chiffrée —
> elle dépend de la mémoire de celui qui reprend la routine, et elle se perd
> d'abord chez celui qui est pressé, c'est-à-dire exactement quand elle sert.
> Ce qui fait jouer `dev-verte.mjs` n'est pas qu'il soit sage : c'est qu'il tient
> en une invocation, qu'il rend un code de sortie, et qu'il est **écrit comme un
> bloc de commande dans `CLAUDE.md`**.

C'est la forme du constat du cycle 239 sur ses cliquets — *« le dépôt a déjà
écrit cette règle trois fois sans qu'elle se propage (cycles 91, 93, 104) »* —
dont la réponse avait été un cliquet. Ici la réponse est une **commande**, parce
que l'état mesuré (deux lots sur une issue) n'est pas un invariant du dépôt mais
une question qu'une session pose avant d'écrire.

### Le second défaut : la question se pose par ISSUE avant de se poser par CHEMIN

`releve-branches-vivantes.mjs --chemins` demande les chemins qu'on s'apprête à
écrire. Or #5243 exige la décision **avant la première ligne** — instant où l'on
connaît son numéro d'issue et pas encore son terrain. L'outil juste demandait
donc de **deviner le terrain pour pouvoir demander qui l'occupe**.

> **Un outil peut être correct et arriver trop tard dans la décision qu'il sert.**
> La question à lui poser n'est pas « répond-il juste ? » mais « a-t-on déjà
> l'entrée qu'il réclame, au moment où l'on doit décider ? ».

### Ce qui a été fait

`scripts/ci/lot-libre.mjs` (#22200) : une commande, un code de sortie
(0 tu écris · 1 tu cèdes · 2 lecture impossible), qui lit les DEUX substrats —
l'ANNONCE (PR ouvertes réclamant l'issue par un mot-clé de clôture ou par la fin
de leur titre) et, sur demande, le CONTENU délégué au relevé par chemins. Le bloc
de commande est dans `CLAUDE.md` § « La branche poussée tôt », là où #5243 vit.

Et il **dit qui cède** : la réclamation la plus ancienne garde, ce qui mécanise le
corollaire d'asymétrie au lieu de le laisser à l'appréciation de celui qui a le
plus investi.

### Trois pièges rencontrés en l'écrivant, chacun déjà une règle du dépôt

1. **La frontière entre réclamer et citer.** Les PR de ce dépôt citent trois ou
   quatre issues voisines (`Relates to`, « instruit par ») ; les compter aurait
   rendu l'outil bavard, donc ignoré — le défaut même qui tient
   `releve-branches-vivantes.mjs` hors de la CI. Seuls les mots-clés de clôture
   de GitHub comptent.
2. **Le gabarit de PR écrit `- **Closes**: #21946`**, et la première regex ne
   voyait pas l'emphase markdown : elle ratait la PR **de la collision qui
   motive l'outil**. Un faux négatif d'un outil de réservation rend « libre » —
   *la forme d'autorisation*, encore une fois. Tolérer l'emphase, jamais la
   prose : « Closes the door, see #21946 » n'est pas une réclamation, et c'est
   un cas du self-test.
3. **La délégation avalait son propre signal.** `releve-branches-vivantes.mjs`
   sort **non nul quand il TROUVE** de la contention ; mon `execFileSync` le
   lisait comme une panne et n'affichait qu'« indisponible ». **Un code de sortie
   non nul n'est pas une panne quand le rouge EST l'information** — on ne conclut
   à l'indisponibilité que si rien n'est venu sur la sortie standard.

### Le quatrième piège, trouvé en cherchant les faux POSITIFS

Les trois ci-dessus sont tombés au self-test. Le quatrième demandait l'autre
moitié de la vérification d'un détecteur, celle qui ne se mécanise pas : **ouvrir
ce qu'il accuse.** Un balayage des 59 issues citées par les 13 PR ouvertes a
rendu ceci —

```
DOUBLE  #21946 <- #22162  #22179  #22201
```

— où **#22201 est la PR qui livre l'outil**. Son corps raconte la collision et
cite `` `Closes #21946` `` dans un passage de code.

> **Un outil qui lit du texte libre doit distinguer ce que le texte DIT de ce
> qu'il MONTRE.** Toute PR qui PARLE d'une réservation aurait été accusée d'en
> faire une, et un faux positif sur une PR juste coûte la créance de l'outil
> entier : personne ne cède sur un verdict qu'il a déjà vu se tromper.

C'est la leçon du cycle 239 — *le fixtur d'une garde est du SOURCE que les autres
balayages lisent* — portée du TEST à la PROSE. Et le balayage qui l'a trouvée a
d'abord buté sur un second défaut : **le module n'était pas importable**, faute
du garde `import.meta.url`, si bien que ses fonctions pures exportées pour être
réutilisées ne l'étaient pas. Aucun témoin ne pouvait le voir — rien dans le
dépôt n'importait le module, et le `--self-test` tourne en CLI.

### Et le périmètre de ce lot, dit explicitement

Il **n'arbitre pas** #22162 contre #22179 : deux conceptions de la dégradation
(deux couches gardées contre délégation à `RateLimiter`), c'est une décision de
conception, elle revient au porteur ou à une relecture. Un instrument qui
trancherait une conception au passage dépasserait son mandat.

Il **n'est pas un gate de PR**, alors que deux PR ouvertes sur une même issue est
toujours un défaut et qu'un gate ne rougissant que la plus RÉCENTE serait #5243
mécanisé. Il rendrait rouge une PR dont l'auteur n'a rien fait de mal le temps de
l'arbitrage. **Suivi assumé, pas ce lot.**
