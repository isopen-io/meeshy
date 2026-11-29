## Un lien de partage meurt de QUATRE façons, et la porte d'admission les lit toutes — pour les porteurs SANS COMPTE

**Date** : 2026-11-29 · **Issue** : #20896 · **Statut** : appliqué

### La mesure

Deux lecteurs du même fait vivaient à deux fichiers l'un de l'autre, et ne
lisaient pas les mêmes colonnes :

| mort du lien | écrite par | `loadGuestShareLinkGate` | `withoutExpiredShareLinks` |
|---|---|---|---|
| `expiresAt` dépassé | l'hôte, à la fabrication | la voit | la voit |
| `isActive: false` | `shareLinkClosure`, `routes/admin/share-links` | la voit | **ADMET** |
| ligne SUPPRIMÉE | `deleteShareLinksRevokingGuests` | la voit (`missing`) | **ADMET** |
| révocation DIFFÉRÉE en attente | `closeShareLinkRevokingGuests` (#10470) | la voit | **ADMET** |

La seconde colonne gouverne les AUDIENCES de diffusion (`loadAdmittedAudience`,
`translationReaders`), la remise des ADRESSES SIGNÉES (`readerSignedDelivery`)
et la lecture des OCTETS d'un fichier (`attachmentReadVerdict`). Elle était la
plus permissive des deux, et c'est elle qui sert du contenu.

**La fenêtre n'est pas théorique.** Au-delà de 200 invités actifs, fermer un
lien ÉCRIT la révocation comme « en attente » et l'exécute hors de la requête
(#10470) : jusqu'à 50 s en série, deux reprises à 60 s et 5 min, et le balayage
HORAIRE en dernier recours. Pendant toute cette fenêtre, le REST répondait à ces
invités « accès retiré » (`guestAccessEnd`, sur chaque requête) pendant que la
room leur servait messages, traductions et adresses signées.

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

### Ce qui NE change pas, et c'est une décision — l'invité INSCRIT

`routes/conversations/link-admission.ts` pose `shareLinkId` sur une ligne
`type: 'user'` : **un INSCRIT entre par lien**, et le porte pour toujours —
aucun chemin du dépôt ne l'efface. Les trois morts nouvellement lues ne le
visent donc PAS :

- le retirer d'un fil dont il est « membre à part entière » (le mot est de ce
  fichier) parce que l'hôte a fermé un lien d'invitation lui ferait perdre la
  CONVERSATION : c'est un changement de produit visible, pas un resserrement de
  garde ;
- le dépôt a déjà tranché ce partage une fois, dans l'autre sens et au bon
  endroit : #17140 fait d'un lien SUPPRIMÉ une **fenêtre** fermée pour l'inscrit
  (`historyFloor`), jamais une **porte** fermée. La porte et la fenêtre se
  décident séparément, et ce lot ne retourne pas ce partage ;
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
   plus large s'ouvre sur une PREUVE de compte. Le risque symétrique — un
   `select` qui oublie la colonne et ferait éjecter des membres légitimes — est
   gardé par le TYPE et non au runtime, où il serait indistinguable du cas « sans
   compte » : un appelant qui ne projette pas `userId` ne compile pas. Détail :
   `tasks/lessons/2026-11-29-un-discriminant-ecrit-sur-l-absence-d-un-null-est-un-no-op-que-les-doubles-ne-voient-pas.md`.
2. **Le lien d'entrée se lit par `guestShareLinkId`**, jamais par la colonne
   seule : c'est l'opérande que les quatre portes d'invité partagent déjà
   (#10440), et la leçon de #17140 est que partager le PRÉDICAT sans partager
   l'OPÉRANDE fait diverger les deux. Les appelants qui ne projettent pas
   `anonymousSession` ne changent pas de comportement.
3. **`joinedAt` est optionnel, et son absence est fail-CLOSED.** Une révocation
   en attente se compare à la date d'admission ; un appelant qui ne la projette
   pas voit tous les porteurs sans compte du lien retirés.

   Le cas est RARE, et la raison a dû être mesurée plutôt que supposée : **une
   marque de révocation voyage toujours avec une AUTRE mort que la loi attrape
   déjà.** Le premier jet de ce paragraphe écrivait « toute écriture de la marque
   pose `isActive: false` dans la même opération » — **faux** :
   `closesShareLinkNow` (`routes/links/management.ts`) déclenche la fermeture
   dans deux cas, `data.isActive === false` **et** un `PATCH` qui pose une
   `expiresAt` DÉJÀ DÉPASSÉE, lequel n'écrit pas `isActive`. Les deux restent
   couverts — par `closed` pour l'un, par `expired` pour l'autre, et l'échéance
   passe en premier — mais la phrase juste nomme les deux. Le fail-closed sur
   `joinedAt` inconnu ne mord donc que sur un lien RÉOUVERT dont l'échéance a été
   effacée et la marque non.

   Le prix est une remise PERDUE, que la relecture REST rattrape ; l'inverse
   serait un contenu servi à qui quatre portes le refusent.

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
