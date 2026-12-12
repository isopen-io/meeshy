# Cycle 258 — un refus de `call:join` sans preuve laissait une participation, et la loi avait deux questions pour un seul défaut (#23458, #23460)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-1y5xnj` ·
**`dev` contenue** : `d8db0480` · **Issues** : #23458, #23460 (livrées), #23524
(ouverte) · **Milestone** : #198 « Un appel vidéo tient en qualité et en énergie, passe
derrière tout pare-feu, et dit sa qualité » ·
**Instruit par** : cycle 251 (#23459, le même registre de vols), #23429 et #23443 (le jeu
de preuve et son sens dangereux), #22196 et #22438 (un départ par appel, après l'accusé),
leçon 261

## Comment ce cycle a choisi son lot

Les cinq cycles précédents (253 à 257) n'ont pas audité la messagerie : ils ont tenu `dev`
verte. Le dernier lot de PRODUIT de la routine est le cycle 251, et il a fermé son issue
en nommant ses suites — #23447, #23458, #23460, #23461. `node scripts/ci/dev-verte.mjs`
rend ROUGE sur un verdict de `e23115e6`, **21 commits en arrière, et antérieur au
correctif du cycle 257** (`b1382120`, qui est dans `dev` depuis) : un run de `d8db0480`
était en vol au démarrage de ce cycle, donc rien à réparer dans ce sens-là.

`lot-libre.mjs` rend LIBRE #23458 et #23460, par issue et par chemins. Les deux ont été
prises ENSEMBLE, et c'est une décision : elles touchent la même table de codes et le même
registre. Les livrer séparément aurait produit deux lots en conflit sur le même fichier,
et surtout **une classification à moitié vraie entre les deux** — c'est-à-dire la forme
exacte du défaut qu'elles corrigent.

## Les deux défauts

**#23458 — un vol COURANT ne devait jamais rien.** `settle` remet `current` à `null`,
donc l'`abandon` de `finish` rend `false` et aucun `call:end` ne part. Or « Participant
not found after joining » est levé APRÈS que `joinCall` a créé la participation ET que la
socket a rejoint la room (`CallEventsHandler`, juste après `socket.join(ROOMS.call(…))`).
La ligne existe, les autres la voient, l'écran local dit « échec », et aucun des quatre
niveaux de `CallCleanupService` ne la retire — ils terminent une SESSION. **Un fantôme,
sans qu'on ait rien raccroché.**

**#23460 — trois refus prouvaient l'absence de ligne et coûtaient un départ.**
`NOT_A_PARTICIPANT`, `MAX_PARTICIPANTS_REACHED` et `CALL_STATE_CONFLICT` : un aller-retour
inutile, un `call:error NOT_A_PARTICIPANT` en retour, et un jeton sur le seau
`CALL_LEAVE` de 20/min que `call:end` PARTAGE avec le vrai raccroché.

## Ce que la mesure a changé au lot

**Le lot devait être « deux listes » et il est « deux QUESTIONS ».** La correction naïve
de #23458 — faire payer tout refus hors du jeu de preuve — avait déjà été écrite, mesurée
et retirée par #23429, et pour une bonne raison : elle faisait payer un départ à un
`RATE_LIMIT_EXCEEDED`, c'est-à-dire dépenser un jeton d'un seau voisin au moment précis
où la passerelle vient de dire qu'on en dépense trop. Mais l'inverse — n'énumérer que les
codes post-écriture CONNUS — laisse les fantômes de demain passer, parce que **les refus
post-écriture n'ont pas de code à eux** : la passerelle les attrape et leur code est le
premier segment du MESSAGE de l'erreur.

D'où la forme retenue : deux prédicats, aux défauts OPPOSÉS.

| la question | qui la pose | défaut | ce qui le justifie |
|---|---|---|---|
| « puis-je renoncer à la dette inscrite ? » | un vol ABANDONNÉ | **NON** | renoncer sur autre chose qu'une preuve rouvre le fantôme, et le symptôme est muet |
| « ai-je laissé une ligne derrière moi ? » | un vol COURANT | **OUI** | un refus post-écriture n'a pas de code à lui ; une loi qui n'énumère que du connu rate la famille entière |

