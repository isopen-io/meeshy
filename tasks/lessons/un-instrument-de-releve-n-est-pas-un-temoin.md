## 2026-11-28 — Un instrument de RELEVÉ n'est pas un TÉMOIN (#20824)

### Ce qui s'est passé

#20824 donne à `emitEditedToReaders` un paramètre `rooms` **REQUIS**, délibérément et
non « optionnel, par défaut la room du fil » : un défaut aurait rendu l'oubli silencieux,
et l'oubli silencieux était le défaut réparé.

Ça a marché mieux que prévu : `tsc` a immédiatement nommé un **TROISIÈME** transport de
`message:edited` que mon relevé n'avait pas compté (`callSummaryEditedDelivery`) — je
m'étais arrêté au « l'édition a DEUX transports » du doc-comment, que le même fichier
contredit quatre paragraphes plus bas (« la garde vivait chez DEUX des trois appelants »).

Et c'est précisément ce succès qui a produit l'angle mort. L'audit adversarial a repassé
`rooms: ROOMS.conversation(id)` au site socket : **207 suites / 3 240 témoins VERTS**.
Puis au site résumé d'appel : **206 / 3 238 VERTS**. Deux des trois transports du
correctif n'étaient tenus que par le compilateur.

### Pourquoi

Parce que j'ai pris une propriété pour une autre. Le paramètre requis **ÉNUMÈRE les
sites** — ce qu'aucune relecture, aucun `grep` et aucun doc-comment ne fait de façon
fiable. Il ne dit **rien de la VALEUR** qu'on y passe. Avoir obtenu l'énumération
gratuitement m'a fait traiter la couverture comme acquise, et j'ai écrit dans le journal
que « le paramètre requis est un instrument de relevé » — ce qui est vrai, et n'est pas
une garde.

Deux raisons de harnais ont rendu l'angle mort invisible, et aucune n'est un oubli de
rédaction :

1. le harnais socket posait `participant.findMany → []`, donc l'audience était **vide**
   et `conversationAudienceRooms` rendait la room du fil SEULE : la mutation et la forme
   juste rendaient le MÊME verdict. C'est la règle du dépôt « un témoin de RANG s'écrit
   sur un rang AUTRE que le premier », appliquée à une audience ;
2. le helper `reaching()` de ce fichier compte « présent dans la room du fil » comme
   ATTEINT. C'est juste d'un témoin de **LIVRAISON** et aveugle d'un témoin
   d'**ADRESSAGE** — et ce lot ne change que l'adressage.

### La rechute, dans le témoin correctif lui-même

Ma première rédaction du témoin de résumé d'appel était **VERTE sous la mutation qu'elle
prétendait attraper**. Elle collectait les rooms par `ioState.to.mock.calls` sans les
corréler à l'ÉVÉNEMENT — et `emitConversationPreviewUpdate` nomme les MÊMES rooms
personnelles quinze lignes plus loin dans la même méthode. Le double partageant un seul
`toChain`, rien ne liait une room à l'événement qui y partait. Corrigé en appariant
chaque `emit` au `to()` qui le précède par l'ordre d'invocation de jest.

Deuxième fois dans ce lot qu'un témoin a été vert avant d'être juste.

### La règle

- **Un paramètre requis, un cliquet d'inventaire, un balayage de source : ce sont des
  instruments de RELEVÉ.** Ils répondent « quels sites ? ». Un témoin répond « ce site
  fait-il la bonne chose ? ». Les deux sont nécessaires, et obtenir le premier
  gratuitement n'avance en rien le second.
- **Après avoir fait énumérer les sites par le compilateur, écrire un témoin PAR SITE** —
  et prouver le ROUGE sur chacun par la mutation la plus plausible : y remettre la valeur
  d'avant.
- **Un témoin d'ADRESSAGE assert sur les rooms NOMMÉES, jamais sur « atteint ».** Un
  helper qui traite la room collective comme atteignant tout le monde est juste pour la
  livraison et inutilisable pour l'audience ; les deux ne se partagent pas.
- **Un double qui partage un seul objet de chaînage ne corrèle pas la room et
  l'événement.** Collecter les rooms sans filtrer par événement rend un témoin
  incapable de tomber dès qu'une AUTRE émission de la même méthode nomme les mêmes
  rooms. Apparier par l'ordre d'invocation, ou capturer le couple à l'`emit`.
