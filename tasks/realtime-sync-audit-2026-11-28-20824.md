# 2026-11-28 — L'édition atteint la liste comme le fil (#20824)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` · **Issue** : #20824

**À la suite de** : l'audit adversarial lancé pendant #20817. Troisième lot du
même cycle de routine, et le second dont le défaut est VIVANT.

## Le défaut

`message:new` part en régime PAR LECTEUR dès que le message porte une pièce
protégée (`messageNewEmission.emitPerReader`) : sa destination est la room
PERSONNELLE de chaque lecteur admis — room qu'on GARDE en quittant le fil pour
la liste. Mesuré, et pas supposé : `handleConversationLeave` fait
`socket.leave(ROOMS.conversation(…))`, et iOS l'émet en sortant de l'écran
(`leaveConversation`).

Les QUATRE familles d'ids — `deleted`, `expired`, `pinned`, `unpinned` — ont
reçu le correctif correspondant (#18556, #19943, #20007) et adressent
`conversationAudienceRooms`. **L'édition, seule, est restée sur
`conversation:<id>`.** Et la file hors ligne ne la rattrape pas : elle saute les
comptes CONNECTÉS.

Un lecteur revenu sur sa liste gardait donc la bulle d'AVANT — en
`staleTime: Infinity` côté web — et **le cas où une édition est une RÉDACTION
est exactement celui qui coûte.**

## Ce qui a tenu l'édition dehors : une note juste, et qui ne pose pas la bonne question

Le site porte, depuis #19943, cette justification :

> « Élargir n'ouvre aucune surface de confidentialité : ces charges ne portent
> que des ids, jamais de contenu (c'est ce qui rend l'arbitrage simple, **et ce
> qui le distingue de l'édition, gardée par `readership`**). »

Chaque mot est vrai. Et elle répond à une question de **SÉCURITÉ** — « élargir
fuirait-il ? » — là où ce qui restait était une question de **COMPLÉTUDE** :
« la portée étroite perd-elle un lecteur AUTORISÉ ? »

> **Une note qui justifie de ne PAS faire quelque chose répond à la question
> qu'elle se pose, et scelle celle qu'elle ne se pose pas.** Elle se relit comme
> un arbitrage complet parce qu'elle contient un arbitrage — et c'est
> précisément ce qui dispense de le refaire. Devant une exemption écrite,
> demander : *de quelle question est-elle la réponse, et est-ce la mienne ?*

C'est la forme du cycle 124 (« un champ qui DÉCLARE une restriction ne la fait
pas respecter ») déplacée sur une PROSE de décision : la note déclare un
périmètre, elle ne dit rien de ce que le périmètre perd.

## Pourquoi élargir ne fuit pas, et ce n'est pas un pari

`readership` garde déjà l'édition, et il la garde **par des NOMS DE ROOM** :
`blockedReaderKeys` porte les lecteurs bloqués **et** ceux que le plancher
d'historique exclut (le journal de `messageReadership` le dit : « every floored
reader excluded »), et la branche d'émission les retire par
`except(ROOMS.user(clé))`. Élargir aux rooms personnelles ne les atteint donc
pas : leur room sort de la MÊME diffusion.

Et une lecture de `readership` qui ne conclut pas n'arrive jamais là :
l'appelant se tait avant (`readership.kind === 'unknown'` ⇒ rien en direct,
rien en file). Vérifié avant d'écrire — c'est ce qui distingue cet
élargissement d'un élargissement de cas fail-OPEN, qu'il aurait fallu refuser.

## Le paramètre REQUIS a nommé deux appelants que le correctif oubliait

`audienceRooms` est **requis**, sans valeur par défaut. `tsc` a donc refusé de
compiler et nommé **deux autres appelants** d'`emitEditedToReaders` :

| appelant | ce qu'il portait |
|---|---|
| `handlers/MessageHandler.ts` (transport **SOCKET**) | le plan par lecteur ne couvre que les messages qui PORTENT une pièce : une édition de **TEXTE** repliait sur la room de conversation, et perdait le même lecteur |
| `callSummaryEditedDelivery.ts` | idem, pour l'édition d'un résumé d'appel |

**Le défaut était donc dans les TROIS transports, pas dans le seul REST que
l'issue nommait.** Un paramètre optionnel avec un repli sur
`ROOMS.conversation` aurait corrigé un transport sur trois, en silence, et le
lot aurait été vert.

> **La forme d'un correctif décide de ce qu'il attrape.** Un paramètre REQUIS
> transforme le compilateur en relevé d'appelants ; un paramètre optionnel
> transforme les appelants non touchés en angle mort. C'est la même raison qui
> fait préférer une table TOTALE (`satisfies Record<…>`) à une énumération —
> sauf qu'ici l'inventaire est rendu par `tsc`, gratuitement.

