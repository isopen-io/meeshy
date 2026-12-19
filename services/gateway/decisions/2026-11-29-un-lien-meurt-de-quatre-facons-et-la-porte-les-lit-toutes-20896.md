## Un lien de partage meurt de QUATRE façons, et la porte d'admission les lit toutes — pour les porteurs SANS COMPTE

**Date** : 2026-11-29 · **Issue** : #20896 · **Statut** : appliqué

### La mesure

Deux lecteurs du même fait vivaient à deux fichiers l'un de l'autre, et ne
lisaient pas les mêmes colonnes :

| mort du lien | écrite par | `loadGuestShareLinkGate` | `withoutExpiredShareLinks` |
|---|---|---|---|
| `expiresAt` dépassé | l'hôte, à la fabrication | la voit | la voit |
| `isActive: false` (fermeture) | **huit sites au moins**, dont trois SANS révocation | la voit | **ADMET** |
| ligne SUPPRIMÉE | `deleteShareLinksRevokingGuests` | la voit (`missing`) | **ADMET** |
| révocation DIFFÉRÉE en attente | `closeShareLinkRevokingGuests` (#10470) | la voit | **ADMET** |

La seconde colonne gouverne les AUDIENCES de diffusion (`loadAdmittedAudience`,
`translationReaders`), la remise des ADRESSES SIGNÉES (`readerSignedDelivery`)
et la lecture des OCTETS d'un fichier (`attachmentReadVerdict`). Elle était la
plus permissive des deux, et c'est elle qui sert du contenu.

**La fenêtre n'est pas théorique, et ses TROIS bornes ne sont pas la même**
(mesurées par l'audit adversarial, qui a corrigé une première rédaction disant
« jusqu'à une heure » de tout). Au-delà de 200 invités actifs, fermer un lien
ÉCRIT la révocation comme « en attente » et l'exécute hors de la requête
(#10470) : jusqu'à 50 s en série, deux reprises à 60 s et 5 min, et le balayage
HORAIRE en dernier recours — c'est la borne de la RÉVOCATION, pas celle de
l'exposition.

| ce qui expose | sa borne réelle |
|---|---|
| la socket d'un invité dans la room | **~6 min** — `GuestLinkWatch.recheck` (5 min ± 20 %) relit la garde commune et DÉCONNECTE |
| l'entrée déposée dans la file hors ligne | **48 h**, rejouée à la reconnexion — et c'est `excludedQueueKeys` qui la ferme |
| une adresse SIGNÉE déjà remise | **6 à 7 h** (`READER_FILE_URL_LIFETIME_SECONDS` + son pas), sur des routes SANS `onRequest` |

La troisième ligne est le vrai trou, et c'est celle que la première rédaction
n'avait pas nommée : les deux routes AUTHENTIFIÉES d'un attachment portent
`onRequest: fastify.authenticate`, donc `middleware/auth.ts` leur oppose le
`guestAccessEnd` entier à chaque requête — pour cet invité, elles étaient déjà
fermées. Les routes signées, elles, n'ont aucun `onRequest` : l'identité est la
signature seule. Pendant toute cette fenêtre, le REST répondait « accès retiré »
pendant que la room, la file et les adresses signées servaient messages,
traductions et octets.

**Et pour une population, la divergence n'avait AUCUNE borne** — mesuré par
l'audit adversarial, qui a corrigé ici une omission qui sous-vendait le lot :
trois sites ferment un lien sans aucune révocation ni marque
(`participant-ban-core`, `shareLinkClosure`, `worldSeedOperations`), et le
balayage horaire n'élit jamais un lien simplement INACTIF. Les autres invités
d'un lien fermé par ces chemins étaient donc servis par la room
**indéfiniment**, pendant que le REST leur refusait chaque requête.

### La décision

**UNE loi dit « ce lien admet-il encore ? »** — `services/shareLinkAdmission.ts`
(`shareLinkAdmissionEnd`, `shareLinkRevocationAfterAdmission`) — et les deux
lecteurs en DÉRIVENT :

- `guestAccessEnd` garde son ORDRE unique des causes (#10457 : lien échu, puis
  participation morte, puis les trois autres) et appelle la loi pour les trois
  morts d'après admission. Ses deux verdicts (`link-expired` / `revoked`) ne
  changent pas : la CAUSE et le VERDICT ne sont pas le même fait.
- `withoutExpiredShareLinks` appelle la loi ENTIÈRE, avec la projection de la loi
  (`SHARE_LINK_ADMISSION_SELECT`) — c'est l'écart entre deux projections qui a
  fait diverger les deux lecteurs, donc la projection fait partie de la loi.

`GUEST_ADMISSION_CLOCK_MARGIN_MS` et `pendingRevocationAdmissionCutoff` ont
déménagé dans la loi (ré-exportés depuis `guestAccessEnd`, l'adresse que leurs
quatre appelants connaissent) : ce sont des propriétés de la révocation d'un
LIEN, pas de la fin d'accès d'un invité.

**Et « la projection fait partie de la loi » ne vaut, à ce jour, que de DEUX
lecteurs sur cinq** (audit adversarial, constat 9). Trois autres sites
alimentent `guestAccessEnd` avec leur projection LOCALE :
`services/attachments/AnonymousUploadIdentity.ts`, `routes/links/messages.ts` et
`routes/conversations/guest-sessions.ts`. Mesuré : les trois projettent
aujourd'hui tout ce qu'il faut (le dernier traitant `isActive` par sa propre
voie). C'est une surface de divergence RÉSIDUELLE, pas un défaut — et la nommer
est le prix d'écrire la thèse.

### Ce qui NE change pas, et c'est une décision — l'invité INSCRIT

`routes/conversations/link-admission.ts` pose `shareLinkId` sur une ligne
`type: 'user'` : **un INSCRIT entre par lien**, et le porte pour toujours —
aucun chemin du dépôt ne l'efface. Les trois morts nouvellement lues ne le
visent donc PAS :

- le retirer d'un fil dont il est « membre à part entière » (le mot est de ce
  fichier) parce que l'hôte a fermé un lien d'invitation lui ferait perdre la
  CONVERSATION : c'est un changement de produit visible, pas un resserrement de
  garde ;
- **le précédent #17140 que cette décision invoquait d'abord est mesuré FAUX**,
  et il faut le dire plutôt que le retirer en silence. La première rédaction
  écrivait : « #17140 fait d'un lien SUPPRIMÉ une *fenêtre* fermée pour
  l'inscrit, jamais une *porte* ». `settleBeforeLink` (`services/historyFloor.ts`)
  tranche AVANT de lire le lien dès que `permissions.canViewHistory` est un
  booléen — et `link-admission.ts` pose exactement ce booléen sur la ligne
  `type: 'user'`. L'inscrit entré par lien n'atteint donc JAMAIS la branche
  `link-decides` : pour lui, un lien supprimé ne ferme **ni la porte ni la
  fenêtre**. Le précédent ne soutient pas l'exemption — il n'existe pas pour
  cette population, ce qui rend **#20908 plus grosse** que cette décision ne le
  disait, et c'est au porteur qu'il faut l'écrire ainsi ;
- l'ÉCHÉANCE continue de le retirer, sur ce chemin comme sur les quatre portes
  de lecture par route (#7388). C'est le régime d'AVANT ce lot ; le retourner
  dans l'autre sens serait le même changement non instruit.

La question « un inscrit entré par lien garde-t-il son accès quand le lien
meurt ? » est #20908, assignée au porteur. Rien n'y est anticipé.

### Trois arbitrages de forme

1. **Le discriminant est la PRÉSENCE d'un compte, en égalité LÂCHE — et
   `userId` est REQUIS dans le type de la porte.** `link-admission-guest.ts`
   crée l'invité sans `userId`, et Prisma n'écrit pas une colonne optionnelle
   qu'on ne lui donne pas : la colonne est ABSENTE du document, comme `bannedAt`
   l'est de tout participant jamais banni. Un `userId !== null` strict — la
   première rédaction de ce lot — rendait donc `true` sur un `undefined`, soit
   **tout invité sans compte traité en inscrit : le correctif réduit à un no-op
   en production, sous des témoins verts**, les doubles Prisma rendant le `null`
   explicite qu'on leur donne. L'orthographe juste est celle que la loi
   d'appartenance emploie déjà pour la même raison (`participationEstVivante` :
   `row.bannedAt == null`), et la polarité est celle d'une porte : le régime le
   Le risque symétrique — un
   `select` qui oublie la colonne et fait éjecter des membres légitimes — ne peut
   pas se garder au runtime, où il est indistinguable du cas « sans compte ».
   Cette décision a d'abord écrit qu'il était gardé par le TYPE ; **mesuré, cela
   ne vaut que de DEUX appelants sur quatre** — `scanLiveParticipants` prend son
   `select` en `Record<string, unknown>` et rend `as Row[]`, donc retirer la
   colonne des deux audiences socket compile à zéro erreur. Ce qui les garde est
   un TÉMOIN dont le double APPLIQUE la projection
   (`socketio/__tests__/admittedAudienceProjectionApplied.test.ts`), et la table
   des quatre appelants est écrite sur le site. Détail :
   `tasks/lessons/2026-11-29-un-discriminant-ecrit-sur-l-absence-d-un-null-est-un-no-op-que-les-doubles-ne-voient-pas.md`.
2. **Le lien d'entrée se lit par `guestShareLinkId`**, jamais par la colonne
   seule : c'est l'opérande que les quatre portes d'invité partagent déjà
   (#10440), et la leçon de #17140 est que partager le PRÉDICAT sans partager
   l'OPÉRANDE fait diverger les deux.

   La première rédaction ajoutait « les appelants qui ne projettent pas
   `anonymousSession` ne changent pas de comportement » : vrai des trois chemins
   socket, **faux d'`attachmentReadVerdict`**, le seul qui la projette (via
   `HISTORY_FLOOR_PARTICIPANT_SELECT`). Pour un invité dont la colonne est
   absente et dont seule la copie embarquée porte le lien — forme dont
   `ExpiredShareLinksCleanupService` prouve l'existence en production, puisqu'il
   la cherche explicitement — **l'ÉCHÉANCE devient opposable là où elle ne
   l'était pas**. Direction sûre, et le régime n'est pas « inchangé » : il
   s'étend d'une forme de ligne que la colonne seule ne voyait pas.
3. **La date d'admission a TROIS états, et la marque de révocation s'ABSTIENT
   sur le troisième.** La première rédaction écrivait « `joinedAt` est optionnel,
   et son absence est fail-CLOSED ». L'audit adversarial l'a mesuré BLOQUANT :
   **aucun des trois `select` d'audience socket ne projette `joinedAt`**, donc ce
   fail-closed s'exécutait sur le chemin NOMINAL et éjectait tout porteur sans
   compte d'un lien MARQUÉ — y compris celui entré APRÈS la réouverture du lien,
   que la garde commune admet. L'état (lien ACTIF + marque posée) est atteignable
   ET persistant : aucune des trois réouvertures ne lève la marque (`/toggle`,
   `PATCH isActive: true`, réouverture admin), que seules la révocation différée
   et le balayage horaire effacent. Et le prix n'était pas « une remise perdue » :
   `excludedKeys` ferme les trois sorties que #20855 vient d'unifier, et sur le
   chemin signé un lecteur hors plan ne reçoit **aucun `message:new`**.

   D'où `AdmissionDate`, et la SECONDE passe de l'audit a mesuré que sa première
   forme — la sentinelle `'unknown'` — rendait l'abstention **INFALSIFIABLE** :
   `new Date('unknown').getTime()` vaut `NaN`, `NaN <= cutoff` vaut `false`, donc
   la sentinelle s'abstenait toute seule en traversant la comparaison. Retirer
   les DEUX `if` qui l'écrivaient laissait **34 témoins verts**, et changer la
   sentinelle ramenait le défaut bloquant en silence. C'est le défaut que ce
   registre décrit sous #20779 — « un court-circuit écrit DEUX fois dont chaque
   couche couvrait l'autre » — avec une troisième couche ACCIDENTELLE, et le
   remède du dépôt est d'en garder UNE et de la rendre falsifiable.

   `AdmissionDate` est donc une SOMME : `{ kind: 'read'; at }` ou
   `{ kind: 'unread' }`. Retirer la branche d'abstention **ne compile plus**
   (`at` n'existe pas sur l'union, `TS2339`) : la garde est portée par le
   compilateur, pas par un témoin qui pourrait ne pas la voir. Et l'état se
   DÉCLARE à l'appel : la version intermédiaire le déduisait de la présence de la
   clé (`'joinedAt' in participant`), ce qui déplaçait le piège d'un cran —
   `{ joinedAt: undefined }`, que produit le `spread` le plus anodin, rendait le
   fail-closed quand l'omission rendait l'abstention, deux formes
   TYPE-IDENTIQUES. La porte lit désormais la VALEUR en égalité lâche, ce qui
   ferme aussi la dépendance à un comportement de Prisma qu'on ne peut pas
   mesurer sans base (une colonne sélectionnée mais absente du document rend-elle
   `null` ou rien ?) : les deux mènent au même verdict. Le fail-closed sur une
   ligne ABÎMÉE reste chez `guestAccessEnd`, le seul site qui lit la ligne pour
   elle-même et pour qui `null` est une information.

   > **Une branche de sûreté qui s'exécute sur le chemin NOMINAL n'est pas une
   > sûreté.** Le fail-closed de `guestAccessEnd` est juste parce que ses quatre
   > portes lisent la LIGNE ; la même phrase, portée à un appelant qui ne la lit
   > pas, change de sens sans changer de mots.

   **Ce que coûte l'abstention est borné par la POPULATION que la marque vise**,
   et c'est cette chaîne qui porte la justification — pas une énumération des
   écrivains d'aujourd'hui, qui se périme au neuvième, et sur laquelle ce lot
   s'est déjà fait prendre deux fois : (1) la marque ne vise que
   `type: 'anonymous'`, donc un INSCRIT n'est pas dans sa population ; (2) tout
   porteur sans compte est tenu par TROIS portes qui projettent toutes `joinedAt`
   et appliquent la loi entière — chaque requête REST, la connexion socket, et le
   minuteur qui le DÉCONNECTE en ~6 min ; (3) les OCTETS ne partent jamais,
   `attachmentReadVerdict` projetant `joinedAt` sur ses deux moitiés, si bien que
   l'abstention ne remet qu'une adresse signée que la route de fichier refuse
   ensuite — une vignette cassée, pas un secret. En face, le fail-closed coûtait
   à un nouveau venu LÉGITIME le noir total du temps réel, sans borne et sans
   recours.

### Les TREIZE lecteurs du lien, relevés — et pourquoi onze restent sur l'échéance

Une énumération de sites porte deux affirmations (leçon 261), et la seconde —
« ce sont les sites où la règle s'applique » — se mesure. Relevé fait sur
`shareLinkHasExpired`, `readerShareLinkHasExpired`,
`loadExpiredShareLinkConversationIds`, `loadGuestShareLinkExpiry` et
`guestShareLinkHasExpired` dans `services/gateway/src`, hors témoins :

| famille | sites | la loi qui s'y applique |
|---|---|---|
| **AUDIENCE / contenu servi** | `fileReaderAdmission` et ses quatre consommateurs (audience admise, lecteurs de traduction, adresses signées, octets d'un fichier) | **les quatre morts** (ce lot), pour les porteurs sans compte |
| **GARDE COMMUNE d'un invité** | `guestAccessEnd`, `guestLinkWatch`, `AnonymousUploadIdentity` | **les quatre morts** déjà, depuis #10470 / #10492 |
| **PORTES DE LECTURE par route** (#7388) | `messages-list`, `messages-list-views`, `messages-pin`, `messages-search`, `stats`, `threads`, `StarredMessagesReader`, `messageReadAccess.readingLawOf`, `captureNoticeVisibility` | **l'échéance seule** — et c'est délibéré |
| **DÉCISION de fermeture** (pas une porte) | `closesShareLinkNow` (`routes/links/management.ts`) | l'échéance, qui est ce qu'elle demande |

**Pourquoi la troisième famille n'est pas élargie par ce lot**, et la raison est
la même que celle de l'inscrit : pour un invité SANS COMPTE elle est
REDONDANTE — `middleware/auth.ts` oppose la garde commune, donc les quatre
morts, à CHAQUE requête REST, avant que ces portes ne soient atteintes ; pour un
INSCRIT elle EST la décision #20908, puisque c'est par elle qu'il perdrait le
fil. L'élargir ici aurait tranché #20908 en douce, sur neuf sites à la fois.

Quand #20908 sera tranchée, c'est cette famille qu'il faudra suivre — son
critère de fin le dit.

### Le nom

`withoutExpiredShareLinks` dit moins que sa loi. Il n'a PAS été renommé ici :
ses trois appelants vivent dans des fichiers que #20855 et #20846 écrivaient au
même moment, et la règle d'asymétrie du dépôt interdit de les disputer pour un
gain de prose. Le renommage est **#20907**, et la dette est consignée, pas
gardée par confort.

### Ce que ce lot laisse OUVERT, chacun avec son issue

| issue | ce qu'elle porte |
|---|---|
| **#20908** (`décision-produit`, porteur) | l'inscrit entré par lien garde-t-il son accès quand le lien meurt autrement que par échéance ? Amendée de la mesure qui a retiré le précédent #17140. |
| **#20907** | `withoutExpiredShareLinks` dit « échu » et lit les quatre morts — renommage quand #20895 a atterri. |
| **#20919** | trois sites ferment un lien sans révoquer ses invités, et le balayage n'élit jamais un lien simplement INACTIF : leur ligne reste ACTIVE et leur socket connectée, là où toute autre fermeture les évince. Cette loi ferme leur porte de lecture ; l'autre moitié reste. |
| **#20920** | ce que Prisma rend d'une colonne SÉLECTIONNÉE mais absente du document n'est pas mesuré. Les trois lectures vivantes sont sûres parce qu'on a choisi des formes INSENSIBLES à la réponse, pas parce qu'on la connaît. |

### Preuve

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` | 0 erreur |
| `shareLinkAdmission.test.ts` (loi + non-régression de la dérivation) | 15 verts |
| `fileReaderAdmission.deadLinks.test.ts` (la porte) | 11 verts, **6 ROUGES sur l'arbre de `dev`** |
| `attachmentReadVerdict.deadLink.test.ts` (un consommateur) | 7 verts, **3 ROUGES sur l'arbre de `dev`** |
| suites existantes de la loi (porte, `guestAccessEnd`, #10470, #10492, middleware) | 61 verts |

Le ROUGE est mesuré en remettant le fichier de `dev` sous les témoins neufs :
les témoins de NON-RÉGRESSION (échéance des deux populations, lien vivant, coût
nul, fail-closed de lecture, `userId` non projeté) passent des deux côtés — ils
doivent être vrais avant comme après.
