# 2026-11-29 — Les deux canaux « room directe » adressent l'audience ADMISE (#20857)

**Date** : 2026-11-29 · **Branche** : `claude/exciting-planck-82zn4n` · **Issue** : #20857

**Second lot de la même routine**, à la suite de #20846 fusionné à `947ff5670`.
Ses préalables sont tenus : #20855 (la porte des liens) est dans `dev`, et le
troisième canal que l'issue nommait — `message:translation` — a été fermé par
#20846, donc son critère « `deliverTextTranslation` sert la même audience dans
ses deux branches » est déjà rempli.

## Les deux défauts, et ils tirent en sens OPPOSÉS

`transcription:ready` et `audio-translation:*` partaient à
`io.to(ROOMS.conversation(id))`, puis en retiraient les lecteurs sous plancher.

| sens | ce qui se perdait, ou fuyait |
|---|---|
| trop **ÉTROITE** | un lecteur revenu sur la LISTE a quitté `conversation:<id>` et garde `user:<id>` : il ne recevait **ni la transcription ni la traduction audio de son propre fil** |
| trop **LARGE** | `blockedReaderKeys` est VIDE sur le verdict `{kind:'room'}` — c'est ce que le verdict affirme — donc la porte des LIENS n'était **jamais** interrogée : un invité au lien ÉCHU reste dans la room du fil et recevait **la transcription Whisper entière, ses segments, son analyse de locuteur, et l'URL de la piste TTS** |

> **Chaque moitié rassurait sur l'autre.** La présence d'un `except` fait lire le
> site comme gardé ; la portée étroite le fait lire comme prudent. Un défaut
> SEUL laisse une dissonance — une portée large sans exclusion a l'air
> imprudent, une portée étroite sans raison a l'air arbitraire — et c'est la
> dissonance qui fait ouvrir le fichier. La paire la supprime.

Et la jumelle DÉCLARÉE de ces deux canaux — `emitAttachmentUpdated`, **sept
lignes plus bas dans la même fonction** — adresse l'audience admise depuis
#20855. L'écart ne tenait pas à une ignorance : il tenait à une note.

## La note, et ses DEUX torts

> « `emitToConversationParticipants` ne convient PAS ici : il chaîne la room de
> conversation AVEC la room personnelle de chaque participant, ce qui
> ÉLARGIRAIT l'audience de ces deux événements. On veut l'audience
> d'aujourd'hui, moins les exclus — jamais plus. »

1. Elle répond à « élargir fuirait-il ? » et **jamais** à « la portée étroite
   perd-elle un lecteur AUTORISÉ ? ». C'est la note-qui-scelle-la-question de
   #20824, laissée intacte deux fichiers plus loin.
2. **Sa prémisse est fausse dans l'autre sens** : « l'audience d'aujourd'hui »
   n'est pas l'audience AUTORISÉE, c'est l'audience qui se trouve être dans la
   room — laquelle contenait précisément l'invité que la porte des liens refuse.

> **« Jamais plus » décrivait une intention de sécurité comme si c'était une
> spécification de couverture, et ne tenait ni l'une ni l'autre.**

## Un témoin VERT qui certifiait l'inverse de ce qu'il gardait

Le harnais de `sibling-channels-history-floor.test.ts` modélisait `to()` comme
prenant une CHAÎNE. Une adresse en TABLEAU y entrait comme **un seul élément**,
donc `rooms.includes(…)` rendait faux et le prédicat ne voyait plus aucune
émission.

**Mesuré, en remettant l'ancien harnais ET en retirant la garde** :

| témoin | verdict |
|---|---|
| « le lecteur tardif ne la reçoit PAS » ×2 | **VERT**, exclusion retirée |
| « le lecteur autorisé la reçoit toujours » ×2 | rouge |

Les témoins NÉGATIFS passent au vert **parce qu'ils ne voient rien** :
« personne ne reçoit » satisfait « le lecteur tardif ne reçoit pas ». Ils
certifient donc exactement la propriété cassée.

> Et la lecture qui se présente d'abord est la mauvaise : deux rouges qui
> pointent l'élargissement, deux verts qui rassurent sur la garde. **On revert
> le correctif et on garde le trou.** C'est la leçon de #20824 rejouée sur le
> harnais frère, et sa forme générale : le mensonge d'un double n'est pas dans
> ce qu'il RÉPOND mais dans ce qu'il ACCEPTE.

Le harnais APLATIT désormais toute adresse, sur `to` comme sur `except`.

## Un témoin préexistant gelait la FORME du retour

`flooredAudience.test.ts` portait `expect(audience).toEqual({ kind: 'ok',
exceptRooms: [] })` — une égalité d'OBJET ENTIER, tombée à l'ajout de la moitié
`rooms`. Ce qu'il veut dire est « aucune exclusion », et c'est ce qu'il dit
maintenant. Même famille que les trois témoins d'égalité d'ADRESSE de #20846 :
**une égalité gèle ce qu'on n'a pas voulu spécifier.**

