# Cycle 246 — le budget le plus serré du dépôt perdait l'avis de capture, et le lot s'est trompé sur sa propre énumération (#23402)

**Date** : 2026-12-11 · **Branche** : `claude/exciting-planck-pvn8x2` ·
**Issues** : #23402 (livrée), #23404, #23405, #23406 (ouvertes) · **Milestone** : #309 ·
**Instruit par** : #21945 et #22036 (un geste idempotent ne consomme pas son budget),
leçon 261 (une énumération porte DEUX affirmations), cycle 125 (une protection se
mesure sur tout ce que la charge TRANSPORTE)

## Comment ce cycle a choisi son lot — et le lot qu'il a cédé

`node scripts/ci/dev-verte.mjs` a répondu **ROUGE** : quatre cliquets, reproduits
localement sur la tête de `dev` avec l'arbre préparé. Le lot était donc là — et
`node scripts/ci/lot-libre.mjs 23383 --moi claude/exciting-planck-pvn8x2` a
répondu **« TU CÈDES au profit de #23385 »**, branche vivante ayant déjà poussé.
Cédé sans négocier (corollaire d'asymétrie, #5243) ; c'est le cycle 245 qui l'a
livré, et ses quatre cliquets sont verts sur l'arbre fusionné de ce lot.

**Deux pistes de la mission temps réel ont ensuite été jetées sur mesure.** Les
accusés de lecture : aucun budget `MESSAGE_READ` n'existe, donc pas de classe à
instruire. Les deux issues de la position en direct (#16795, #16798), qui sont de
vrais défauts de sécurité du temps réel — `location.live` déclarée SANG et
appliquée NULLE PART — mais toutes deux labellisées `décision-produit`, la
première disant explicitement « ne pas implémenter avant que ce point soit
tranché ». **Une issue bloquée sur une décision porteur n'est pas un lot
disponible**, et trois lectures produisent trois produits différents.

Le lot retenu vient de la question généralisée que #21945 et #22036 laissent
ouverte, et le § « Rate Limiting » du `CLAUDE.md` de la passerelle la pose en
l'énumérant : *quel autre budget du temps réel est débité au-dessus d'une garde
qui rend l'écriture inutile ?* — « les trois gestes voisins sont instruits ».

## Le défaut — et pourquoi il est d'une sévérité PLUS HAUTE que ses deux aînés

`recordContentCapture` débite `MESSAGE_CAPTURE` avant la garde de déduplication
`dedup.setnx(onceKey, …)` de `noticeOne`. Un rejeu au même `captureId` rend
`already-noticed` — rien d'écrit, rien de diffusé — et le jeton restait consommé.

Deux faits se composent, et c'est leur conjonction qui décide :

| fait | mesure |
|---|---|
| le rejeu est **PRESCRIT** par le contrat des deux clients qui l'implémentent | `ContentCaptureService.swift` : socket, puis repli REST au même `captureId`, « la passerelle dédoublonne, un repli après une échéance ne crée rien de plus » ; `ContentCaptureReporter.kt` idem |
| le seau est le **plus serré du dépôt** | **6/min**, contre 20/min (`MESSAGE_SEND`, #21945, « panne mesurée ») et 30/min (réactions, #22036, « piège armé ») |

Le doc-comment du client était vrai de l'AVIS et **faux du BUDGET** : un socket
qui a atteint le serveur mais dont l'ack s'est perdu avait déjà débité, et le
repli débitait une seconde fois.

**Et un budget épuisé ne coûte pas une imprécision : il rend `rate-limited`,
donc l'avis n'est pas écrit** — or cet avis est la seule chose qui apprend à la
victime que son contenu éphémère ou à vue unique a été capturé (#9617). Le
capteur n'a rien à faire pour l'obtenir : le repli du client le produit seul, et
d'autant plus que le réseau est mauvais.

> **Les deux lots précédents étaient des défauts de BUDGET. Celui-ci est un
> défaut de budget qui se paie en CONFIDENTIALITÉ.** La même classe, le même
> correctif, et une conséquence d'une autre nature — parce que le geste dont le
> jeton est volé est celui qui PROTÈGE quelqu'un. Devant une instance d'une
> classe connue, ne pas hériter de la sévérité de la classe : la relire sur ce
> que ce seau-là ferme.

## Le second constat — et c'est le lot qui s'est trompé

Le balayage de la classe entière (48 budgets de `SOCKET_RATE_LIMITS` + 8
déclarés ailleurs), lancé **en parallèle** du correctif de l'instance, a rendu
quatre candidats. Le deuxième était **dans le diff en cours** :

`MESSAGE_CAPTURE_NOTICES_HOURLY` a **DEUX sites de débit**. Celui de `noticeOne`
est APRÈS le `setnx`, et sa branche admise écrit : rien à rendre. Celui de
`tallyOnExistingNotice` est **AVANT** la garde du no-op, et c'est le MÊME rejeu
qui l'atteint — pour un seau de **30 par HEURE**. Mesuré : une capture et cinq
rejeux brûlaient **6 des 30 jetons de l'heure**.

Et le doc-comment que ce lot venait d'écrire disait, dans un tableau à deux
lignes :

> | `MESSAGE_CAPTURE_NOTICES_HOURLY` (les avis écrits) | `checkLimit` | déjà
> vérifié APRÈS la garde : il n'a rien à rendre |

**Vrai de `noticeOne`, faux de son jumeau.** Une phrase pour deux sites, dans le
lot qui invoquait la leçon 261 à l'appui de sa propre existence.

La cause n'est pas l'inattention : **l'énumération comptait des BUDGETS quand la
règle porte sur des SITES DE DÉBIT.** Deux budgets, trois sites. L'unité du nom
n'est pas l'unité de la règle. Détail et généralisation :
`tasks/lessons/2026-12-11-une-enumeration-se-fait-sur-l-unite-de-la-regle-pas-sur-l-unite-du-nom.md`.

**Il ne se DÉPLACE pas sous sa garde, il se REND.** L'ordre actuel est celui que
#18830 a écrit, avec sa raison sur place : le budget est vérifié AVANT de
consommer les clés « déjà vu », pour qu'un refus ne perde ni la capture ni sa
durée. Descendre le débit échangerait un défaut de budget contre une perte de
donnée. Le rendu garde la propriété et répare le jeton.

**Et une SEULE allocation gouverne le rendu de toute la déclaration**
(`ReclaimableSpend`, `capture-budget.ts`) : une seule question — « ce rejeu a-t-il
droit d'être gratuit ? » — décide de tout ce que la déclaration a dépensé sans
écrire. Deux allocations indépendantes laisseraient l'une ouverte quand l'autre
est fermée, pour un même geste.

## Le discriminant du rendu, et pourquoi il est conservateur

Rendu seulement si la déclaration n'a produit **QUE des `already-noticed`, et au
moins un** : ni `written`, ni `tallied`, ni `not-written`, ni `budget-spent`.

Une déclaration dont les messages sont simplement **non annonçables** — le sien,
pas lu, hors fenêtre d'affichage, loi de sortie muette — n'écrit rien non plus et
**ne se rend PAS**. C'est la différence entre un REJEU (le client redit ce que le
serveur a déjà absorbé) et un SONDAGE (le client apprend ce que le juge pense
d'un message). Rendre le second ferait du juge une lecture gratuite : on
fermerait un défaut de budget en ouvrant une **surface d'énumération de ce qui
est éphémère et de ce qui a été lu**.

## Le TROISIÈME constat — l'audit adversarial a cassé le discriminant

Le lot a été soumis à `auditeur-adversarial` pendant que la CI tournait. Verdict :
**non bloquant, aucune régression** — mais *« la structure du lot est juste, et
c'est son ARITHMÉTIQUE et son VOCABULAIRE qui ne tiennent pas »*. Trois choses,
et la première est un vrai défaut de ma propre garde.

### Le discriminant laissait passer la déclaration MIXTE

Ma première rédaction était `attempts.length > 0 && attempts.every(=== 'already-noticed')`.
Elle ferme le cas où TOUT est non annonçable (aucun `attempt`, donc `length === 0`)
et **laisse ouverte la déclaration mixte**, qui est la forme utile :
`[une sentinelle déjà annoncée, 49 sondes jamais lues]`. Les 49 sondes paient leur
`judge` — quatre lectures chacune — puis `continue` **sans pousser d'attempt**,
donc `every()` ne voit qu'un `already-noticed` et la déclaration est RENDUE.

Trois faits mesurés qui donnent sa taille au trou :

| fait | valeur | où |
|---|---|---|
| `messageIds` est plafonné à | **50**, pas 10 | `CONTENT_CAPTURE_MAX_MESSAGES` |
| `MAX_NOTICES_PER_REPORT` borne | les avis **ÉCRITS** seulement | `written` n'augmente que sur `written`/`tallied` ⇒ un rejeu pur parcourt les 50 |
| `judge` coûte par message | ~**4 lectures** | `readerMayReadMessage` UNITAIRE dans la boucle |

Soit ~200 lectures par déclaration, **gratuites puisque rendues**. Le discriminant
a donc une **seconde moitié** : `!probed` — aucun message jugé puis écarté. Son
prix est assumé et monotone : un rejeu légitime dont un message est sorti de sa
fenêtre d'affichage ne se rend plus, il paie comme avant le lot.

> **Je voulais exactement cette propriété, je l'ai écrite dans le doc-comment,
> et mon code ne la tenait pas.** « Une déclaration dont les messages sont
> simplement non annonçables ne se rend PAS » est vrai de la déclaration
> HOMOGÈNE et faux de la mixte — et c'est la mixte qui compte. Un discriminant
> écrit sur ce qu'une boucle PRODUIT ne voit pas ce qu'elle a DÉPENSÉ sans rien
> produire.

### Deux affirmations du dimensionnement étaient fausses, et mesurables

`MESSAGE_CAPTURE_REPLAY` était à 18 (6 × 3) et sa justification invoquait :

1. **« sous le limiteur global de 300 req/min par IP »** — **FAUX sur le
   transport nominal**. `registerGlobalRateLimiter` est un plugin **Fastify** :
   il ne gouverne que les routes HTTP. La déclaration voyage d'abord par
   l'événement socket (le REST est le repli), et il n'existe **aucun** throttle
   global au niveau socket — mesuré : pas un `io.use`, pas un `socket.use`, pas
   un `onAny` dans `src/socketio/`. **Le filet invoqué n'est pas là.**
2. **« même forme que le 20 → 80 de #21945 et le 30 → 120 de #22036 »** — même
   forme, **pas même coût**. Le produit qui compte est *requêtes × lectures par
   requête* : ~240 pour l'envoi, ~360 pour la réaction, **~4 800** ici.

L'allocation descend à **6** — le besoin ÉNONCÉ, un rejeu par déclaration, ce que
le contrat client prescrit. Le plafond du chemin passe de 6 à **12** au lieu de
24, et cela couvre intégralement le symptôme de #9617.

> **Une justification fausse coûte plus cher que l'absence de justification** —
> la règle que le dépôt écrit à propos de la table des routes. Les deux
> affirmations étaient vérifiables en une commande chacune, et aucune ne l'avait
> été : elles **sonnaient** comme les lots jumeaux, et c'est ce qui les a fait
> passer.

### Et `already-noticed` ne veut pas dire « rejeu »

Cinq situations sous un seul nom, dont trois ne sont pas des rejeux — l'avis mort
(atteignable **sans montage** : la rétention d'un avis est de 24 h, la vie de sa
clé « déjà annoncé » d'environ 48 h), le compte à 99 (une capture NEUVE), le
`catch`. **Troisième fois dans ce lot que la leçon 261 se vérifie, et à un endroit
nouveau** : non pas une liste de sites, mais **la valeur d'un type somme**. Qualifié
sur place, suivi par #23408 ; le reste du jeton horaire par #23409.

Deux points vérifiés et CLOS par l'audit, qui m'étaient utiles : la clé du rendu
est littéralement celle du débit sur les deux budgets et `clusterCounted`
traverse (#21946 respecté) ; et après un rendu, les clés « déjà vu » sont dans
l'état que #18830 exige — le refus de descendre le débit était le bon arbitrage.

## Ce que le lot ouvre, et il faut le dire

Le plafond du chemin de capture passe, par acteur et par conversation et par
minute, de **6** à **12** — 6 déclarations écrivantes plus 6 rejeux dispensés
(`MESSAGE_CAPTURE_REPLAY`, dimensionné sur le besoin ÉNONCÉ : un rejeu par
déclaration, ce que le contrat client prescrit). La dégradation est MONOTONE, et
l'allocation décide du RENDU, jamais de ce qui est SERVI.

Le premier jet disait 18, sur deux affirmations fausses — voir le troisième
constat ci-dessus.

## La preuve — quatre témoins, quatre mutations

Chacun tombe sous la mutation qu'il nomme, et la mesure est dans le journal parce
qu'un témoin dont on n'a pas prouvé le rouge est une décoration :

| mutation | ce qui tombe |
|---|---|
| **A** — le rendu retiré | « cinq rejeux ne ferment pas l'annonce suivante » (7ᵉ déclaration `rate-limited`, avis perdu) ; « rend SOUS l'allocation, garde AU-DELÀ » |
| **B** — le discriminant remplacé par `written === 0` | « ne rend RIEN à une déclaration qui n'annonce rien » |
| **C** — l'allocation retirée du module | « rend SOUS l'allocation, garde AU-DELÀ » |
| **D** — le jeton horaire non collecté | « ne brûle pas le budget HORAIRE sur un rejeu » (**6** au lieu de 1) |
| **E** — la garde `!probed` retirée | « ne rend rien à une déclaration MIXTE » (rendue : 0 jeton au lieu de 1) |

Le troisième témoin a d'abord été écrit **vacant** — il asseyait un compte qui
vaut 1 dans les deux régimes, donc il ne pouvait pas tomber. Réécrit en CONTRASTE
(sous l'allocation : 0 jeton ; au-delà : 1), il tombe sous A et sous C.

## Le port, et le cliquet qui le gèle

`CaptureRateLimiter` gagne `spend` + `giveBack` (#21946 : un rendu prend le
DÉBIT, jamais sa seule fenêtre — `clusterCounted`). Le **régime ne change pas** —
il reste STRUCTUREL et NOMMÉ, ce que `socket-limiter-dependency-port-ratchet`
gèle — seule sa liste de méthodes, et sa ligne de cliquet suit dans le même lot.
Les deux formes exclues l'ont été **avant** d'écrire : une intersection
`CaptureRateLimiter & {…}` est classée `indécidable` par ce cliquet, et un
`Partial<…>` serait un paramètre dont l'absence désactive la garde en silence.
Les trois doubles de test passent par `limiterSpendPortFrom`, le helper DÉRIVÉ que
le dépôt avait déjà posé pour exactement ce widening (#22029).

## Le balayage de la classe — ce qu'il rend, et le bord de méthode qu'il a trouvé

« Les trois gestes voisins sont instruits » en recensait **trois sur
trente-deux**. Les trois sont justes, vérifiés ligne à ligne. Le relevé rend
**28 budgets clos** pour l'une de quatre raisons (écrit ou diffuse TOUJOURS sur la
branche admise · REFUSE un rejeu · LIT ET SERT à chaque fois, la réponse étant la
valeur du geste · rendu déjà posé) et **4 de la classe** — dont un fermé ici.

**Trois restent ouverts**, chacun avec son issue : `call:force-leave` (#23404 — le
plus sévère de tout le relevé : iOS l'émet **avant chaque appel sortant** en
pré-vol de nettoyage de zombie, et son propre commentaire dit « idempotent, no-op
si pas de zombie » ; **le no-op est donc le cas NOMINAL**, et il paie un jeton sur
un seau de 20 partagé avec le `call:end` qui terminera l'appel), `call:leave`
(#23404, piège armé, aggravé par le seau partagé) et `CALL_RECORDING` (#23405,
deux branches no-op rendant `success`, aucun rejeu client mesuré). Une famille
VOISINE est relevée et n'est pas de cette classe : un avis que la base refuse
d'écrire laisse son jeton horaire consommé — `givenBackOnFailure` (#20795), pas
idempotence, et l'allocation de REJEU n'y a aucun sens (#23406).

**Le bord de méthode** : pour les verbes **sans ack** — toute la famille
« fire-and-forget » des appels — la question « existe-t-il une branche qui rend
`success` ? », qui est le discriminant littéral de #21945 et #22036, **n'a aucune
forme**. Le discriminant utile est *« ce verbe se tait-il SANS ERREUR après le
débit, sans rien écrire ni rien diffuser ? »*, et c'est lui, pas le premier, qui
fait sortir `call:force-leave`. Un balayage écrit sur « rend `success` » l'aurait
certifié clos.

> **Le relevé part de la TABLE des budgets, jamais d'un `grep` de `giveBack`** —
> qui ne rend que les sites déjà corrigés, c'est-à-dire la réponse qu'on connaît.

## Dimensions

**Mûres** : 1 (sécurité — l'annonce de capture atteint sa destinataire sous le
rejeu prescrit ; le rendu ne crée aucune surface d'énumération, discriminant
conservateur testé), 11 (maintenabilité — un site de rendu, un port nommé, le
cliquet du régime à jour), 13 (complétude — les deux sites de débit du rejeu, pas
un seul).

**Non mûres, et chacune a son issue** : la classe n'est pas fermée (#23404,
#23405), la famille voisine `givenBackOnFailure` ne l'est pas (#23406), le
verdict `already-noticed` porte cinq phrases sous un nom (#23408), et le jeton
horaire d'une déclaration MIXTE est collecté puis jeté — avec son pire cas, un
rejeu qui épingle le plafond horaire et ferme la capture légitime suivante
(#23409, dont le remède de fond est le passage de `judge` à
`readerMayReadMessages`, qui retirerait la raison d'être de toute cette
arithmétique). Dimension 2 (performance) non visée : aucune mesure de latence
dans ce lot ; les rendus sont désormais parallèles (`Promise.all`), un rejeu de
trente messages faisant sinon trente-deux allers-retours séquentiels au magasin
partagé, bornés à 50 ms chacun.

## Preuve

- `dev` fusionnée dans la branche sans conflit, **SHA de `dev` contenu : `58834c781`**.
- Les quatre cliquets que `dev` portait rouges, rejoués sur l'arbre **fusionné** : verts.
- Voie de parité de la passerelle sur l'arbre fusionné : **126/129 suites vertes**.
  Les 3 rouges (4 témoins) sont les suites HEIC documentées par le `CLAUDE.md`
  racine — discriminant joué : `heif-convert`, `avifenc` et `jpegtran` **ABSENTS**
  du conteneur, installés par la CI. Rouge d'environnement, pas de lot.
- `npx tsc --noEmit` passerelle : exit 0. Budgets de taille : 626 / 190 / 906 lignes.
