# Cycle 248 — la purge d'un compte effaçait son identité du SERVEUR et la laissait chez les autres (#23314)

**Date** : 2026-12-11 · **Branche** : `claude/exciting-planck-g0pc7f` · **PR** : #23420 ·
**`dev` contenue** : `ee5be30e2` · **Issues** : #23314 (livrée), #23421 (ouverte) ·
**Milestone** : #189 · **Instruit par** : cycle 245 (les lecteurs web et Android de
`user:identity-updated`), leçon du cycle 123 (« suivre la donnée jusqu'au PIXEL »),
#20805 (`prepareAccountExit` : capturer l'audience avant l'écriture qui la détruit)

> **Ce journal a été renuméroté DEUX FOIS en une nuit, 246 → 247 → 248, et
> c'est la mesure qui compte plus que le numéro.** Deux sessions parallèles ont
> livré leur journal sous le même numéro que le mien, chacune fusionnée dans
> `dev` avant celui-ci : `…-cycle246-23402.md` (#23402) puis
> `…-2026-12-12-cycle247.md` (#22835 et al.). Les deux fois, la réclamation la
> plus ANCIENNE garde — la règle que le `CLAUDE.md` racine énonce pour les
> espaces de noms partagés — et les deux fois la cause est la même :
> **un identifiant qui ne s'alloue pas collisionne** (#5102). Un numéro de cycle
> n'est alloué par rien, donc chaque session compte depuis le dernier journal
> qu'elle a LU, et trois sessions actives tombent mécaniquement sur le même
> entier. Deux collisions en une nuit sur un dépôt à dix-neuf branches vivantes
> ne sont pas de la malchance : c'est le taux attendu. Ce qui identifie
> réellement ce journal est sa DATE et son ISSUE, que le nom de fichier porte
> déjà ; le numéro n'est qu'un ordinal de lecture.

## Comment ce cycle a choisi son lot

`node scripts/ci/dev-verte.mjs` a répondu **VERT** (verdict `success`, sha `58834c78`,
run 48842545908), donc il n'y avait pas de rouge hérité à solder — contrairement au
cycle 245. Le lot s'est choisi par CONTINUITÉ : le cycle 245 venait de livrer les
lecteurs web et Android de `user:identity-updated`, et #23314 est l'ÉMETTEUR qui leur
manquait sur le chemin le plus coûteux — la purge RGPD d'un compte.

`node scripts/ci/lot-libre.mjs 23314 --moi claude/exciting-planck-g0pc7f` : **LIBRE**.
Une seule branche vivante sur `origin/dev`, aucun chemin partagé. Le squelette a été
poussé avant la première ligne de logique.

## Le défaut

`anonymizeUserIdentity` (`AccountPurgeService.ts`) remet pseudo, nom, photo, bannière
et contour à la pierre tombale — et n'annonçait RIEN. Le nom et l'avatar d'un compte
effacé restaient dans les listes déjà en cache des autres : une copie de donnée
personnelle que la purge est censée faire disparaître (RGPD art. 17). Le delta de liste
se réglant sur `Conversation.updatedAt`, une conversation que rien d'autre ne touche ne
les resservait jamais ; seule une relecture complète finissait par les chasser.

## Ce que la mesure a changé au lot, trois fois

### 1. La purge DÉTRUIT ses propres audiences — et un émetteur naïf aurait été VERT

`purgeAccountIsolatedData` efface `UserRelation` et `FriendRequest`. Après lui,
`comptesLies` ne nomme plus personne et `profileChangedAudience` rend **[]**. Un
`emitIdentityUpdated` posé après l'anonymisation — la place naturelle, celle où toutes
les autres routes d'identité l'appellent — aurait annoncé à PERSONNE, et son témoin
unitaire serait passé au vert : la fonction est appelée, la charge est juste, l'audience
est celle que la loi rend.

> **Une loi d'audience interrogée APRÈS le geste qui la détruit rend une réponse
> parfaitement valide et parfaitement vide.** Le dépôt connaissait déjà cette forme —
> `prepareAccountExit` (#20805) l'écrit mot pour mot : « l'effacement part AVANT la
> purge des liens, qui fermerait toute réconciliation ultérieure ». Elle n'était pas
> généralisée à l'identité, parce que les deux lots parlent de choses différentes
> (l'écoute et la batterie d'un côté, le nom et l'avatar de l'autre) — et c'est la
> question à poser à tout émetteur posé sur un chemin de SUPPRESSION : *la loi que
> j'interroge lit-elle des lignes que ce chemin vient d'effacer ?*

Les DEUX audiences sont capturées, y compris celle que les lignes `Participant`
survivantes rendraient encore lisible (mesuré : aucune étape de la purge ne touche
`Participant.isActive`, seul son `displayName` est réécrit). Capturer la moitié
strictement nécessaire aurait fait dépendre l'invariant du lot d'une affirmation sur une
liste de tables — vraie aujourd'hui, et qu'aucun témoin ne garde.

### 2. Il ne fallait AUCUN événement neuf, et c'est ce qui rend le lot rétrocompatible

Une purge est un changement d'identité comme un autre : elle voyage sur les deux canaux
que les trois clients lisent DÉJÀ (`user:updated` #8889, `user:identity-updated` #23310).
Zéro livraison client, et un client déjà installé en profite (#9223). Vérifié jusqu'au
pixel sur le web, les deux moitiés étant nécessaires et aucune ne suffisant :

| canal | ce qu'il repeint | lu par |
|---|---|---|
| `user:updated` | le NOM (en groupe) et la PHOTO | `profileRepaintOfUserUpdated` → `repaintProfile` |
| `user:identity-updated` | l'AVATAR et le CONTOUR, après relecture de `GET /users/identities` | `applyUserIdentityUpdated` |

Le lecteur d'identité du cycle 245 ne repeint PAS le nom, par une décision mesurée (la
route d'identités ne sert ni prénom ni nom, les passer à `null` les effacerait). Un lot
qui n'aurait émis que `user:identity-updated` — ce que l'issue nommait dans sa preuve
attendue — aurait donc retiré l'avatar du compte purgé **en laissant son nom**, c'est-à-dire
la moitié la plus identifiante.

> **Une issue qui nomme l'événement à émettre nomme un MOYEN, pas le résultat.** La
> question à lui poser est : *ce canal, chez le client, atteint-il tout ce que le défaut
> décrit ?* — et elle se répond dans le lecteur, pas dans l'émetteur.

Et `GET /users/identities` sert bien la pierre tombale : son `where` est
`{ id: { in: ids } }`, sans filtre `isActive` (vérifié). Sans cela, le client aurait
relu, reçu une absence, et gardé sa copie — un correctif dont la valeur n'atteint
personne (cycle 122).

### 3. La garde fail-closed, et pourquoi elle n'est pas décorative

L'annonce relit la ligne et ne dit rien tant que `username` n'est pas celui
qu'`anonymizedUsername` fabrique — son unique producteur, donc une DÉCLARATION, pas un
indice (même forme que le second verrou de `notificationLocKey`, cycle 125). L'étape
d'anonymisation est best-effort : sans cette garde, une anonymisation en ÉCHEC faisait
rediffuser à tous les co-participants le nom et la photo **réels** de la personne, sous
un signal qui affirme que son identité vient de changer. Le correctif aurait créé une
rediffusion d'identité là où il n'y avait qu'une copie périmée.

Et ce que l'annonce porte, elle le **LIT** sur la ligne : retaper `firstName: 'Compte'`
au site d'annonce fabriquerait une jumelle de la pierre tombale, libre de diverger du
seul site qui l'écrit.

## Le défaut VOISIN, trouvé en écrivant le témoin d'ORDRE

Le second témoin de `MaintenanceService.purged-identity.test.ts` demandait seulement
« une capture qui lève n'empêche rien ». Il a rendu un journal **VIDE** : la capture
était le seul des cinq appels de la boucle d'expiration hors d'un
`bestEffortDeletionStep`, donc son rejet remontait au `catch` de la boucle, qui abandonne
la demande ENTIÈRE. Un accroc sur un canal **latéral** et cosmétique faisait sauter les
quatre étapes qui SONT la purge — ce que `privacy.json` promet.

> C'est exactement la forme que le `CLAUDE.md` de la passerelle documente depuis le
> cycle 62, à propos d'une copie de test qui plaçait le drain de la file hors-ligne DANS
> le `try` : « l'inverse exact de la production, qui les place APRÈS pour qu'un accroc
> Mongo sur l'instantané (cosmétique) n'échoue jamais le rejeu (destructif) ». **La règle
> était écrite, motivée, et le lot qui ajoutait le cinquième appel l'a quand même
> enfreinte** — parce qu'un `prepare` qui rend une valeur ne RESSEMBLE pas à une étape
> best-effort : il ressemble à une initialisation, et on n'enveloppe pas une
> initialisation. Le discriminant n'est pas la forme de l'appel mais **ce qui se passe
> en aval s'il lève**.

Et il n'a pas été trouvé par relecture : il a été trouvé parce que le témoin a assert sur
le journal ENTIER (`toEqual`) au lieu du seul fait attendu. Un `expect(journal).toContain`
l'aurait manqué.

## Le budget de taille, et ce que l'extraction a trouvé

La CI a refusé le lot sur `gateway-file-size-budget` : `MaintenanceService.ts`
était à **999 lignes sur `dev`** — UNE sous le seuil — et le lot l'a porté à
1 024. La réparation n'est pas un plafond relevé mais l'EXTRACTION que la règle
exige, par RESPONSABILITÉ : `processAccountDeletionRequests` faisait deux choses
qui ne partagent que la table — EXPIRER les grâces (cinq étapes destructrices)
et RELANCER par e-mail. La seconde part dans
`services/accountDeletionReminders.ts` ; 953 lignes restent.

**Et le déménagement a déplacé un site que le cliquet des soft-states absolvait
PAR FICHIER.** Son rouge — « une absolution périmée absout le suivant » — a mené
à la raison gelée, qui dit ceci : `{ lastReminderAt: null }` **EST
l'interrupteur de la passe**. Aucun créateur ne pose la colonne, délibérément
(#19802 avait écrit la discipline d'écriture et l'a RETIRÉE quand l'audit du
cycle 184 a montré qu'elle était l'interrupteur), et sur le connecteur MongoDB
cette forme n'apparie pas un champ ABSENT : rien ne part. « Réparer » le filtre
enverrait un courriel la nuit où le compte est détruit, puis tous les sept jours
SANS FIN, vers `…@deleted.meeshy.invalid` — un TLD réservé, depuis le domaine
d'envoi de production. La réparation est une décision du porteur (#19900).

> **Un déménagement de code déplace les clés de tout ce qui l'absout.** Et ici
> l'absolution ne portait pas une dette mais une GARDE, dont l'énoncé ne vivait
> QUE dans la raison gelée d'un cliquet — invisible à qui ouvre le fichier.
> L'avertissement est donc désormais en tête du module, et la mutation qui
> l'« arrangerait » (`isSet: false`) fait tomber trois témoins. Déplacer du code
> protégé par une absolution est l'occasion de demander **ce que l'absolution
> protège, et si l'endroit où elle le dit est l'endroit où on le lira.**

### Et l'extraction a cassé DEUX cliquets de plus, chacun pour une raison instructive

**`recipient-language-projection-sweep` (#4642) garde le COUPLE `select` / appel**,
et ma première version du module l'avait rendu AVEUGLE : j'avais découpé en deux
exports — `accountDeletionReminderCandidates` (la requête) et
`sendAccountDeletionReminders` (la descente) —, si bien que le balayage recevait
son `user` par PARAMÈTRE et ne savait plus remonter la chaîne. Il l'a dit comme
il doit le dire : « n'a AUCUNE chaîne qu'il ne sache remonter — le silence n'est
pas un verdict ».

> **Un découpage qui sépare une requête de son consommateur ne perd pas une
> fonctionnalité : il perd la GARDE.** Le défaut qu'elle existe pour attraper —
> l'appel adopté, la projection gardée étroite — y redevient indiscernable d'un
> site juste, ce qui est MOT POUR MOT le défaut d'origine de #4642. Le remède
> n'est donc pas une exemption : c'est de garder la requête et sa descente dans
> la MÊME fonction (`sendDueAccountDeletionReminders`), ce que faisait la version
> d'avant extraction — et de l'écrire sur place, pour que le prochain découpage
> sache ce qu'il casserait.

**Le cliquet de typecheck des tests (#6160)** est passé de 76 à 79 : mon témoin
de caractérisation déclarait `jest.fn(async () => ({}))` pour le double de
`update`, donc `mock.calls[0]` typé tuple VIDE et `[0]` qui ne compile pas
(`TS2493`). Le plafond ne monte pas — c'est un plancher : le double DÉCLARE son
argument, et la mesure revient à **76 exactement**. C'est la même réparation que
le cycle 245 avait faite sur un double de `findFirst`, pour la même raison.

## Preuve

| garde | verdict |
|---|---|
| `accountPurgeIdentityAnnounce.test.ts` — la loi | **8/8** |
| `MaintenanceService.purged-identity.test.ts` — l'ORDRE | **2/2** |
| `apps/web/.../purged-identity-repaint.test.ts` — le PIXEL, sur les charges émises champ pour champ | **2/2** |
| suites appelantes des deux émetteurs (10 fichiers) | **142/142** |
| `MaintenanceService` + `identity-updated` + `profile-changed` + `AccountPurgeService` + wiring | **146/146** |
| `tsc -p services/gateway/tsconfig.json` | **0 erreur** |
| `tsc-never-loaded-tests-ratchet`, rejoué SEUL | **2/2**, plafond tenu |
| `apps/web` — `src/lib/people/` + `my-portrait.test.ts` | **44/44** |
| voie de parité passerelle (129 suites) | **126 vertes, 2 368 témoins** |
| `accountDeletionReminders.test.ts` — caractérisation de l'extraction | **6/6** |
| `recipient-language-projection-sweep` | **vert**, chaîne remontée, inventaire des étroites VIDE |
| `tsc-never-loaded-tests-ratchet`, rejoué SEUL après extraction | **2/2** ; mesure directe : **76** non muettes pour un plafond de 76 |
| `gateway-file-size-budget` + `soft-state-equality-filter-guard` + `pending-state-write-discipline` | **42/42** |

**Cinq mutations prouvées ROUGES** : la capture retirée (2 témoins), la garde de pierre
tombale retirée (1), l'annonce placée avant l'anonymisation (1), la capture sortie du
best-effort (1), et l'interrupteur de la passe de rappels « réparé » en `isSet: false`
(3).

### Les trois rouges de la voie de parité ne sont pas de ce lot

`UploadProcessor.heif-conversion`, `tus-handler-heif-conversion` et `ExifStrip.gain-map`
— exactement les trois suites que le `CLAUDE.md` racine nomme. Le discriminant prescrit
le confirme : `heif-convert`, `avifenc` et `jpegtran` sont **ABSENTS** du conteneur,
`ffmpeg` et `redis-server` présents. Quatrième espèce de rouge d'environnement : rien à
corriger dans le dépôt, un fait à connaître.

## Suivis ouverts

- **#23421 — `POST /account-deletion` (`purge`) n'annonce pas.** Rejeu par construction,
  audience plus pauvre (liens déjà effacés). Le trou qui reste : passe automatique en
  échec + clic « supprimer maintenant » ⇒ rattrapage à la relecture complète seulement.
  Même milestone (#189).
- **Suivis des cycles précédents intacts** : #23396 (un rouge hérité de `dev` a un
  porteur), #23395, #22338, #22130, #22060, #21993, #21661, #21721, #21625 pt 2, #21683,
  C5–C7 de l'audit, S6 du cycle 240, et le suivi du cycle 244 sur la portée de
  `dev-verte.mjs`.