## Les quatre harnais qui mentaient par la FORME

Élargir une adresse en tableau a fait rougir **neuf témoins** dans quatre
fichiers, et aucun ne décrivait un défaut : tous supposaient que `to()` reçoit
une CHAÎNE.

- Trois harnais faisaient `to: (room) => chain([room], …)` : le tableau entrait
  comme **UN élément**, `rooms.includes(…)` rendait faux, et les prédicats ne
  voyaient plus aucune émission. Ils APLATISSENT désormais, comme leur propre
  `except` le faisait déjà juste en dessous.
- Deux assertions portaient la room de conversation SEULE. Elles sont rouvertes
  **sciemment**, l'élargissement étant le lot — même forme et même mot que
  celles de `deleted` lors de #19943, qui portent déjà cette note.

**Et un prédicat a dû changer de QUESTION, ce qui est le point utile.**
`e.room === 'user:user-B'` demandait « cette émission NOMME-t-elle cette
room ? ». Dès qu'une diffusion adresse plusieurs rooms et en EXCLUT certaines,
nommer n'est plus atteindre : la diffusion commune nomme la room du lecteur dont
la citation est échue — il fait partie de l'audience — et l'en retire par
`except`. Le prédicat le comptait donc DEUX fois et manquait la propriété que le
témoin garde (« il ne reçoit QUE la variante scellée »). Il demande désormais
« ATTEINT-elle », soit `nommée && !exceptée` — la forme que le fichier frère
(`…historyFloor.test.ts`) portait déjà.

> **Quand une émission passe d'une adresse à plusieurs, tout prédicat qui
> comparait l'adresse change de sens sans changer de texte.** Le compilateur ne
> le voit pas, et un `toEqual` sur une room rougit pour la forme — ce qui donne
> envie de corriger la forme. La question à se poser est celle du prédicat :
> *nommer, ou atteindre ?*

## L'audit adversarial : non bloquant, et il a corrigé une affirmation d'exhaustivité du lot

**Aucune faille bloquante sur l'axe sécurité.** L'audit a vérifié la prémisse
« élargir ne fuit pas » **jusqu'à l'adaptateur** — `apply()` de
`socket.io-adapter` teste `except` pour CHAQUE room de l'union, donc une socket
assise dans la room personnelle d'un exclu est retirée **aussi** de la room de
conversation ; et `@socket.io/redis-adapter` publie `rooms` **et** `except`, si
bien que la propriété tient en multi-nœuds. Il a aussi relevé que le motif
n'est pas neuf : `emitAttachmentUpdated` fait déjà exactement cela, pour un
événement porteur de TEXTE (transcription), dans le même répertoire.

### Ce que le lot affirmait de trop

Le lot écrivait « le défaut était dans les TROIS transports ». C'est vrai des
**trois appelants d'`emitEditedToReaders`** — ce que le paramètre requis a
nommé — et **faux des émetteurs de `message:edited`**, dont il existe un
QUATRIÈME : `services/conversations/globalArrivalsNotice.ts` adresse
`ROOMS.conversation(conversationId)` hors de toute loi `readership`, avec le
même défaut de complétude (la ligne d'arrivées ne se complète pas pour un
lecteur revenu sur sa liste). Charge système, aucun secret ⇒ pas de faille,
mais l'affirmation est amendée.

> **C'est le piège de la leçon 261 que la leçon de ce lot invoque, retourné
> contre lui.** Un paramètre requis rend l'inventaire des APPELANTS d'une
> fonction ; il ne dit rien des ÉMETTEURS d'un événement. Les deux ensembles se
> ressemblent et ne coïncident pas, et c'est le second que la question de
> complétude concerne. Suivi : **#20856**.

### Les trois corrections prises dans le lot

- **La lecture d'audience tournait AVANT la garde `unknown`** sur le transport
  socket : sur ce chemin rien n'est émis, et la lecture journalisait une erreur
  pour une émission qui n'aurait pas lieu. Déplacée dans la garde.
- **Elle était payée pour rien quand le plan par lecteur gouverne** : cette
  branche n'utilise JAMAIS `audienceRooms`. Les trois sites ne la lisent
  désormais que si la branche de ROOM va servir — l'économie porte exactement
  sur les messages à pièce protégée, ceux dont le plan coûte déjà le plus.
