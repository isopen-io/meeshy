# Relations, communautés, liens

8 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## relations-communautes-liens-1 · Dans un groupe de 5 000 membres, chaque arrivée, départ, bannissement ou retrait coûte 10 à 13 s de MongoDB, parce que Prisma charge le rôle de tous les membres par un « ou » géant

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/routes/conversations/memberArrivalFanOut.ts:57`, `src/routes/conversations/leave.ts:234`, `src/routes/conversations/participant-ban-core.ts:270`, `src/routes/conversations/participant-ban-core.ts:566`, `src/routes/conversations/participant-removal.ts:197`, `src/routes/conversations/guest-sessions.ts:163`, `src/services/conversations/communitySalonExit.ts:332`, `src/socketio/revokeShareLinkGuests.ts:333`

**Vérifié dans le code** : services/gateway/src/routes/conversations/memberArrivalFanOut.ts:56-68 charge toujours le rôle de tous les membres par la relation user ; même lecture dans leave.ts:240, participant-ban-core.ts:275 et 571, participant-removal.ts:202, guest-sessions.ts:171, communitySalonExit.ts:334, revokeShareLinkGuests.ts:335 et conversation-settings-sovereign.ts:453.

### Preuve

Les 8 sites font la même lecture sans borne : `participant.findMany({ where: { conversationId, isActive: true }, select: { id: true, userId: true, role: true, user: { select: { role: true } } } })`. Pour charger `user`, Prisma/MongoDB n'émet pas un `$in` mais `$expr: { $or: [ {$eq:["$_id", …]}, … une fois par id ] }` (lu dans le journal des requêtes Prisma), dont le coût croît plus vite que le nombre d'ids.

Mesure de cette lecture exacte (script f.cjs, base jetable, machine partagée très chargée, load 16-18) :
- 500 membres : 89 ms
- 1 000 : 224 ms
- 2 000 : 458 ms
- 5 000 : 13 394 ms puis 10 400 ms

Version corrigée à 5 000 membres : 151 ms puis 79 ms, mêmes membres privilégiés trouvés (comparaison = true).

Contre-mesures : `user.findMany({ id: { in: 5000 ids } })` = 14 à 18 s, contre 111 ms pour le même filtre en `$in` brut via `findRaw`. Régler `QUERY_BATCH_SIZE=250` n'a aucun effet.

`announceMemberArrival` est attendu (`await`) par la porte d'entrée par lien (src/routes/conversations/link-admission.ts:385) et par src/routes/conversations/membershipAdmissionFanOut.ts:107.

### Effet

Quelqu'un rejoint un groupe de 5 000 membres : sa requête attend 10 s ou plus. Sous 1 000 membres, le coût reste de l'ordre de 0,1 à 0,2 s : le mur arrive avec la croissance, d'abord sur la conversation globale qui réunit tous les inscrits. La gravité vaut pour la taille demandée (5 000), pas pour la production actuelle.

### Correctif

1. Créer `src/socketio/loadMemberCountAudience.ts` :
```ts
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { PRIVILEGED_PLATFORM_ROLES } from '@meeshy/shared/utils/platform-privilege';
import type { MemberCountAudienceTarget } from './emitConversationMemberCount';