Chacun se trompe du côté sûr. Détail et alternatives écartées :
`packages/shared/decisions/2026-12-12-ce-qu-un-refus-de-call-join-prouve-deux-questions-deux-defauts-opposes-23458.md`.

**Un témoin gelait le défaut avec un code que la passerelle ne rend pas.**
`engine-join-no-ack.test.ts` affirmait « un refus n'émet aucun départ » sur les TROIS
chemins de jointure, avec le code `NOT_PARTICIPANT` — qui n'existe pas : celui de la
passerelle est `NOT_A_PARTICIPANT` (`CALL_ERROR_CODES`). Sous la loi de ce lot, la faute
de frappe RETOURNE le verdict : un code inconnu doit son départ, un `NOT_A_PARTICIPANT`
n'en doit aucun. Le témoin affirmait donc une propriété de la passerelle avec un code
qu'elle ne produit pas, et il était vert depuis #22437.

> **Un témoin qui parle d'un code de la passerelle le COPIE depuis la passerelle.** Une
> paraphrase à une lettre près ne rate pas le témoin : elle le rend vrai d'un autre monde
> que le nôtre, et verte.

**Et la troisième mutation du cliquet a trouvé un trou dans le cliquet lui-même.** Le
relevé de source ne lisait les codes qu'en `CALL_ERROR_CODES.X` ; un refus écrit en
littéral entre quotes — orthographe qui vit dans ce même fichier — était INVISIBLE. La
mutation qui devait le faire rougir l'a laissé vert, et c'est elle, pas la relecture, qui
l'a dit.

> **Un cliquet se prouve rouge sous CHACUNE des mutations qu'il nomme, pas sous la
> première.** Les deux autres rougissaient ; la troisième a nommé l'orthographe que le
> discriminant ne couvrait pas.

## La relecture du diff a trouvé une régression PIRE que le défaut corrigé

Le premier jet faisait contracter la dette à TOUT vol courant dont le refus n'a rien
prouvé. Les 2 731 témoins de `src/lib/calls/` étaient verts, et le lot était faux sur un
chemin : **la rejointe de RECONNEXION**.

Son rappel (`listenCallEvents`) ne traite que `CALL_ENDED` et ignore tout autre code, par
décision — la personne EST dans l'appel, le média passe en P2P, et un accroc de
réauthentification ne doit pas y mettre fin. La dette y envoyait donc `call:end` **pour un
appel en cours** : un raccroché que personne n'a demandé, contre un fantôme que personne
ne voit. Aucun témoin ne le disait, parce que le seul témoin de non-régression de ce
chemin résout son accusé en SUCCÈS.

> **Une dette qui se contracte « faute de preuve » suppose que l'échec abandonne la
> chose.** Sur trois des quatre chemins de jointure c'est vrai (`afterJoinAck` →
> `finish('failed', code)`) ; sur le quatrième, l'échec est ABSORBÉ. La question à poser à
> tout défaut « on paie quand on ne sait pas » n'est pas « que coûte le paiement ? » mais
> **« qui, chez l'appelant, décide de ce que l'échec fait de l'objet ? »**.

D'où `EffetDuRefus`, déclaré par chaque appelant de `requestJoin` et REQUIS — comme le
`viewer` d'une porte de confidentialité : aucun des deux défauts possibles n'est sûr
(fermer un appel vivant, ou laisser un fantôme), donc le choix ne se devine pas. Trois
sites déclarent `ferme-l-appel`, un déclare `laisse-l-appel-vivant`, et le témoin qui
l'oblige vit dans `engine-rejoin-reconnexion-join-ack.test.ts`, à côté des quatre de
#23459.

## Le garde-fou, et pourquoi il vit dans la PASSERELLE

La table des classes est une ÉNUMÉRATION, donc elle porte deux affirmations : « ces codes
sont classés ainsi » (vérifiable chez elle) et **« ce sont les refus que `call:join`
rend »** — celle que personne ne relit (leçon 261). La seconde ne peut se vérifier que là
où les refus sont ÉCRITS. D'où un cliquet de source côté passerelle
(`__tests__/security/call-join-refusal-classes.test.ts`) qui coupe le gestionnaire
`call:join` à `this.callService.joinCall(` et `joinCallAttempt` à son `$transaction(`,
puis tient quatre règles dont aucune ne subsume les autres :

