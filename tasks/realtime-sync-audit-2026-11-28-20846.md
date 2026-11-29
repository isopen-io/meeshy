# 2026-11-28 — Une traduction atteint les lecteurs du message qu'elle traduit (#20846)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-82zn4n` · **Issue** : #20846

**À la suite de** : #20824, qui a trouvé ce défaut dans la famille voisine en
instruisant l'audience de `message:edited`, et qui a refusé de le réparer dans
le même lot pour une raison juste — ce site a une TROISIÈME audience que
l'édition n'a pas, et la mêler aurait livré deux arbitrages sous une seule
preuve.

## Le défaut

`deliverTextTranslation` sert la traduction sur les deux branches du verdict de
`translationReaders`. La branche RESTREINTE adressait déjà les rooms
PERSONNELLES des lecteurs admis — c'est elle qui a servi de précédent à #20824,
et elle est juste. **La branche de ROOM adressait `conversation:<id>` SEULE, et
c'est le cas NOMINAL** : la loi rend `{kind:'room'}` dès que personne n'est sous
plancher d'historique, l'état ordinaire d'une conversation.

Un lecteur revenu sur la LISTE a quitté `conversation:<id>` et garde
`user:<id>`. Il ne recevait donc pas la traduction d'un message dans une
conversation **sans** invité tardif — alors qu'il la recevait dans une
conversation qui en a un.

> **L'audience était plus large quand la loi était plus restrictive.**

C'est la propriété qui a tenu ce défaut hors de portée de la recette, et elle
mérite d'être nommée : on reproduit le cas RARE (un fil avec un invité sans
historique, parce que c'est celui qu'une issue de sécurité décrit), on voit la
traduction arriver sur la liste, et on conclut que le chemin marche. Le cas
NOMINAL n'est jamais celui qu'on va voir — il est celui qu'on suppose couvert
par le cas gardé.

## Ce que #20846 demandait d'instruire, et la réponse mesurée

L'issue refusait d'élargir avant de savoir si l'enfilage hors ligne couvre le
**connecté-hors-room**. Mesuré sur `offlineParticipantQueue` : **non.**

`reachableHere` est vrai pour tout compte présent dans `connectedUsers` dont la
room de cette conversation n'a pas **ÉCHOUÉ** à être rejointe. Les deux drapeaux
qui l'excluent — `allConversationRoomsUnreachable`, `unreachableConversations` —
sont posés par un échec de join au handshake, jamais par un départ. Un
`conversation:leave` volontaire n'en pose aucun.

Ni émission, ni entrée de file : **perte sèche** sur ce canal.

### Ce que le symptôme n'est PAS — l'audit l'a mesuré, et la première rédaction de ce journal le surévaluait