export async function loadMemberCountAudience(
  prisma: Pick<PrismaClient, 'participant' | 'user'>,
  where: Prisma.ParticipantWhereInput,
) {
  const [rows, staff] = await Promise.all([
    prisma.participant.findMany({ where, select: { id: true, userId: true, role: true } }),
    prisma.user.findMany({ where: { role: { in: [...PRIVILEGED_PLATFORM_ROLES] } }, select: { id: true, role: true } }),
  ]);
  const roleOf = new Map(staff.map((account) => [account.id, account.role]));
  return rows.map((row) => ({
    ...row,
    user: row.userId && roleOf.has(row.userId) ? { role: roleOf.get(row.userId) } : null,
  })) satisfies ReadonlyArray<MemberCountAudienceTarget>;
}
```
2. Dans chacun des 8 sites, garder le `where` mot pour mot. Avant :
```ts
const remaining = await prisma.participant.findMany({
  where: { conversationId: id, isActive: true },
  select: { id: true, userId: true, role: true, user: { select: { role: true } } },
});
```
Après :
```ts
const remaining = await loadMemberCountAudience(prisma, { conversationId: id, isActive: true });
```
Dans `memberArrivalFanOut.ts`, le `where` contient aussi `...differsOrUnset('userId', arrival.userId)` ; dans `guest-sessions.ts` et `revokeShareLinkGuests.ts`, `...PARTICIPATION_VIVANTE`. Les conserver.
3. Adapter le balayage `src/socketio/__tests__/member-count-audience-titles-sweep.ts`, qui cherche `role: true` et `user: { select: { role: true` dans le TEXTE des appelants et rougirait à tort :
```ts
namesConversationTitle: CONVERSATION_TITLE.test(body) || body.includes('loadMemberCountAudience('),
namesPlatformTitle: PLATFORM_TITLE.test(body) || body.includes('loadMemberCountAudience('),
```

### Pourquoi cette solution

Le rôle de plateforme ne sert qu'à savoir qui voit l'effectif exact (MODERATOR et au-dessus). On lit donc la courte liste de l'équipe par l'index existant `User_role_id_idx`, au lieu de 5 000 fiches. Deux requêtes avant, deux après : 10-13 s deviennent 0,1 s. Écarté : découper en lots de 250 (environ 1,2 s, et huit copies à tenir). Écarté : `QUERY_BATCH_SIZE`, mesuré sans effet.

### Témoin à écrire

`src/socketio/__tests__/loadMemberCountAudience.test.ts` : avec un faux prisma de 3 participants dont un MODERATOR, vérifier que (a) le `select` passé à `participant.findMany` ne contient pas `user`, (b) `user.findMany` est appelé une seule fois avec `where.role.in`, (c) le modérateur ressort avec `user.role = 'MODERATOR'` et les autres avec `user: null`. Rouge avant : le fichier n'existe pas. Ajouter un balayage de source qui refuse `user: { select: { role: true } }` dans un `participant.findMany` sans `take` : rouge aujourd'hui sur les 8 sites.

### Risque et compatibilité

Aucun changement de contrat client. Les suites des 8 sites simulent prisma : leur ajouter `user: { findMany: jest.fn().mockResolvedValue([]) }`. Correctif mesuré en script, ni compilé ni passé dans les suites.

### Correction apportée par la contre-vérification

1) Traiter aussi le 9e site : src/routes/admin/conversation-settings-sovereign.ts:453. 2) Élargir le type d'announceMemberArrival de Pick<PrismaClient,'participant'> à 'participant'|'user' (appelants membershipAdmissionFanOut.ts:107 et link-admission.ts:385), et vérifier le type prisma des autres sites. 3) Adapter les inventaires src/socketio/__tests__/audience-law-inventories.ts, caller-keyed-door-inventories.ts et member-count-audience-titles-sweep.ts. 4) Retirer l'exemple de l'inscription.

---

## relations-communautes-liens-2 · Une communauté qui a reçu une seule demande d'entrée ne peut plus jamais être supprimée : la route rend 500

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (a3b2f9d7ea9) · **Issue** : #26473

**Où** : `src/routes/communities/settings.ts:314`, `src/routes/communities/settings.ts:319`, `src/__tests__/unit/routes/communities-delete-referential.test.ts:106`

**Vérifié dans le code** : services/gateway/src/routes/communities/settings.ts : les demandes d'entrée sont effacées dans la même transaction ; le témoin sème une ligne par relation bloquante du schéma.

### Preuve

La transaction efface membres, préférences et partages, mais pas les demandes d'entrée. Au schéma (packages/shared/prisma/schema.prisma:2828), `CommunityJoinRequest.community` est une relation requise sans `onDelete`, donc bloquante.

Transaction rejouée sur un vrai MongoDB avec une demande : `ERR P2014 … required relation 'CommunityToCommunityJoinRequest'` ; la communauté existe encore ensuite.

Le test existant, écrit pour ce défaut exact (#9204), lit le schéma réel mais son jeu de données ne contient aucune demande d'entrée : il reste vert.

### Effet

Le créateur d'une communauté privée appuie sur « Supprimer » : erreur, à chaque essai, définitivement. Rien n'est effacé et aucun message n'explique pourquoi. Une demande déjà acceptée ou refusée bloque aussi, puisque c'est la présence de la ligne qui compte.

### Correctif

Dans `src/routes/communities/settings.ts`. Avant :
```ts
        fastify.prisma.conversationShare.deleteMany({ where: { communityId: id } }),
        fastify.prisma.community.delete({ where: { id } })
```
Après :
```ts
        fastify.prisma.conversationShare.deleteMany({ where: { communityId: id } }),
        fastify.prisma.communityJoinRequest.deleteMany({ where: { communityId: id } }),
        fastify.prisma.community.delete({ where: { id } })
```
La nouvelle ligne doit précéder `community.delete`.

### Pourquoi cette solution

Une ligne, dans la transaction, sans toucher au schéma (écrit par la PR #26450). Écarté : `onDelete: Cascade` au schéma. L'effet serait le même, mais il entrerait en conflit avec cette PR et l'action resterait invisible à la lecture de la route.

### Témoin à écrire

Dans `communities-delete-referential.test.ts`, ajouter un cas dont le jeu contient `communityJoinRequest: [{ id: 'j1', communityId: COMMUNITY_ID, userId: MEMBER_ID }, { id: 'j2', communityId: OTHER_COMMUNITY_ID, userId: MEMBER_ID }]` ; attendre 200, et que seul `j2` reste. Rouge avant : l'émulation lève P2014, la route rend 500. Pour que la prochaine relation ne passe pas au travers, semer automatiquement une ligne par relation de type `Restrict` trouvée au schéma.

### Risque et compatibilité

Très faible. Les suites qui simulent prisma pour cette route doivent déclarer `communityJoinRequest.deleteMany`.

---

## relations-communautes-liens-5 · Un lien limité en nombre d'invités simultanés finit fermé pour tout le monde : la place d'un invité retiré, banni ou révoqué n'est jamais rendue

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/conversations/linkAdmission.ts:239`, `src/routes/conversations/link-admission-guest.ts:58`, `src/routes/conversations/guest-sessions.ts:270`, `src/routes/conversations/participant-removal.ts:163`, `src/routes/conversations/participant-ban-core.ts:252`, `src/socketio/revokeShareLinkGuests.ts:434`

**Vérifié dans le code** : services/gateway/src/services/conversations/linkAdmission.ts:239-244 lit toujours le compteur stocké ; la seule décrémentation reste celle du départ volontaire (guest-sessions.ts:270-271).

### Preuve

Recherche de tous les écrivains de `currentConcurrentUsers` : une incrémentation à l'entrée, une seule décrémentation, dans `endGuestSession` (départ volontaire de l'invité).

Vraies fonctions `admitLinkEntry` et `joinAsGuest` exécutées sur un lien à 2 places :
- `Ana joined`, `Ben joined`
- écriture de retrait par l'hôte (`isActive: false`, comme participant-removal.ts:163)
- `invités actifs 0 compteur 2`
- `Cléo refusé LINK_EXHAUSTED Nombre maximum d'utilisateurs concurrents atteint`

Le contrôle passe avant toute lecture de l'identité : un inscrit, jamais compté, est refusé aussi. Le réglage est exposé aux utilisateurs (iOS `ShareLinkEditForm.swift`, web `share-link-detail-parts.tsx`).

### Effet

L'hôte crée un lien « 2 invités à la fois » et retire deux importuns : plus personne ne peut entrer, inscrits compris, alors que la conversation ne contient aucun invité. Fermer l'onglet sans quitter use aussi la place. « Remettre à zéro » n'agit que sur `currentUses`.

### Correctif

Compter les invités réellement présents au lieu de lire un compteur qui dérive. Dans `linkAdmission.ts`, avant :
```ts
if (
  link.maxConcurrentUsers !== null &&
  link.currentConcurrentUsers >= link.maxConcurrentUsers
) {
  return refuse(409, 'LINK_EXHAUSTED', "Nombre maximum d'utilisateurs concurrents atteint");
}
```
Après :
```ts
if (link.maxConcurrentUsers !== null && identity.kind === 'guest') {
  const presentGuests = await prisma.participant.count({
    where: { shareLinkId: link.id, type: 'anonymous', isActive: true },
  });
  if (presentGuests >= link.maxConcurrentUsers) {
    return refuse(409, 'LINK_EXHAUSTED', "Nombre maximum d'utilisateurs concurrents atteint");
  }
}
```
Reprendre les noms exacts de `prisma` et `identity` dans la signature de `admitLinkEntry`. Garder les écritures du compteur : l'administration les affiche. Pour les invités anciens sans colonne `shareLinkId`, ajouter `OR: [{ shareLinkId: link.id }, { anonymousSession: { is: { shareLinkId: link.id } } }]`, déjà utilisé par `revokeShareLinkGuests.ts`.

### Pourquoi cette solution

Un comptage indexé (`@@index([shareLinkId, joinedAt])`), fait seulement quand le lien a une limite, ne peut pas dériver et répare aussitôt les liens déjà bloqués. Écarté : décrémenter dans chaque chemin de sortie (retrait, bannissement, révocation, admin). C'est l'inventaire à tenir à la main qui a produit ce défaut, et les compteurs déjà faux le resteraient.

### Témoin à écrire

Dans la suite de `linkAdmission` : lien `maxConcurrentUsers: 2`, `currentConcurrentUsers: 2`, `participant.count` = 0 ; l'invité doit être admis. Rouge avant : `LINK_EXHAUSTED`. Second cas : `count` = 2, invité refusé, inscrit admis.

### Risque et compatibilité

Deux entrées exactement simultanées peuvent dépasser la limite d'une unité, ce qui est déjà le cas aujourd'hui (seul `maxUses` est réservé atomiquement). Ne plus appliquer la limite aux inscrits est un choix de produit à confirmer ; le retirer est un simple `&&`.

### Correction apportée par la contre-vérification

Recompter les participations vivantes sans condition identity.kind === 'guest'. Élargir ConversationEntryReader (conversationEntryAdmission.ts:329) à participant.count. Compter par OR (shareLinkId, ou session d'invité embarquée portant le lien) en excluant les bannis. Réécrire linkAdmission.test.ts:111, anonymous.test.ts:150 et conversation-join-link.test.ts:320. Dire qu'un onglet fermé sans quitter reste compté.

**À coordonner avec** : Issue #19740 ouverte sur le même code de refus (place brûlée avant le refus) : cause voisine, pas celle-ci. #10468 et #10472, fermées, n'ont traité que le départ volontaire.

---

## relations-communautes-liens-6 · Inviter quelqu'un dans un groupe de 5 000 membres lit les 5 000 fiches pour en vérifier une seule, et prend 10 à 13 s

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/routes/conversations/sharing-invite.ts:163`, `src/routes/conversations/sharing-invite.ts:166`, `src/routes/conversations/sharing-invite.ts:208`

**Vérifié dans le code** : services/gateway/src/routes/conversations/sharing-invite.ts:165-202 inclut toujours tous les membres vivants, pour n'en chercher qu'un à la ligne 210.

### Preuve

`POST /conversations/:id/invite` charge la conversation avec `include: { participants: { where: …, select: { …, user: {…} } } }`, sans borne. Le seul usage dans le fichier est `conversation.participants.find(m => m.userId === inviterId)` (ligne 208).

Lecture rejouée sur un groupe de 5 000 : 10 464 ms puis 13 292 ms (3 commandes). Version corrigée, conversation seule plus la ligne de l'inviteur : 26 ms puis 371 ms (machine très chargée).

### Effet

L'invitation reste bloquée plus de 10 s.

### Correctif

Avant :
```ts
const conversation = await fastify.prisma.conversation.findUnique({
  where: { id: conversationId },
  include: { participants: { where: { ...PARTICIPATION_VIVANTE, type: 'user' }, select: { id: true, userId: true, role: true, displayName: true, user: { select: { id: true, username: true, role: true } } } } }
});
…
const inviterMember = conversation.participants.find(m => m.userId === inviterId);
```
Après :
```ts
const [conversation, inviterMember] = await Promise.all([
  fastify.prisma.conversation.findUnique({ where: { id: conversationId } }),
  fastify.prisma.participant.findFirst({
    where: { conversationId, userId: inviterId, ...PARTICIPATION_VIVANTE, type: 'user' },
    select: { id: true, userId: true, role: true, displayName: true, user: { select: { id: true, username: true, role: true } } }
  }),
]);
```
Supprimer la ligne 208 et garder les gardes dans leur ordre : conversation absente, puis inviteur absent (403). `conversation` est ensuite passé à `newMemberRefusal` et `admitConversationMember` : `tsc` dira si l'un d'eux attendait `participants`.

### Pourquoi cette solution

Un document lu par l'index `[userId, isActive]` au lieu de 5 000, même décision de droits. Une fois ce point levé, l'annonce de l'arrivée (premier constat) est l'autre attente de la même route : corriger les deux.

### Témoin à écrire

Dans la suite de `sharing-invite` : vérifier que l'appel à `conversation.findUnique` ne contient pas `include.participants` et que `participant.findFirst` porte `userId: inviterId`. Rouge avant : l'`include` est présent. Garder les cas 403 (non-membre, inviteur banni).

### Risque et compatibilité

Les suites qui posent l'inviteur dans `conversation.participants` doivent le rendre par `participant.findFirst`. Aucun changement pour les clients.

---

## relations-communautes-liens-7 · Chaque message envoyé dans un groupe relit tous ses membres pour n'en utiliser qu'un

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/relations/messageInteractions.ts:112`, `src/services/relations/messageInteractions.ts:118`, `src/services/messaging/MessageProcessor.ts:1005`

**Vérifié dans le code** : services/gateway/src/services/relations/messageInteractions.ts:114-120 : chaque message charge toujours tous les membres actifs de la conversation.

### Preuve

`noteMessageInteractions` part à chaque message et charge `participants` sans borne. Or hors conversation directe, `recipients()` n'utilise que l'auteur cité et les personnes mentionnées, et `answersOwnRequest` que la ligne de l'expéditeur (`p.userId === sender`).

Mesuré à 5 000 membres : 351 à 551 ms et 5 000 documents par message, contre 214 à 307 ms et 2 documents pour la version corrigée, sur une machine très chargée. Le nombre de documents lus est la mesure stable ; l'écart de temps est écrasé par la charge.

### Effet

Un groupe de 5 000 membres où passent 10 messages par seconde fait lire 50 000 documents par seconde à MongoDB, pour rien. Le travail est en arrière-plan : l'expéditeur ne l'attend pas, mais la base le paie.

### Correctif

Avant :
```ts
const conversation = await db.conversation.findUnique({
  where: { id: interaction.conversationId },
  select: {
    type: true,
    participants: { where: { isActive: true, type: 'user', userId: { not: null } }, select: { userId: true, messageRequestAt: true, messageRequestFromId: true } },
  },
});
if (!conversation) return;
```
Après :
```ts
const readWith = (userId: unknown) => db.conversation.findUnique({
  where: { id: interaction.conversationId },
  select: {
    type: true,
    participants: { where: { isActive: true, type: 'user', userId }, select: { userId: true, messageRequestAt: true, messageRequestFromId: true } },
  },
});
const own = await readWith(sender);
if (!own) return;
const conversation = own.type === 'direct' ? await readWith({ not: null }) : own;
if (!conversation) return;
```
Le reste de la fonction ne change pas.

### Pourquoi cette solution

Groupe : 2 documents au lieu de N. Conversation directe : une lecture de plus, de 2 lignes indexées. Écarté : borner par `take`, que Prisma applique en mémoire sur une relation, et qui pourrait écarter la ligne de l'expéditeur.

### Témoin à écrire

Dans `src/__tests__/unit/services/relations/messageInteractions.test.ts` : groupe de 3 membres, vérifier que chaque appel à `conversation.findUnique` porte `participants.where.userId === ME`. Rouge avant : `{ not: null }`. Les cas existants (direct, réponse, mention) restent verts, car leur double rend la même conversation à chaque appel.

### Risque et compatibilité

Faible : fonction isolée, erreurs déjà absorbées.

---

## relations-communautes-liens-8 · Ouvrir une communauté de 5 000 membres attend 1 à 3,5 s pour le seul chiffre « N en ligne »

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/community-online-count.ts:51`, `src/services/community-online-count.ts:55`, `src/routes/communities/core.ts:313`

**Vérifié dans le code** : services/gateway/src/services/community-online-count.ts:51-62 : le count et le findMany passent toujours par la jointure user ; routes/communities/core.ts:313 attend encore ce chiffre avant de répondre.

### Preuve

`countOnlineMembers` fait un `count` puis un `findMany` sur `communityMember` avec `user: { is: … }` : une jointure avec `User` pour chacun des 5 000 membres, deux fois.

Mesuré : environ 1,1 s machine calme, 2 901 à 3 546 ms machine chargée, contre 40 ms pour tout le reste du détail. La route l'attend avant de répondre.

Piège mesuré : le correctif évident (lire les ids, puis `user.findMany({ id: { in: ids } })`) est PIRE, 11 à 22 s, à cause du « ou » géant du premier constat. Autres essais machine chargée : ids seuls 153-280 ms ; fiches par lots de 250 : 1 760 ms ; les mêmes 5 000 fiches par `findRaw` avec `$in` : 111 ms.

### Effet

Chaque ouverture de l'écran d'une grande communauté reste vide une à plusieurs secondes pour un chiffre secondaire.

### Correctif

Remplacer le `count` et le `findMany` de `countOnlineMembers` par :
```ts
const memberships = await prisma.communityMember.findMany({ where: others, select: { userId: true } });
const memberIds = [...new Set(memberships.map((row) => row.userId))];
const accounts = (await prisma.user.findRaw({
  filter: { _id: { $in: memberIds.map((id) => ({ $oid: id })) } },
  options: { projection: { isOnline: 1, lastActiveAt: 1, isActive: 1, deactivatedAt: 1, deletedAt: 1 } },
})) as unknown as RawAccount[];
const living = accounts.map(toAccount).filter(isUsableAccount);
if (living.length < ONLINE_COUNT_ANONYMITY_FLOOR) return null;
const onlineIds = living
  .filter((account) => getUserPresenceStatus(account, now.getTime()) === 'online')
  .slice(0, ONLINE_COUNT_SCAN_CAP)
  .map((account) => account.id);
```
`findRaw` rend le document MongoDB : l'identifiant est `_id.$oid` et une date est `{ $date: … }`. `toAccount` doit les convertir (`new Date(raw.lastActiveAt.$date)`, `null` si absent). La fin de la fonction (préférences `showOnlineStatus`) ne change pas. Précédents : `src/services/relations/circlesSummary.ts:40-62`, `src/jobs/backfill-search-tokens.ts:68`.

### Pourquoi cette solution

Deux lectures par index : environ 0,3 à 0,4 s attendus (somme des deux parts mesurées, machine chargée) au lieu de 2,9 à 3,5 s. Un cache de 30 à 60 s par communauté peut venir ensuite. Il ne remplace pas ce correctif, et son résultat dépend du lecteur (il s'exclut du compte).

### Témoin à écrire

Dans `src/__tests__/unit/routes/communities/detail-online-count.test.ts` : vérifier qu'aucun appel à `communityMember` ne porte `user: { is: … }`, et que le chiffre reste identique pour en ligne, hors ligne, compte désactivé, présence masquée, et sous le plancher d'anonymat. Rouge avant : le filtre traverse la relation.

### Risque et compatibilité

La conversion des dates brutes est le point fragile : la tester. Le plancher d'anonymat et le réglage de présence doivent rester appliqués à l'identique. Morceaux mesurés séparément, assemblage non exécuté.

---

## relations-communautes-liens-10 · La liste « mes communautés » joint toutes les adhésions de la plateforme au lieu de partir de celles du lecteur

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (07757150db3) · **Issue** : #26473

**Où** : `src/routes/communities/core.ts:199`

**Vérifié dans le code** : La liste et son total partent des adhésions du compte (services/community-memberships.ts) ; témoin : plus aucune jointure « some » dans la recherche.

### Preuve

`whereClause.OR = [{ createdBy: userId }, { members: { some: activeMembershipOf(userId) } }]` : `Community` n'a aucun index hors `identifier`, et `some` devient une jointure pour chaque communauté.

300 communautés, 10 980 adhésions :
- avant : 129-181 ms pour la liste, plus 123-153 ms pour le total (calme) ; 4 221, 1 131 puis 884 ms (chargée)
- après : 627, 179 puis 125 ms (chargée), mêmes lignes et même total

### Effet

Écran ouvert souvent, dont le coût croît avec le nombre total de communautés et de membres du produit, pas avec celles du lecteur.

### Correctif

Juste avant `const whereClause: any = {` :
```ts
const myMemberships = await fastify.prisma.communityMember.findMany({
  where: activeMembershipOf(userId),
  select: { communityId: true },
});
```
Puis, avant :
```ts
  OR: [
    { createdBy: userId },
    { members: { some: activeMembershipOf(userId) } }
  ],
```
Après :
```ts
  OR: [
    { createdBy: userId },
    { id: { in: [...new Set(myMemberships.map((row) => row.communityId))] } }
  ],
```

### Pourquoi cette solution

La lecture ajoutée passe par l'index `[userId, isActive]` et ne rend que quelques lignes. Rapport mesuré d'environ 6 à 7. Un index sur `createdBy` aiderait encore, mais il touche `schema.prisma` (PR #26450).

### Témoin à écrire

Dans `src/__tests__/unit/routes/communities-core.test.ts` : vérifier que le `where` de `community.findMany` ne contient pas `members`, et qu'une communauté rejointe mais non créée est bien listée. Rouge avant : `members.some` présent.

### Risque et compatibilité

Les suites qui simulent prisma doivent déclarer `communityMember.findMany`. Un compte membre de plus de 500 communautés retrouverait le problème du `in` long ; cas à surveiller, pas à traiter maintenant.

---

## relations-communautes-liens-11 · La fiche « En commun » parcourt toutes les pièces jointes de la plateforme, deux fois, à chaque page et à chaque filtre

**Gravité** : majeur · **Effort** : M · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/relations/sharedMedia.ts:332`, `src/services/relations/sharedMedia.ts:348`, `src/services/relations/sharedMedia.ts:354`, `src/routes/users/in-common.ts:289`

**Vérifié dans le code** : services/gateway/src/services/relations/sharedMedia.ts:332-360 : les deux lectures filtrent toujours les pièces jointes par la relation message, à chaque page et à chaque filtre.

### Preuve

Deux `messageAttachment.findMany` filtrent par la relation `message: { conversationId, deletedAt, … }` : la page, et une fenêtre de comptage de 1 000 lignes. La requête émise commence par un `$lookup` sur `Message` sans aucun filtre avant : toute la collection est jointe. Aucun index de `MessageAttachment` ne porte la conversation.

Mesuré avec 3 002 pièces en base dont 2 utiles (conversation à deux, 5 messages) : 581 puis 740 ms avant, 9 puis 20 ms en lisant d'abord les ids de messages (machine chargée).

L'issue #25245 relève 5,4 à 6,7 s pour cette route sur le staging ; cette mesure confirme son hypothèse.

### Effet

Changer de filtre ou charger la page suivante sur la fiche d'un ami attend plusieurs secondes, et le temps croît avec les médias de tout le monde.

### Correctif

Étape 1, sans migration. Remplacer le filtre `message: {…}` par des ids de messages lus par lots, du plus récent au plus ancien :
```ts
const messageWhere = {
  conversationId: { in: [...scope.conversationIds] },
  deletedAt: null,
  ...scope.historyFloor,
  ...messageProtectionWhereExclusion(),
};
const messages = await prisma.message.findMany({
  where: { ...messageWhere, ...(before ? { createdAt: { lt: before } } : {}) },
  select: { id: true, createdAt: true },
  orderBy: { createdAt: 'desc' },
  take: 500,
});
const rows = await prisma.messageAttachment.findMany({
  where: { isViewOnce: false, isBlurred: false, ...kindWhere(params.kind), messageId: { in: messages.map((m) => m.id) } },
  select: SHARED_MEDIA_SELECT,
  orderBy: { createdAt: 'desc' },
});
```
Répéter avec `before = messages.at(-1)?.createdAt` jusqu'à remplir `params.limit` ou épuiser les messages, avec un plafond de lots. Attention : `historyFloor` peut déjà porter une clause `AND` ; ne pas l'écraser. Ne recalculer les compteurs que lorsque `cursor` est absent.

Étape 2, la vraie cible : copier `conversationId` sur `MessageAttachment` à l'écriture, avec l'index `[conversationId, createdAt]` et un rattrapage des lignes existantes.

### Pourquoi cette solution

L'étape 1 part de l'index des messages de la conversation : le coût dépend de la paire, plus de la plateforme. Écarté : passer d'un coup tous les ids de messages, ce qui retomberait sur le `in` quadratique du premier constat. L'étape 2 rend une page en une seule lecture, mais demande une migration, donc l'accord du porteur en production.

### Témoin à écrire

Dans la suite de `sharedMedia` : vérifier qu'aucun `where` passé à `messageAttachment.findMany` ne contient `message`, qu'aucun `messageId.in` ne dépasse 500 ids, et qu'avec un curseur la fenêtre de comptage n'est pas relue. Rouge avant sur les trois points. Garder verts les témoins de protection et de plancher d'historique.

### Risque et compatibilité

Dans une longue conversation où les médias sont rares, plusieurs lots de 500 seront lus : cas NON mesuré ici, à mesurer avant de fusionner. Le tri se fait sur la date de la pièce alors que les lots suivent celle du message : vérifier la frontière entre deux lots.

### Correction apportée par la contre-vérification

Lire la pièce curseur avec message.createdAt, puis poser createdAt < cursorRow.createdAt sur les messages (id en second critère à égalité). Combiner cette borne et historyFloor par AND, jamais dans le même objet. Garder counts, requis par SharedMediaPage, ainsi que le masquage personnel et le filtre servable.

**À coordonner avec** : Issue #25245 ouverte, même cause ; aucune PR ouverte ne la cite.
