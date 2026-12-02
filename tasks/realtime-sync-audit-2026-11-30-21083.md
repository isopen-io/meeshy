# 2026-11-30 — Un verdict à TROIS états exige une LECTURE à trois réponses (#21083)

**Date** : 2026-11-30 · **Branche** : `claude/exciting-planck-aifewp` · **Issue** : #21083

Suite de la chaîne #20990 → #21033 → #21078 → #21086. Branche partie de `dev` à
`66f5dd7ad` ; **`dev` a reçu #21081 pendant le lot** (`f664ef1da`), qui réécrit
exactement cette fonction — la fusion a donc gardé ses corrections et le
correctif est reposé dessus (voir § *Ce que la fusion de `dev` a changé*).

## Le défaut

`StatusHandler._typingAudienceVerdict` (`_getBlockedSocketIdsInRoom` avant
#21081) décide **laquelle des deux lois**
gouverne une frappe en cherchant la ligne de participation du frappeur dans la
lecture d'audience :

```ts
const typerIsRegistered = participants.some((p) => p.userId === userId);
const hiddenUserIds = typerIsRegistered
  ? await this._typingDeniedAmong(userId, onlineParticipantUserIds)   // CERCLES
  : await getBlockedUserIdsAmong(this.prisma, userId, onlineParticipantUserIds); // BLOCAGE seul
```

Trois phrases s'écrasaient sur ce booléen, et c'est **l'ignorance qui héritait
du régime le plus permissif** :

| ligne du frappeur | ce que ça veut dire | la loi juste | ce qui s'appliquait |
|---|---|---|---|
| présente, `userId` posé | inscrit et vivant | cercles (`dm.typing`, #14107 MSG-05) | cercles ✔ |
| présente, `userId` nul | invité de lien, **pas de cercle** | blocage seul | blocage seul ✔ |
| **ABSENTE** | **on ne sait pas** | **fail-closed ⇒ cercles** | **blocage seul ✘** |

Un frappeur inscrit dont la participation cesse d'être active **en cours de
rafale** voyait donc son `typing:stop` calculé sous le blocage seul, strictement
plus faible. Partaient vers des lecteurs que `dm.typing` refuse : son `userId`,
son `username` et son `displayName` — et le `typing:start` correspondant, lui,
avait bien été gardé par les cercles, si bien que ces lecteurs recevaient une
retraction d'une frappe qu'ils n'avaient jamais vue.

## Ce que l'issue affirmait, et ce que l'arbre dit

| affirmation de #21083 | mesuré sur `dev` à `66f5dd7ad` |
|---|---|
| le prédicat décide des deux lois sur l'absence de la ligne | **vrai** |
| un frappeur « désactivé, **banni**, retiré » n'est rendu par aucune lecture | **faux pour le banni** : `scanActiveParticipants` lit `isActive` NU, bannis COMPRIS et délibérément (`DELIBERATELY_WIDE`, une liste de REFUS se bâtit sur le sur-ensemble). Un banni-mais-actif est `'registered'`, et il l'était déjà. Seul `isActive: false` — retiré, parti, participation désactivée — produit le défaut |
| « portée **bornée à un `stop`** » | vrai de la FENÊTRE, incomplet sur les CHEMINS : la retraction a **trois** entrées qui atteignent ce site (`typing:stop`, départ de conversation, déconnexion du socket) |
| la forme juste est un verdict à trois états | vrai, **et insuffisant** — voir ci-dessous |

## Le point que l'issue ne nommait pas : la troisième réponse était INATTEIGNABLE

La table de l'issue prescrit « ligne présente avec `userId: null` ⇒ blocage
seul ». **Cette ligne ne pouvait PAS revenir.** La borne de la lecture est

```ts
narrowing: [{ userId: { in: boundedKeys } }]
```

et `Participant.userId` est `String?`, **nul pour tout invité de lien**
(`schema.prisma:1059`) : aucune valeur de la borne ne nomme sa ligne. La
projection ne demandait pas `id` non plus, donc même revenue, la ligne n'aurait
rien porté qui permette de la reconnaître.

Conséquence, et c'est elle qui décide de la forme du correctif : **appliquer le
verdict à trois états sur la lecture inchangée aurait classé TOUT invité de lien
en `'unproven'`**, donc sous les cercles — et `pairAccessAmong` sur un
`Participant.id` ne nomme personne, donc frappe tue pour tous ses lecteurs.
Le correctif aurait transformé une fuite bornée en panne généralisée.

> **Un verdict à trois états n'ajoute rien s'il se pose sur une lecture qui n'a
> que deux réponses : il renomme l'ambiguïté.** La question à poser à tout
> enrichissement de verdict n'est pas « mes trois cas sont-ils justes ? » mais
> **« la lecture qui m'alimente peut-elle PRODUIRE mes trois cas ? »** — et elle
> se répond sur le `where` et le `select`, jamais sur le code qui les lit.

### Un témoin de valeur ne voit cette régression QUE si son double évalue le `where`

Mesuré dans les deux harnais, et l'écart est la leçon :

| harnais | sous la mutation « verdict seul, lecture inchangée » |
|---|---|
| double `jest.fn().mockResolvedValue(rows)` (`StatusHandler-21083.test.ts`) | le témoin « invité de lien » reste **VERT** — le double rend les lignes qu'on lui dit, `id` compris, quel que soit le `select` et quelle que soit la clause |
| monde qui ÉVALUE la clause (`messagingWorld` / `matchesMongoWhere`, `StatusHandler.circleTyping.test.ts`) | le témoin « invité de lien » **ROUGIT** : sa ligne porte `userId: null`, donc aucune valeur du `in` ne la nomme, donc elle n'est pas rendue |

Les deux témoins restent nécessaires et aucun ne subsume l'autre : celui de
PROJECTION dit ce que la requête DEMANDE (et il est le seul instrument là où le
double ne juge rien), celui de VALEUR dit ce que la loi SERT. La règle du dépôt
— « une lecture résolue se garde par DEUX témoins, un de PROJECTION et un de
VALEUR » (§ *Language Resolution*, troisième piège ; § *Toute porte qui sert les
DROITS d'un participant*) — gagne ici sa précision manquante : **un témoin de
valeur n'atteste une clause que si son double la lit.** Et le dépôt a ce
double ; c'est là que le témoin de la loi appartient.

## QUATRE témoins existants gelaient la branche fautive

`makeBlockedScenario` (`status-handler-fixtures.ts`) rendait la ligne du
LECTEUR et **pas celle du frappeur**. Les trois témoins de confidentialité du
blocage de la frappe — `handleTypingStart`, `handleTypingStop`, et le chemin de
déconnexion — passaient donc par `getBlockedUserIdsAmong`, c'est-à-dire par la
branche **qu'un frappeur inscrit ne doit jamais prendre**. Ils attestaient un
régime qui n'est celui de personne dans leur scène.

La scène traverse désormais la loi des cercles, avec une demande d'ami ACCEPTÉE
qui porte la paire AU-DESSUS du plancher de `dm.typing` : le niveau n'est donc
pas ce qui refuse, et **le blocage reste le discriminant** — vérifié par
mutation (blocage retiré ⇒ les trois rougissent).

> **Un témoin de confidentialité peut être vert parce qu'il emprunte la branche
> du défaut.** Son verdict est juste, sa scène ne l'est pas, et rien ne les
> confronte. Devant un témoin de loi, demander : *sous QUEL régime ma fabrique
> fait-elle tomber ce site, et est-ce celui de la scène que j'annonce ?*

**Le quatrième est le plus explicite, et il NOMMAIT la confusion.**
`StatusHandler.circleTyping.test.ts` § « un invité de lien qui écrit garde la
règle d'avant » modélisait l'invité en **retirant sa ligne de participation du
monde** (`.filter((id) => !(options.anonymousTyper && id === TYPER))`). Son nom
disait « invité de lien » ; son monde n'en contenait aucun, seulement un
frappeur sans ligne — c'est-à-dire exactement le cas `'unproven'` que ce lot
arbitre à l'opposé. Le témoin attestait donc le défaut sous le nom du cas
légitime.

Sa scène porte désormais une ligne `{ id: TYPER, userId: null }`, la seule forme
qui PROUVE l'absence de cercle, et un témoin frère y modélise la ligne
INTROUVABLE. **Les deux ne peuvent être verts ensemble que si la borne nomme la
ligne du frappeur sous les deux colonnes** — vérifié par mutation : lecture
revenue à `{ userId: { in: … } }` ⇒ l'invité de lien rougit, l'introuvable reste
vert.

> **Une fabrique qui modélise un état du produit par l'ABSENCE d'une ligne
> affirme que cet état est indiscernable de l'ignorance.** C'est une
> affirmation de modèle, elle se vérifie sur le schéma — ici
> `Participant.userId String?`, qui dit qu'un invité de lien a bien une ligne —
> et quand elle est fausse, le témoin qui la porte garde le défaut sous le nom
> du cas légitime.

Deux corollaires de harnais tombés dans le même lot :

- **`makePrisma` JETAIT silencieusement les modèles qu'elle ne connaît pas.**
  Elle ne recomposait que `conversation`, `participant` et `user` : un double
  qui déclare `userRelation`, `friendRequest` ou `communityMember` les voyait
  disparaître, la loi tombait sur un `undefined`, et le `catch` du gestionnaire
  avalait la cause — un rouge sans diagnostic lisible. Les clés inconnues
  passent désormais.
- **`socket.to()` rend TOUJOURS le même diffuseur dans la fabrique**, donc vider
  le seul `socket.to` laisse l'émission du tour précédent dans le journal du
  diffuseur : l'assertion « rien n'est parti sans exclusion » tombe alors sur le
  `typing:start` d'avant. On vide ce qu'on interroge.

## La forme retenue

- La borne nomme la ligne du frappeur **sous les deux colonnes** :
  `{ OR: [{ userId: { in: boundedKeys } }, { id: userId }] }` — une disjonction
  sur `_id`, la lecture la mieux indexée de Mongo —, et la projection ramène
  `id`. Le `narrowing` part dans un `AND` : ni `isActive`, ni `conversationId`,
  ni la loi du site unique ne sont touchés (vérifié par le témoin de #20990 qui
  garde la clause sur-ensemble).
- `typerParticipationOf` rend `'registered' | 'link-guest' | 'unproven'`, la
  colonne `userId` interrogée la PREMIÈRE pour qu'une collision d'identifiants
  ne puisse jamais rétrograder un inscrit en invité.
- La polarité est **structurelle** : seul `'link-guest'` — un invité PROUVÉ —
  obtient la loi faible. Toute autre réponse, l'ignorance comprise, passe par
  les cercles. Le coût du refus de trop est borné à quinze secondes par le filet
  local des trois clients ; celui de la fuite ne l'est pas (arbitrage déjà
  mesuré et écrit par #20990, cité sur place).
- Le paramètre du helper **garde le nom `participants`** : `caller-keyed-door-sweep`
  relève les prédicats d'identité écrits sur ce nom, et extraire la loi dans une
  unité nommée lui aurait fait perdre de vue un site qu'il publie. Il en publie
  deux désormais — même site, deux interrogations — et la raison vit dans
  `PORTES_NON_JUGEABLES_GELEES`.

> **Extraire une loi dans une unité nommée ne doit pas coûter la visibilité
> qu'un instrument avait sur elle.** Le cliquet est tombé en MOINS (une entrée
> disparue), ce qui se lit spontanément comme « un site réparé » — alors que
> c'était « un site sorti du champ ». Un cliquet dont l'inventaire maigrit se
> relit dans les deux sens.

## Preuve

| garde | verdict |
|---|---|
| les trois témoins du défaut (loi appliquée, `stop` d'un frappeur retiré, projection) | **ROUGES** avant (3 échecs sur 5), verts après |
| la régression qu'un verdict seul aurait causée | mesurée : invisible au double muet, **ROUGE** dans le monde qui évalue la clause |
| `makeBlockedScenario` — le blocage est bien le discriminant | **ROUGE** par mutation (blocage retiré ⇒ 3 témoins tombent) |
| `StatusHandler.circleTyping` — invité de lien PROUVÉ vs ligne INTROUVABLE | les deux verts ensemble ⇔ la borne nomme les deux colonnes (prouvé par mutation) |
| `src/socketio` + `src/__tests__/unit/handlers` + `src/__tests__/audience-law` + les cliquets ci-dessous, **sur l'arbre FUSIONNÉ** | **257 suites / 3 837 témoins verts** |
| cliquets `caller-keyed-door-sweep`, `audience-law-scope`, budgets de taille (gateway, gateway-test, shared), `jest-suite-count`, `journal-one-file-per-entry`, `lessons-numbering-single-key` | verts |
| `tsc --noEmit` passerelle, sur l'arbre fusionné | 0 erreur |
| `tsc-never-loaded-tests-ratchet` (gate A de #6160) | vert |

## Ce que la fusion de `dev` a changé

Au départ du lot, `21081` n'avait **qu'une occurrence** sous
`services/gateway/src` — le suivi écrit dans l'en-tête de la fonction. #21127
le décrivait comme livré : il décrivait une BRANCHE, pas `dev`. Elle a fusionné
pendant le lot (`f664ef1da`), et la fusion a été faite en gardant ses
corrections :

| ce que #21081 a changé sur ce site | ce que le lot a reposé dessus |
|---|---|
| `_getBlockedSocketIdsInRoom` → `_typingAudienceVerdict` | le verdict à trois états, au même endroit |
| l'énumération passe de `connectedUsers` aux OCCUPANTS de la room (`conversationRoomOccupantKeys`) | `boundedKeys` reste la borne ; la clause `{ id: userId }` s'y ajoute |
| l'exclusion passe des `socket.id` aux ROOMS PERSONNELLES (`exceptRooms`) | le témoin du `stop` assert sur `ROOMS.user(VIEWER_ID)` |
| `TypingAudienceVerdict.cause` gagne `'occupants-unproven'` | inchangé |

Aucun fichier de `dev` n'a été remplacé par la version de la branche : les deux
conflits de code ont été résolus en gardant la phrase de `dev` et en y
réinstallant le dépouillement que la nouvelle forme de clause exige
(`boundedKeysOf`, qui lit la borne à travers la disjonction).

## Ce qui reste

- **#21084** — la fenêtre de course additive (un lecteur qui se connecte
  PENDANT l'`await`) n'est PAS fermée par ce lot : elle porte sur la liste des
  LECTEURS, pas sur la ligne du frappeur. #21081, désormais fusionné, retire
  l'instantané de connectés de l'énumération, ce qui est la réparation que
  l'issue nommait comme préférable — elle est donc à **remesurer**, pas à
  supposer close.
- **#21125, #21126, #21127** restent ouvertes et portent sur l'instrument de
  #21081 (fenêtres de `fetchSockets`, `redis-server` absent de la CI, registres
  encore par processus), pas sur la ligne du frappeur.
