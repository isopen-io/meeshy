# Cycle 298 — `dev` était ROUGE, et la réparation la plus rapide désarmait la garde (#23913)

Routine d'amélioration continue de la messagerie, 2026-12-14 05:46 UTC.
Branche `claude/exciting-planck-2sk1fz`, issue **#23913**, milestone #354
(« La file hors ligne arme pour qui l'émission n'a pas atteint, pas pour qui est
connecté »).

## Ce que le relevé de terrain a rendu

`node scripts/ci/dev-verte.mjs` : **ROUGE**, verdict `failure` du
2026-12-14T03:28:54Z sur `f25bf637`, trois jobs — *Tests · gateway · tranche
3/3*, *Tests · gateway · couverture fusionnée*, *Verdict CI*. Reproduit à
l'identique en conteneur après préparation de l'arbre (`prisma generate` +
`bun run build` dans `packages/shared`) : **7 témoins rouges, 2 suites**, le même
compte qu'en CI.

Ce n'était donc **aucune** des six espèces de faux rouge du `CLAUDE.md` : ni
artefact périmé, ni binaire absent, ni divergence de runner, ni saturation
mémoire. Un vrai rouge de dépôt.

## Les deux causes, du même commit, de nature OPPOSÉE

`f25bf6370` (#23892, PR #23905) a changé `enqueueForOfflineParticipants` de deux
façons, et c'est la deuxième qui compte.

| # | ce qui a changé | nature |
|---|---|---|
| 1 | les 14 sites d'enfilage déclarent leur `liveAudience` ⇒ un `toEqual` exact de `attachment-delete-forwarded-copy.test.ts` ne l'attendait pas | **attente périmée** — le témoin a raison de tomber, l'attente se met à jour |
| 2 | `connectedUsers.get(queueKey)` **hissé au-dessus** du `has` | **régression de contrat** — le code est faux, pas le témoin |

## La seconde est le lot, et sa forme est la leçon

Le contrat est ÉCRIT sur place depuis #16687, et il dit déjà ce qui vient
d'arriver :

> `has` D'ABORD, et `get` seulement ensuite : l'ordre fait partie du contrat. Un
> appelant peut passer une carte dont `get` n'est pas appelable pour une clé
> absente, et le court-circuit est ce qui le garantit — **hisser le `get`
> au-dessus du `has` a cassé le scellement au repos de toute la file le temps
> d'une révision.**

#23892 a hissé le `get` **quatre lignes sous cette phrase**, qu'il a laissée
intacte. Le geste était une factorisation raisonnable — un `get` au lieu de deux
— et c'est précisément pourquoi il se rejouera : rien ne distingue, à la
lecture, « factoriser » de « hisser ».

> **Un commentaire qui NOMME un défaut passé ne l'empêche pas de revenir — il
> documente qu'une personne l'a su une fois.** C'est la leçon 307 (« une règle ne
> se propage pas depuis son énoncé : elle vaut là où quelqu'un l'a récitée »),
> rejouée sur un énoncé posé À L'ENDROIT EXACT du défaut. La proximité ne
> suffit pas ; seul un témoin suffit.

### Ce qui l'a attrapé était un ACCIDENT, et la réparation rapide le retire

Le seul site du dépôt qui exerçait l'ordre est le double de
`atRestDeliveryQueue.test.ts`, qui construit son `connectedUsers` en
`Set<string>()` — un `Set` n'a pas de `.get`, donc `TypeError`, avalée par le
`catch` englobant, **zéro entrée enfilée, zéro appel à `enqueue`**. Le témoin ne
parle pas de l'ordre de sondage : il parle du scellement au repos, et il est
tombé par ricochet.

#23911 / PR #23912 réparent par `Set` → `Map`. C'est **la bonne réparation de ce
double** (la `Map` est la forme de production) et **la bonne urgence** — ce lot
ne la conteste pas, et la cède : elle a été déclarée à 05:37, dix minutes avant
ce cycle, et `node scripts/ci/lot-libre.mjs 23911` rend « TU CÈDES ». Mais prise
seule, elle laisse l'inversion en production **en supprimant la seule chose qui
la voyait**.

> C'est la règle du dépôt retournée contre elle-même : *un témoin qui ne peut pas
> tomber n'est pas un témoin* — ici, un témoin qu'on **aligne sur le défaut
> qu'il vient de nommer**. La question à poser devant tout rouge n'est pas
> « quelle est la plus petite édition qui rend le vert ? » mais **« le témoin
> a-t-il tort, ou a-t-il raison ? »** — et les deux causes de ce commit
> répondaient différemment, à une ligne d'intervalle.

## L'implémentation

- `offlineParticipantQueue.ts` : le `get` est **factorisé sans être hissé** —
  `connectedUsers.has(k) ? connectedUsers.get(k) ?? {} : null`. Un seul `has`, un
  seul `get`, et le `get` hors de portée d'une clé que `has` refuse. Les deux
  propriétés que #23892 confondait sont compatibles ; c'est leur confusion qui a
  coûté le cycle.
- `__tests__/offline-queue-reachability-probe-order-23913.test.ts` : le contrat
  gelé par un témoin qui le **NOMME** — une `ReachabilityView` dont `get`
  **JETTE** pour toute clé que `has` refuse. Aucune réparation de double ne peut
  le désarmer : il porte sa propre vue.