## La preuve

- **RED** : les 7 témoins du lot tombent avant le correctif.
- **Quatre mutations, chacune rejetée par le témoin qui la nomme** :

  | mutation | témoins qui tombent |
  |---|---|
  | l'adresse retombe sur la room du fil NUE | adresse admise · lecteur de la liste |
  | l'union oublie les NON-ADMIS (porte des liens) | lien échu · cible amputée |
  | l'audience lit les VIVANTS au lieu des ADMIS | lien échu · cible amputée |
  | aucune exclusion n'est posée | les deux témoins négatifs des canaux frères |

- `tsc --noEmit` : **0**.
- `src/socketio` + `src/__tests__/unit/socketio` : **320 suites / 4 345 témoins**.

## L'audit adversarial a rendu BLOQUANT, et sur le point le plus cher

Trois constats, tous soldés, et le premier contredisait une phrase que je venais
d'écrire.

**B1 — « le lot n'aggrave pas #20892 » : mesuré FAUX.** Pour un vocal à VUE
UNIQUE, l'adresse de `transcription:ready` passait de `["conversation:<id>"]` à
`["conversation:<id>", "user:…", "user:…"]` — la transcription Whisper entière,
ses segments, son analyse de locuteur et l'URL **nue** de la piste TTS
atteignaient des rooms personnelles qui ne les recevaient pas avant. Et la
jumelle déclarée, **sept lignes plus bas dans la même fonction**, met
`transcription` à `null` pour ces mêmes rooms (`servedSideContent`, la porte
UNIQUE du contenu latéral, #19978). Mon propre lot frère avait REFUSÉ cet
élargissement, nommément, pour ce motif.

> **Et la question que je m'étais posée était la mauvaise.** J'avais demandé
> « la population neuve a-t-elle reçu le `message:new` ? » et conclu « oui, donc
> pas d'aggravation ». Pour un vocal à vue unique, `message:new` part bien vers
> ces rooms — **mais par adresses signées et, pour la pièce protégée, sans son
> contenu latéral** ; pour un vocal FLOUTÉ il n'y va pas du tout. La question
> juste est celle du cycle 123 : **ce que ce site remet a-t-il le droit d'être
> là ?**, et sa réponse était écrite dans une porte que ce site ne consultait
> pas.

**A1 — la porte des LIENS que la décision annonçait fermée était fail-OPEN.**
`audience.complete` n'était consulté nulle part : une lecture tombée ou tronquée
rendait `exceptRooms: []`, donc l'invité au lien échu, le fil ouvert, recevait.
Les deux moitiés ne se dégradent pas dans le même sens — un complément tronqué
**ouvre une porte** — et c'est le mode de panne que `translationReaders` nomme
et ferme pour le sien.

**A2 — la loi était RECOPIÉE là où le site unique porte mon propre nom**, et
c'est **mécaniquement ce qui a produit B1** : la décision `protectedMessage` de
#20846 vit chez l'appelant du site unique, donc elle était invisible depuis la
copie. Leçon consignée — *une loi recopiée perd les décisions de ses voisins*,
un coût **immédiat** et non la divergence future qu'on invoque d'habitude.

Deux défauts de MES témoins, relevés par le même audit :

- le témoin de repli n'assertait que `rooms`, **la moitié qui ne peut pas
  nuire**, et se taisait sur celle qui ouvre la porte ;
- ma fixture d'invité échu était ANONYME (`userId: null`) — or `guestLinkWatch`
  coupe la socket d'un invité anonyme à l'échéance, donc le système fermait déjà
  ce cas. La population réellement exposée est l'**INSCRIT** entré par lien, pour
  qui `guestLinkWatch.dispose` est appelé. Le témoin exerçait le cas fermé.

## Et la question généralisée de ma leçon, instruite par l'audit : elle rend UN site

Ma leçon sur le harnais non aplati posait la question sans l'instruire —
« quels AUTRES harnais sont muets de la même façon ? ». L'audit l'a balayée
(instrumentation de `conversationAudienceRooms`, 23 suites reçoivent une adresse
en tableau) et a trouvé **`MessageHandlerEditDelete.test.ts`** : `to` non aplati
**et** `except` qui ignore purement son argument, sur le transport SOCKET de
`message:edited` — le canal élargi par #20824. **42/42 verts avant comme après
l'aplatissement**, donc aucun faux vert aujourd'hui, mais aucune assertion de
ciblage de ce fichier ne pouvait voir ce chemin, et ses deux voisins du même
répertoire aplatissaient déjà. Corrigé ici.

> **Un `grep` de trente secondes l'aurait rendu, et mon lot ne l'a pas fait.**
> Écrire la question dans une leçon n'est pas l'instruire : une leçon qui pose
> une question généralisée doit soit la mesurer, soit dire qu'elle ne l'a pas
> mesurée.

## Et un TROISIÈME cliquet a attrapé une conséquence que je n'avais pas vue

L'extraction du bloc de lecture vers `flooredAudience.ts` a déplacé un
`message.findUnique`. `orphaned-sender-repair-surface-guard` l'a vu **dans les
deux sens**, et c'est précisément ce pour quoi il existe :

- une **surface NEUVE non déclarée** — `flooredAudience.ts` lit désormais
  `Message` et devait entrer à l'inventaire avec son compte et son régime ;
- un **compte devenu FAUX** chez la surface qui a PERDU ses lectures —
  `MeeshySocketIOManager.ts` passe de 5 à 3.

> **Un refactor qui déplace une lecture déplace aussi une DÉCLARATION.** La
> seconde moitié est celle qu'on oublie : on pense à déclarer ce qu'on ajoute,
> pas à décompter ce qu'on retire — et un inventaire qui sur-compte est aussi
> faux qu'un inventaire qui sous-compte, simplement moins alarmant.

Trois cliquets ont donc rougi sur ce lot et sur son prédécesseur
(`server-emit-door-sweep` en #20846, `journal-one-file-per-entry-guard`, et
celui-ci), chaque fois sur une conséquence réelle. Aucun n'était un faux
positif.

## Le troisième rapprochement a RENDU le lot plus strict, sans une ligne de ma main

`dev` a apporté **#20896** — « un lien de partage meurt de QUATRE façons, et la
porte des audiences les lit toutes ». Comme l'adresse de ce lot vient de
`loadAdmittedAudience`, qui appelle `withoutExpiredShareLinks`, les deux canaux
héritent gratuitement des trois morts que la porte ne lisait pas :

| mort du lien | porteur SANS COMPTE | porteur INSCRIT |
|---|---|---|
| `expiresAt` dépassé | retiré | retiré |
| lien FERMÉ (`isActive: false`) | **retiré** | gardé (décision #20896) |
| ligne du lien SUPPRIMÉE | **retiré** | gardé |
| révocation DIFFÉRÉE en attente | **retiré** | gardé |

Vérifié après fusion : `tsc` 0, et les 29 témoins des deux fichiers verts. Mon
témoin d'invité échu reste JUSTE — il porte un INSCRIT (correction de l'audit) et
la mort `expired` le retire quel que soit le compte, ce qui est exactement la
ligne que ce tableau garde inchangée.

> **Troisième rapprochement, troisième fois que `dev` déplace le sol sous le
> lot** — et la troisième fois dans le bon sens. C'est l'argument empirique de
> la règle « un lot se relit à chaque rapprochement » : sur trois mesures, deux
> ont rendu une phrase fausse et une a rendu le lot meilleur, mais **aucune n'a
> été neutre.**

Et #20896 nomme ce lot dans sa propre dette : il a DIFFÉRÉ le renommage de
`withoutExpiredShareLinks` (dont « le nom dit moins que la loi ») parce que
« deux lots en vol écrivent les trois fichiers qui l'appellent ». Le renommage
est #20907 — une dette consignée par le lot qui l'a choisie, pas un nom gardé
par confort.

## Ce que ce lot ne fait pas

- **#20892 n'est pas touché** : ces deux canaux ne sont pas gardés sur la vue
  unique, le flou ni l'éphémère, comme le reste de la famille. Le lot ne
  l'aggrave pas et ne le répare pas.
- **#20893 reste ouverte** : la coïncidence entre la loi d'appartenance de
  `conversation:<id>` et `PARTICIPATION_VIVANTE` n'est gardée par rien, et ce
  lot ajoute un septième consommateur de cette coïncidence.
- **#20925** (neuf) — les trois transports d'ÉDITION ne consultent pas
  `complete`. Le fait est désormais EXPOSÉ par le site unique ; l'arbitrage leur
  appartient, et il n'est pas évident (se taire coûte une édition perdue, que la
  relecture ne rattrape pas aussi bon marché qu'une transcription).
- **#20926** (neuf) — deux balayages d'audience par événement ET par langue :
  une vingtaine de balayages complets par vocal sur un fil à dix langues, alors
  que l'audience est déjà en main.
- **#20892 enrichie** de ces deux canaux et de l'argument que l'audit a trouvé :
  la porte juste EXISTE (`mediaSideContentMayTravel`) et la jumelle l'applique,
  donc la question de l'issue n'est plus « quel régime inventer ? » mais
  « pourquoi ces canaux ne passent-ils pas par la porte de leur jumelle ? ».
  Son cliquet de porte unique ne peut pas les voir : son discriminant est « qui
  appelle `servedDescription` », donc il est aveugle à un canal qui n'appelle
  AUCUNE porte.