| règle | ce qu'elle refuse |
|---|---|
| non-vacuité | le relevé ne voit plus les refus des deux côtés de l'écriture |
| inventaire des CLASSES d'erreur | une classe non inventoriée (`CallAlreadyEndedError` = `CALL_ENDED`, la preuve la plus employée, est hors de portée de toute lecture de littéral) |
| **la dangereuse** | une PREUVE devenue atteignable APRÈS l'écriture — une exception déclarée, `CALL_STATE_CONFLICT`, dont la transaction a été ANNULÉE |
| la seconde affirmation | un refus ANTÉRIEUR à l'écriture qui tombe dans le défaut `sans-preuve`, donc qui ferait payer un départ inutile |

Mesuré : `avantEcriture` rend 5 refus au gestionnaire et 4 au service, `apresEcriture` 1
et 1.

## Les miroirs : ce que #23461 affirme, et ce que la mesure dit

L'issue de portage (#23461) porte un tableau : « web : la règle ; iOS : aucun équivalent ;
Android : le socle lui-même (#22196) n'est pas porté — #23376, encore OUVERTE ». **Deux
tiers en sont faux au 2026-12-12**, et je l'ai su en cherchant les miroirs de ma propre
loi plutôt qu'en lisant l'issue :

| miroir | mesuré |
|---|---|
| Android | **a le mécanisme** — `apps/android/feature/calls/.../CallJoinFlight.kt`, avec `owedEnd`, `rejoinedBy`, et un jeu de preuve `CALL_GONE_CODES` qui compte les MÊMES trois codes que le web d'avant ce lot. #23376 et #23462 sont **fermées**. |
| iOS | rien — aucun registre de vols, aucun jeu de preuve (relevé sur `apps/ios` et `packages/MeeshySDK`) |

**Ce lot CRÉE donc une divergence du miroir Kotlin, et elle est précise** : Android ne
porte ni les trois codes entrés dans le jeu de preuve par #23460, ni la dette du vol
COURANT de #23458, ni la déclaration `EffetDuRefus`. Ce n'est pas « Android n'a pas la
règle » : c'est « Android a la règle d'il y a deux jours ». La dette est consignée et
#23461 corrigée dans le même mouvement.

> **Une énumération CORRIGÉE reste une énumération** — et celle-ci a été écrite il y a
> trois jours, par le lot qui l'a instruite. Elle est devenue fausse par les fermetures de
> #23376 et #23462, qui l'ont rendue périmée sans la toucher. Avant de citer le tableau de
> parité d'une issue, **chercher le miroir** : `grep -rln` sur le nom du mécanisme coûte
> une commande, et c'est ce qui a trouvé `CallJoinFlight.kt`.

## Preuve

| gate | résultat |
|---|---|
| `bun test src/lib/calls/engine-join-refus-apres-ecriture.test.ts` (AVANT le correctif) | **10 pass, 5 fail** — les trois codes post-écriture, le « un départ chacun » et le « après l'accusé » |
| `bun test src/lib/calls/` (APRÈS) | **2 732 pass, 0 fail** (179 fichiers) — dont les quatorze témoins de `engine-join-abandoned-twice`, verts et sans changement de compte |
| `vitest run __tests__/types/` (shared) | **680 pass, 0 fail** (27 fichiers) |
| `jest src/__tests__/security/call-join-refusal-classes.test.ts` | **4 pass** — et ROUGE sous chacune de ses trois mutations |
| `tsc --noEmit` web et passerelle | aucune erreur |
| voie de parité passerelle (129 fichiers) | voir le commentaire de clôture |

## Ce que ce lot ne ferme pas

- **#23461** — iOS et Android n'ont aucun équivalent du registre des vols. La règle reste
  web-SEULE, et la loi est désormais dans `@meeshy/shared` précisément pour leur donner
  une autorité à refléter. **Ce que les miroirs Swift et Kotlin n'ont pas reçu : tout.**
- **#23524, ouverte par ce lot** — les quatre `refus-d-entree` prouvent eux aussi
  l'absence de ligne, et un vol ABANDONNÉ leur paie encore un départ. Les faire entrer
  change le compte d'un témoin gelé par #22438 ; élargir le jeu de preuve est la
  direction dangereuse et se décide code par code.
- **#23447** — le cœur partagé des budgets « dépenser puis rendre », de la même famille
  d'audit, toujours ouverte.