- Le commentaire de #16687 **pointe désormais le témoin**. Un énoncé sans adresse
  de garde est ce qui vient de céder deux fois.

### Le témoin a DEUX moitiés, et la seconde n'est pas décorative

| témoin | ce qu'il porte | la mutation qu'il attrape |
|---|---|---|
| compte **ABSENT** : `gets` est vide ET l'entrée est enfilée | l'ORDRE | le `get` hissé |
| compte **PRÉSENT** : `gets` porte la clé ET rien n'est enfilé | que le `get` existe encore | le `get` **retiré** |

Sans la seconde, supprimer le `get` entier rendrait la première verte — et la
file cesserait de voir les départs de salon, c'est-à-dire exactement ce que
#23892 venait d'ajouter. Et l'assertion qui porte la règle est `gets`, pas
l'absence de `throw` : « ça n'a pas jeté » est vrai de toute vue permissive,
donc **vrai du défaut dès que le double est une `Map`** — c'est-à-dire vrai
après #23912.

## La preuve que l'argument n'était pas une hypothèse (arbre FUSIONNÉ, après #23912)

#23912 a été fusionnée sur `dev` à 06:11 UTC, et le porteur a fusionné `dev`
dans cette branche dans la même minute (`2a462ae235`, propre, les deux seules
éditions de #23912 et rien d'autre). L'arbre porte donc **les deux moitiés**, et
la question que ce lot posait devient MESURABLE au lieu d'être argumentée.

Mutation : le hissage de `f25bf6370`, rejoué tel quel sur cet arbre.

| suite | sous la mutation |
|---|---|
| `atRestDeliveryQueue.test.ts` — **avec la `Map` de #23912** | **VERT** |
| `offline-queue-reachability-probe-order-23913.test.ts` | **ROUGE** |

C'est exactement ce que l'issue affirmait, et ce n'est plus une affirmation : le
témoin qui avait attrapé le défaut par ricochet **ne le voit plus du tout**, et
le témoin nommé est désormais la seule chose du dépôt qui le voit. Si ce lot
n'avait pas existé, le hissage serait revenu sans qu'aucun rouge le dise — la
réparation de `dev` ayant retiré le seul détecteur en route.

> **Une réparation qui rend le vert peut emporter le détecteur avec le symptôme,
> et le constat ne se fait qu'APRÈS, sur l'arbre fusionné.** Le discriminant
> n'est pas « ma suite passe-t-elle ? » mais **« sous la mutation d'origine, qui
> tombe encore ? »** — question qu'on ne peut poser qu'une fois les deux lots
> réunis, donc jamais depuis la branche d'un seul des deux.

## Ce que ce lot NE prouve pas, et qui est écrit pour ne pas se relire comme une garde complète

**L'inversion est LATENTE en production, pas une panne constatée.** Les deux
fournisseurs de `connectedUsers` — `MeeshySocketIOHandler:176`
(`manager.getReachability()`) et son relais dans
`services/attachments/media-processing/ready-listener.ts:67` — rendent la `Map`
du manager, dont `get` est appelable pour n'importe quelle clé. Ce qui est gardé
ici est le **CONTRAT du type** (`ReachabilityView` est STRUCTUREL : son `get`
n'est contraint que pour les clés que `has` admet), sur le seul chemin du dépôt
où une entrée perdue l'est **DURABLEMENT** — rien ne rejoue ce qui n'a jamais été
écrit.

Dire « piège armé » et non « incident » est la même distinction que
`DELIBERATELY_WIDE` ↔ `MEASURED_NOT_INSTRUCTED` : les confondre transformerait
une dette en autorisation, ou une latence en panne.

## Gates

| gate | résultat |
|---|---|
| `npx tsc --noEmit` (passerelle) | **0** |
| témoin #23913, sur l'arbre AVANT le correctif | **ROUGE** sur l'assertion d'ORDRE, l'autre moitié verte |
| témoin #23913, après | **2 / 2** |
| `atRestDeliveryQueue.test.ts`, **double `Set` INCHANGÉ** | **vert** — le correctif de production suffit, les 6 témoins reviennent sans toucher au témoin |
| `attachment-delete-forwarded-copy.test.ts` | reste rouge **par décision** : c'est le fichier de #23912, lot cédé |

## Ce qui reste, nommé

- **`dev` ne repasse au vert qu'une fois #23912 fusionnée** : l'attente périmée
  de `liveAudience` est dans son périmètre, pas dans celui-ci. Les deux lots sont
  **disjoints par fichier** et se fusionnent dans n'importe quel ordre.
- **Aucun cliquet ne refuse un `get` hissé ailleurs.** Ce lot garde UN site, par
  un témoin de comportement. Un balayage des lecteurs de `ReachabilityView` qui
  exigerait l'ordre partout serait de la famille `gates-transverses` — **lot à
  part**, et il n'a de valeur que s'il nomme ce qu'il ne sait pas juger.
- **#23894** (« chaque site d'enfilage DÉCLARE l'adresse de son émission
  vivante ») reste ouverte ; ce lot ne la touche pas.
- **#23768** reste le plafond de cette routine pour les lots Android et iOS.