- **Le double du témoin neuf JETAIT ses `except`** et republiait l'audience
  entière. Le fichier qui PORTE l'argumentaire « élargir ne fuit pas » était
  donc celui où cet argument ne pouvait pas être testé — « un double mente
  aussi par ce qu'il ACCEPTE ». Il les enregistre, et un cinquième témoin
  exerce la propriété : la room personnelle d'un lecteur sous plancher est
  ADRESSÉE (il est dans l'audience vivante) et RETIRÉE de la même diffusion.
  Mesuré : sous la mutation « les bloqués ne sont plus exclus », il tombe avec
  les deux témoins de plancher préexistants.

### Le coût, mesuré par l'audit

| arbre | lectures `participant.findMany` |
|---|---|
| avant le lot | 1 (le scan des SUSPECTS, rétréci par `joinedAt`/`historyVisibleFrom` — au cas nominal il ne rend rien) |
| après | 2 (la seconde est l'audience ENTIÈRE, sans rétrécissement) |

Ce n'est donc **pas** « un chemin qui le payait déjà » : c'est un coût neuf, que
les quatre familles d'ids, `emitAttachmentUpdated` et l'enfilage hors ligne
paient déjà par ailleurs. Les deux économies ci-dessus le réduisent au cas qui
en a besoin.

### Les deux constats qu'il laisse ouverts

- **Un invité au lien ÉCHU est servi dans la branche `kind: 'room'`** (fenêtre
  ≤ ~6 min, bornée par `GUEST_LINK_RECHECK_MS` qui déconnecte la socket) :
  `withoutExpiredShareLinks` ne tourne que dans la branche `readers`. Le même
  écart vaut de `message:translation` et d'`emitAttachmentUpdated`. **#20855.**
- **Trois sites porteurs de TEXTE restent en room seule** (`transcription:ready`,
  `audio-translation:*`, et `deliverTextTranslation` dans sa branche
  `kind: 'room'`), et la note de `flooredAudience.ts` qui les y tient — « il
  ÉLARGIRAIT l'audience […] jamais plus » — **est exactement la note-qui-scelle
  la question que ce lot vient de dénoncer**, laissée intacte deux fichiers plus
  loin. **#20857.**

## Preuve

| mutation | témoins qui tombent |
|---|---|
| l'élargissement reverti (`audienceRooms: ROOMS.conversation(…)`) | **2** : « adresse la room de conversation ET les rooms personnelles » et « émet UNE fois, toutes les adresses dans le même appel » |

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `broadcastMessageMutation.editedAudience-20824.test.ts` | 4 verts |
| `src/socketio` + budget de taille + balayages | **211 suites, 3 263 verts** |

Les trois témoins de non-régression du lot sont verts **avant** le correctif
(l'audience exclut le parti et le banni, l'émission reste UNIQUE) : ils ne
mesurent pas le correctif, ils gardent ce qu'il ne doit pas casser — dont
l'unicité de l'émission, parce que Socket.IO ne dédoublonne que PAR émission et
que deux `emit` livreraient deux `message:edited` au lecteur présent dans les
deux rooms (#20779).

## Addendum — le gate de taille a rendu le lot plus propre que sa première forme

Le balayage large a rendu **un rouge de plus que les suites ciblées** :
`gateway-file-size-budget`, règle 3 — `socketio/handlers/MessageHandler.ts`
passait de 2 269 à 2 279 lignes, et c'est un fichier de la **dette héritée**,
donc interdit d'ajout (`CLAUDE.md` : « on extrait d'abord, on ajoute ensuite »).

Le correctif n'est pas un découpage de circonstance : les TROIS transports
portaient le même bloc de quinze lignes — composition de l'audience, raison de
l'élargissement, et la garde de paresse que l'audit venait d'imposer. C'est
exactement la forme que le dépôt a déjà payée six fois sur le plancher de
lecture (#19299, dont deux copies fausses).

`socketio/editedAudienceRooms.ts` porte désormais la règle, sa raison ET sa
paresse. Trois conséquences mesurées :

- `MessageHandler.ts` revient à **2 269** lignes, sa valeur gelée ;
- la mutation du lot tombe sur **UN** site au lieu de trois — les deux témoins
  de #20824 rougissent depuis le module partagé (`perReaderPlan !== null ||
  true`), donc un quatrième transport hérite de la règle et pas de sa recette ;
- `ROOMS` disparaît de deux des trois fichiers, où le lot l'avait importé pour
  la seule branche inerte.

> **Un gate de TAILLE peut rendre un verdict de CONCEPTION.** Le lot avait
> trois copies parce que chaque site avait sa propre raison d'être prudent ;
> c'est le plafond d'un fichier, et rien d'autre, qui a posé la question
> « pourquoi trois ? ». Le balayage large n'a pas seulement confirmé le lot :
> il l'a corrigé.

Preuve de l'addendum : `tsc --noEmit` exit **0** (sans pipe) ·
`gateway-file-size-budget` **5 verts** · `src/socketio` + `src/__tests__/unit/socketio`
**316 suites, 4 286 verts** · mutation du module partagé ⇒ **2 rouges nommés**
(« adresse la room de conversation ET les rooms personnelles des lecteurs
VIVANTS », « EXCEPTE la room personnelle d'un lecteur sous plancher, qu'elle
adresse pourtant »).