Le commit et l'en-tête du témoin ont d'abord affirmé que la ligne d'APERÇU du
lecteur revenu sur la liste « restait dans la langue de l'expéditeur
indéfiniment ». **Faux.** Soixante lignes plus bas, dans la MÊME fonction,
`emitConversationPreviewUpdate` adresse déjà la room **personnelle** de chaque
participant servi, avec la carte d'aperçu résolue au prisme du lecteur, et le
web la consomme (#7547, témoin nommé dans `list-preview.test.ts`).

Le vrai manque est réel mais **plus étroit**, et c'est lui qui justifie le lot :

1. la **BULLE du fil** d'un lecteur parti dont le fil est encore en cache ;
2. **toute traduction d'un message qui n'est plus le DERNIER** — retraduction
   après édition, traduction à la demande, langue qui atterrit après un message
   plus récent : `onlyIfLatestIs` abandonne alors tout le fan-out d'aperçu, donc
   il n'y a plus AUCUN canal vers le lecteur parti.

> **Annoncer une panne qu'on n'a pas mesurée coûte la confiance dans les cycles
> où il y en a une.** La règle du dépôt sur le piège armé (« piège armé ≠ panne,
> et la distinction se MESURE ») vaut aussi du BÉNÉFICE d'un correctif : la
> question est *quel canal servait déjà ce lecteur, et pour quels messages ?*,
> et elle se répond en lisant la SUITE de la fonction qu'on corrige — pas en
> raisonnant sur le canal qu'on a sous les yeux.

## Pourquoi élargir ne fuit pas — et pourquoi l'argument de #20824 ne se transpose PAS

Sur `message:edited`, l'argument est l'`except` : `readership` exclut par NOM DE
ROOM, donc la room personnelle d'un lecteur bloqué sort de la même diffusion.
**`message:translation` n'a pas d'`except`.** Recopier l'argument aurait été la
faute du cycle 107 — une symétrie LEXICALE (« c'est le même correctif sur
l'événement d'à côté ») tenue pour une symétrie de propriété.

L'argument juste n'est pas déductif non plus — et c'est le constat F1 de l'audit
adversarial, qui a mesuré faux la première rédaction de ce paragraphe.
**`{kind:'room'}` n'affirme QUE l'absence de plancher d'historique** : la loi
sort sur `suspects.length === 0` puis `blocked.length === 0`, sans rien regarder
d'autre, et sa branche RESTREINTE applique ensuite deux filtres que celle-ci n'a
jamais — `PARTICIPATION_VIVANTE` et `withoutExpiredShareLinks`.

Ce qui rend l'élargissement sûr est une **MESURE** : la loi d'appartenance de
`conversation:<id>` EST `PARTICIPATION_VIVANTE`, celle que `loadLiveAudience`
épelle. Les sites de jonction la portent, et les six sites d'éviction y
coïncident — `endConversationMembership` écrit `isActive:false` ou `bannedAt` sur
ses cinq portes, les handlers de vue et de statut ne partent que sur une
non-appartenance PROUVÉE, et `guestLinkWatch` coupe la SOCKET, si bien que la
room personnelle est vide.

**Le second filtre a cessé d'être une asymétrie PENDANT ce lot, et par une autre
main.** L'audit avait relevé l'écart avec `withoutExpiredShareLinks` et conclu
qu'il était inoffensif *par une propriété de `guestLinkWatch`*, pas du site. La
fusion de `dev` a apporté **#20868**, qui répare ce même écart sur l'édition en
faisant passer le helper de `loadLiveAudience` à `loadAdmittedAudience` — lequel
applique `withoutExpiredShareLinks`. La correction de `dev` est ADOPTÉE (jamais
écrasée, directive du 2026-11-15), et elle ferme l'écart pour les DEUX familles.

> La leçon de ce lot — « une prose juste par accident se périme sans prévenir » —
> s'est appliquée au lot lui-même, en moins d'une heure. Dans le bon sens, cette
> fois.

**Et ce qui change de NATURE, qu'il faut dire** : avant ce lot, l'audience
nominale était décidée par QUI A REJOINT la room — une autorisation MISE EN
CACHE, qu'une non-appartenance prouvée expire (#5947). Elle est désormais
décidée par une lecture Prisma qui ignore chacune de ces évictions. Les deux
ensembles coïncident **aujourd'hui** ; rien ne les tient ensemble, et c'est la
garde de source que #20893 porte.

## Le compteur ne peut plus SOMMER, et c'est l'élargissement qui l'exige

`connectedSocketsIn` sommait les tailles des rooms adressées. C'était juste tant
que l'audience était soit la room du fil SEULE, soit des rooms personnelles —
DISJOINTES par lecteur (`userId ?? id`), ce que son doc-comment disait
explicitement. L'audience nominale porte désormais les DEUX : une socket restée
dans le fil est dans `conversation:<id>` **et** dans sa propre `user:<id>`, et
Socket.IO ne lui remet l'événement qu'UNE fois par émission.

> Une somme aurait fait dire au compteur qu'on sert **plus de monde** en
> corrigeant un défaut de portée — un chiffre faux dans le sens flatteur, sur la
> seule mesure qui dit ce qu'une remise a servi.

Il compte des sockets, par union.

**Et c'est une forme à retenir** : #20222 avait établi « rien émis ⇒ rien
compté » comme une propriété de la FORME. Ce lot montre que la forme d'un
compteur dépend aussi de la **topologie** de l'audience qu'il mesure — élargir
une adresse peut invalider un compteur qui n'a pas changé d'une ligne, et dont
le doc-comment continue de justifier correctement ce qu'il faisait AVANT.

## Le helper cesse de s'appeler « edited »

`editedAudienceRooms` → `readershipAudienceRooms`. Le nom était faux avant de
l'être : rien dedans n'est propre à l'édition, c'est la dérivation d'audience de
la loi `translationReaders`. Même correction que la loi elle-même, qui a cessé
de s'appeler `editReadership` (#18613) pour la même raison — **un nom qui
désigne un seul appelant rend la règle invisible depuis les autres**, et le
second appelant a été l'événement d'à côté, qu'on ne cherche pas sous « edited ».

Son paramètre de PARESSE devient POSITIF — `roomBranchServes` plutôt que
`perReaderPlan` — parce que les quatre appelants décident maintenant pour deux
raisons différentes : un plan par lecteur gouverne l'émission (les trois
transports d'édition), ou la loi a rendu un verdict RESTREINT qui porte déjà ses
adresses (la traduction). **Un paramètre qui nomme la CAUSE d'un seul appelant
ne se partage pas ; un booléen qui dit la CONSÉQUENCE, oui.** Et il échoue du
bon côté : l'oublier fait servir la room seule, soit le défaut que le module
existe pour fermer, donc visible à ses témoins.

## Les trois témoins qui GELAIENT le défaut

`deliverTextTranslation-readers.test.ts` portait trois assertions
`expect(m.to).toHaveBeenCalledWith(ROOMS.conversation(CONV))` — une ÉGALITÉ.
Elles disaient « la room entière est servie » et mesuraient « RIEN D'AUTRE
n'est servi », ce que le verdict `{kind:'room'}` n'a jamais affirmé. Elles sont
tombées au correctif, et c'est la bonne nouvelle : la propriété qu'elles veulent
est l'APPARTENANCE (`sertLaRoomDuFil()`), qui tombe toujours si la branche
nominale cesse de servir le fil, et ne gèle plus la portée.

> **Une assertion d'ÉGALITÉ sur une adresse de diffusion gèle la portée en
> croyant garder la loi.** La question à poser à un tel témoin : *affirme-t-il
> que ces lecteurs sont servis, ou que personne d'autre ne l'est — et la loi
> dit-elle la seconde chose ?*

## La preuve

- **RED** : 4 des 7 témoins du lot tombent avant le correctif
  (`deliverTextTranslation.roomAudience-20846.test.ts`), plus les 3 témoins
  d'égalité ci-dessus qui tombent APRÈS et sont corrigés dans le même lot.
- **DIX mutations, chacune rejetée par le témoin qui la nomme** — les quatre du
  premier jet, les trois que l'audit a rendues nécessaires, et les trois du volet
  #20855 arrivé au second rapprochement :

  | mutation | témoins qui tombent |
  |---|---|
  | la branche nominale retombe sur la room du fil seule | audience élargie · lecteur de la liste · compteur |
  | l'audience lit les ACTIFS (sans la clause de bannissement) | audience élargie · parti/banni |
  | le compteur SOMME les tailles de rooms | compteur de sockets distinctes |
  | la lecture d'audience est payée sur TOUTES les branches | paresse |
  | la garde de protection est retirée | vue unique · flouté · éphémère |
  | la borne du compteur est retirée | sous-compte au-delà de la borne |
  | le repli d'audience rend `[]` au lieu de semer la room du fil | repli sur la room du fil |
  | l'exclusion #20855 est retirée (émission NUE) | lien échu · fail-closed · compteur des taires |
  | le fail-closed retombe sur l'adresse nue | cible qui ne sait pas exclure |
  | le compteur cesse de soustraire les sockets taires | compteur des taires |

- `tsc --noEmit` sur l'arbre FUSIONNÉ (`dev` à `5a870b428`) : **0 erreur**.
- Suite `services/gateway` complète : **3 093 suites / 46 034 témoins verts**.
  Les six rouges sont la famille documentée des binaires absents du conteneur
  (`heif-convert`, `avifenc`, `jpegtran` — mesurés absents ; le lot ne touche
  aucun de ces chemins). Deux rouges de plus étaient des victimes d'OOM de la
  passe complète (`locationBlockExclusionSweep` et
  `tsc-never-loaded-tests-ratchet`, tous deux balayant `src/` entier) : **verts
  rejoués seuls**. Et `journal-one-file-per-entry-guard` a rougi sur les deux
  fichiers de ce lot — un fichier de `tasks/lessons/` ou de `decisions/` commence
  par son titre `## ` et n'en porte qu'un seul ; corrigé.

## Et la MÊME chose s'est reproduite au second rapprochement, en plus gros

À la seconde fusion de `dev`, **#20855** était arrivé : la composition d'audience
ne rend plus l'adresse seule mais **DEUX moitiés** — `{ rooms, blocked }` — parce
que rétrécir la liste des rooms **ne ferme pas la room de conversation**, qui est
toujours amorcée et jointe sans regarder les liens. Un invité au lien ÉCHU
recevait donc le texte édité dès qu'il avait le fil OUVERT, soit le cas le plus
probable.

**Ce volet valait de la TRADUCTION aussi, et le titre de #20855 le disait** : « la
branche `kind: 'room'` de `translationReaders` n'interroge pas la porte des
LIENS ». `dev` l'a fermé sur l'édition ; ce lot le ferme sur la traduction, par
le MÊME mécanisme et sur la MÊME lecture — l'émission pose
`except([...blocked].map(ROOMS.user))`, et quand la cible ne sait pas exclure
**rien ne part** (fail-closed : retomber sur l'adresse nue servirait précisément
l'invité qu'on vient d'exclure). Le compteur soustrait les sockets taires, sans
quoi il affirmerait avoir servi quelqu'un qu'on exclut explicitement.

**Et c'est le compilateur qui a nommé ce site**, parce que `readerBlocked` est
devenu REQUIS : exactement la leçon de #20824 — *la forme d'un correctif décide
de ce qu'il attrape*. Un paramètre optionnel à repli « comme avant » aurait
corrigé l'édition et laissé la traduction en angle mort, **en restant vert**.

> **Deux rapprochements, deux fois la même structure** : `dev` a fermé, sur
> l'événement d'à côté, un écart que ce lot avait relevé sans le fermer. La
> première fois c'était `withoutExpiredShareLinks` (#20868), la seconde la
> moitié `blocked` (#20855). Dans les deux cas la correction de `dev` est
> ADOPTÉE, jamais écrasée, et dans les deux cas elle a rendu FAUSSE une phrase
> de ce lot. **Un lot qui vit plusieurs heures dans un dépôt actif ne se relit
> pas une fois : il se relit à chaque rapprochement**, et ce qu'il faut relire
> en premier est ce qu'il a écrit de plus affirmatif.

Trois témoins de plus, et trois mutations qui les font tomber (exclusion
retirée · fail-closed qui retombe sur l'adresse nue · compteur qui cesse de
soustraire).

## Le cliquet du dépôt a attrapé ce lot en flagrant délit, et c'est la meilleure nouvelle du cycle

Le prédicat `canExcept` posé pour #20855 (ci-dessus) a d'abord été écrit à la
main :

```ts
): target is { except(rooms: string[]): { emit(event: string, payload: unknown): unknown } } =>
```

`server-emit-door-sweep` est devenu ROUGE sur le champ, et il avait raison :
c'est la signature abrégée `emit(event: string, …)` que le dépôt a consolidée
**huit fois** (cycle 104), obtenue ici par une **ASSERTION DE TYPE** — soit
exactement la « neuvième porte » que le cycle 105 décrit, et la plus discrète
des formes, puisqu'elle ne crée aucun type nommé qu'on puisse chercher.

Deux choses méritent d'être dites sans se ménager :

1. **La règle était écrite, motivée, et à deux fichiers de là** — `editedAudience.ts`
   porte la forme juste (`ServerEmitTarget & { except(…): ServerEmitTarget }`),
   et j'ai copié le GESTE sans copier le TYPE. C'est la forme la plus commune de
   cette erreur dans ce dépôt : « une règle ne se propage pas depuis son énoncé,
   elle vaut là où quelqu'un l'a récitée » (leçon 307).
2. **Aucun témoin de comportement ne l'aurait vu.** Les dix-huit témoins du lot
   étaient VERTS avec la porte ouverte : le prédicat FONCTIONNAIT. Seul un
   balayage de SOURCE pouvait le dire, et c'est l'argument que #20893 réclame
   pour la loi d'appartenance — mesuré ici, sur ce lot, par accident.

La réparation est de DÉRIVER, jamais d'ajouter une ligne à un inventaire : « il
n'y a pas de porte non typée légitime à porter. »

> **Un cliquet qui tombe sur le lot qui l'a fait tomber est la seule preuve
> qu'il sert à quelque chose.** Les sept qui étaient verts n'attestaient rien de
> plus que leur propre silence.

## Ce que ce lot ouvre

- **#20892** (neuf) — `message:translation` sert le texte d'un message à vue
  unique, flouté ou éphémère, sans aucune garde, sur toute la population restée
  dans la room du fil. iOS le persiste **sur disque** sans condition. Le patron
  juste est à une unité de là (`ArrivalHistoryBackfill.PROTECTION_SELECT`).
- **#20893** (neuf) — la loi d'appartenance de `conversation:<id>` est une
  AFFIRMATION que rien ne garde. Six familles de diffusion en dépendent
  désormais ; la prochaine éviction adossée à autre chose qu'`isActive` /
  `bannedAt` serait une fuite sans témoin. **#20868 a soldé le volet des liens
  échus** (une loi nommément) ; l'issue garde le volet général.
- **#20857** — les trois autres canaux porteurs de TEXTE restés en room seule,
  et la note de `flooredAudience` qui les y tient, périmée. Non touchés ici : ce
  lot ferme `message:translation`, nommément. L'audit note que cette note est
  désormais en **contradiction ouverte** avec la doctrine du dépôt (elle dit
  qu'`emitToConversationParticipants` « ÉLARGIRAIT l'audience », ce que six lots
  ont fait exprès) et ne porte aucun marqueur le disant.
- **Android** : aucun gestionnaire vivant de `message:translation` relevé hors
  des inventaires du SDK. Non vérifié, donc dit.
- **Le bénéfice du lot n'est pas chiffré** : la population « lecteurs ayant
  quitté la room » n'est mesurée ni par le lot ni par l'audit.
- **L'enfilage hors ligne n'est pas changé**, et son périmètre est désormais
  ÉCRIT sur le site : il ne rattrape pas le connecté-hors-room. Le rendre
  capable de le faire serait une autre décision, sur un autre arbitrage (une
  entrée de file persiste 48 h), et elle n'est pas nécessaire une fois
  l'émission élargie.
