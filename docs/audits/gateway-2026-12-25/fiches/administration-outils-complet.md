# Administration et outils, second passage

4 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## administration-outils-complet-6 · L'alerte « la sauvegarde a échoué » se croit envoyée dès qu'elle est tentée : un premier échec la fait taire jusqu'à 60 jours

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (cba4e7dc265) · **Issue** : #26468

**Où** : `src/services/admin/backup-alert.ts:115`, `src/services/admin/backup-alert.ts:122`, `src/services/admin/backup-alert.ts:129`

**Vérifié dans le code** : services/gateway/src/services/admin/backup-alert.ts:132-137 : la réservation est rendue si l'envoi échoue ou ne touche personne, et l'incident n'est noté ouvert que si quelqu'un a été prévenu.

### Preuve

`runBackupStatusCheck` réserve l'incident par `deps.store.setnx(incidentClaimKey(alert.incidentKey), …, INCIDENT_TTL_SECONDS)` (60 jours) AVANT `announce(…)`, et ne rend jamais la réservation. `announce` commence par une lecture Mongo qui peut lever, et `settled` avale chaque envoi raté. Le contrôle tourne une seule fois par jour, sans nouvel essai.

Exécution de la vraie fonction avec un magasin en mémoire (`p/backup.ts`), panne la première nuit seulement :
```
mongo nuit 1 ERREUR MongoDB indisponible                             alertes parties 0
mongo nuit 2 {"outcome":"duplicate","incidentKey":"missing"}          alertes parties 0
mongo nuit 3 {"outcome":"duplicate","incidentKey":"missing"}          alertes parties 0
envoi nuit 1 {"outcome":"alerted","kind":"missing",…,"notified":0,"emailed":0}
envoi nuit 2 {"outcome":"duplicate","incidentKey":"missing"}          alertes parties 0
```
La clé est constante pour « aucun verdict » (`missing`) et stable pour « dernière réussite trop ancienne ». `BACKUP_STATUS_ALERTS_ENABLED` vaut `true` par défaut en production (`docker-compose.prod.yml:310`).

### Effet

La sauvegarde nocturne cesse de tourner. À 5 h, MongoDB ou le serveur d'e-mail est indisponible une minute, ce qui va souvent avec la même panne. Personne n'est prévenu, ni ce matin-là ni les suivants : on découvre l'absence de sauvegarde le jour où on en a besoin.

### Correctif

Dans `src/services/admin/backup-alert.ts`, remplacer la fin de `runBackupStatusCheck` (à partir de `const superseded = …`).
Avant :
```ts
  const superseded = await deps.store.get(OPEN_INCIDENT_KEY);
  if (superseded !== null && superseded !== alert.incidentKey) await deps.store.del(incidentClaimKey(superseded));
  await deps.store.set(OPEN_INCIDENT_KEY, alert.incidentKey, INCIDENT_TTL_SECONDS);
  const sent = await announce(deps, { kind: alert.kind, reason: alert.reason, lastSuccessAt: alert.lastSuccessAt });
  return { outcome: 'alerted', kind: alert.kind, incidentKey: alert.incidentKey, ...sent };
```
Après :
```ts
  const claimKey = incidentClaimKey(alert.incidentKey);
  const sent = await announce(deps, { kind: alert.kind, reason: alert.reason, lastSuccessAt: alert.lastSuccessAt })
    .catch(async (error: unknown) => {
      await deps.store.del(claimKey);
      throw error;
    });
  if (sent.notified + sent.emailed === 0) {
    await deps.store.del(claimKey);
    return { outcome: 'alerted', kind: alert.kind, incidentKey: alert.incidentKey, ...sent };
  }
  const superseded = await deps.store.get(OPEN_INCIDENT_KEY);
  if (superseded !== null && superseded !== alert.incidentKey) await deps.store.del(incidentClaimKey(superseded));
  await deps.store.set(OPEN_INCIDENT_KEY, alert.incidentKey, INCIDENT_TTL_SECONDS);
  return { outcome: 'alerted', kind: alert.kind, incidentKey: alert.incidentKey, ...sent };
```
L'incident n'est donc noté « ouvert » que si quelqu'un a été prévenu, ce qui évite aussi d'annoncer un rétablissement dont l'alerte n'est jamais partie.

### Pourquoi cette solution

La réservation garde son rôle (deux instances à la même seconde n'envoient qu'une fois) et ne protège plus un envoi qui n'a pas eu lieu. Coût : une suppression Redis en cas d'échec. Alternative écartée : réserver après l'envoi, qui rouvrirait le doublon entre deux instances.

### Témoin à écrire

`src/__tests__/unit/services/admin/backup-alert.test.ts` : (a) `recipients` lève au premier contrôle et répond au second ; affirmer que le second rend `outcome: 'alerted'` avec `notified > 0` (rouge avant : `duplicate`) ; (b) `notify` et `email` rendent `false` au premier contrôle, `true` au second : même affirmation ; (c) après un premier contrôle raté puis un contrôle sain, aucun message de rétablissement ne part.

### Risque et compatibilité

Si un envoi partiel réussit (un administrateur sur deux), l'incident reste réservé, comme aujourd'hui. Si aucun compte ADMIN ou BIGBOSS n'existe, le contrôle retente chaque nuit sans effet.

**À coordonner avec** : Même famille que les réservations Redis jamais rendues déjà relevées ailleurs, mais ce site n'y figure pas. Aucun fichier de #26450.

---

## administration-outils-complet-7 · Le rejet d'une demande de contact par l'administration peut effacer une amitié acceptée au même instant

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26481

**Où** : `src/routes/admin/invitations.ts:281`, `src/routes/admin/invitations.ts:294`

**Vérifié dans le code** : services/gateway/src/routes/admin/invitations.ts:294-296 : le rejet écrit toujours sur le seul identifiant, sans reposer la condition « en attente » ni dater la réponse.

### Preuve

La route lit `before.status !== 'pending'`, puis écrit sans reposer la condition : `friendRequest.update({ where: { id }, data: { status } })`. La ligne acceptée EST l'amitié (commentaire l.260 du même fichier). Les autres écritures du statut portent toutes la condition : `directory/friend-request-answer.ts:88` (`status: { in: ['pending', statut] }`), `:111` (`status: 'pending'`), `AffiliateTrackingService.ts:224`, `relations/bloodRitual.ts:373`. Ici `respondedAt` n'est pas non plus écrit, alors que la réponse d'un membre le date.

### Effet

Un membre accepte pendant que l'administrateur rejette : la demande passe `accepted` puis `rejected`. Le lien de relation dit « ami », la demande dit « rejetée », et les nombreux lecteurs qui cherchent `status: 'accepted'` ne voient plus l'amitié. La fenêtre est de quelques millisecondes, donc rare, mais rien ne la répare ensuite.

### Correctif

Dans `src/routes/admin/invitations.ts`, remplacer `where: { id },` et `data: { status },` de l'écriture (l.294-296).
Avant :
```ts
      const invitation = await fastify.prisma.friendRequest.update({
        where: { id },
        data: { status },
```
Après :
```ts
      const invitation = await fastify.prisma.friendRequest.update({
        where: { id, status: 'pending' },
        data: { status, respondedAt: new Date() },
```
Puis fermer l'appel par `}).catch((error: unknown) => { if (isRecordNotFound(error)) return null; throw error; });` et ajouter juste après :
```ts
      if (invitation === null) {
        return sendConflict(reply, 'Seule une demande en attente peut être rejetée', { code: 'INVITATION_NOT_PENDING' });
      }
```
Importer `isRecordNotFound` du même module que `friend-request-answer.ts`.

### Pourquoi cette solution

La condition est vérifiée par la base au moment d'écrire, sans aller-retour de plus, avec la même forme que les quatre autres écritures. Une transaction serait plus lourde pour le même résultat.

### Témoin à écrire

Test de la route admin des invitations : `findUnique` rend `status: 'pending'`, `update` lève l'erreur Prisma P2025 ; affirmer 409 avec `INVITATION_NOT_PENDING` et qu'aucune trace d'audit n'est écrite (rouge avant : 500). Second témoin : le `where` reçu par `update` contient `status: 'pending'`.

### Risque et compatibilité

Très faible : le 409 existe déjà sur cette route et la console le connaît.

---

## administration-outils-complet-8 · Le journal d'audit refuse de filtrer neuf des genres de cible qu'il enregistre

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26481

**Où** : `src/routes/admin/audit-logs.ts:53`, `src/routes/admin/audit-logs.ts:173`

**Vérifié dans le code** : services/gateway/src/routes/admin/audit-logs.ts:53-67 : la liste fermée du filtre a toujours treize genres, sans Message, Comment, Sound ni les six autres.

### Preuve

Le filtre `entity` est une liste fermée de treize valeurs (`AUDIT_ENTITIES`, posée en `enum` dans le schéma de la requête, donc 400 hors liste). Le relevé des genres réellement écrits dans le journal en donne neuf de plus : `Message`, `Comment`, `Sound` (`services/moderation/contentRemoval.ts:56, 190`), `GameSeason` (`routes/admin/game-seasons.ts:99`), `PackRegistryEntry` (`routes/admin/packs-registry.ts:66`), `LensPack` (`services/packs/LensPacks.ts:319`), `PartnerProfile` (`services/packs/LensPartners.ts:456`, `PackPublishers.ts:559`), `Participant` (`routes/world-participant-card.ts:42`), `Server` (`routes/admin/ops.ts:123`, `rate-limits.ts:224`).

### Effet

Après un incident, un administrateur veut voir qui a supprimé des messages ou lancé une action sur le serveur : le filtre n'offre pas ces genres et l'API répond 400. Il doit faire défiler tout le journal.

### Correctif

1. `src/routes/admin/audit-logs.ts:53` : ajouter à la fin de `AUDIT_ENTITIES`, dans l'ordre `'Message', 'Comment', 'Sound', 'Participant', 'GameSeason', 'LensPack', 'PackRegistryEntry', 'PartnerProfile', 'Server',`.
2. `apps/web` : ajouter les mêmes entrées à la liste du filtre de la page d'audit et leurs libellés dans les sept langues du catalogue, puis mettre à jour l'attente de `apps/web/src/routes/admin-audit.test.tsx:244`.
3. Régénérer le manifeste et les catalogues d'API si la garde le demande.

### Pourquoi cette solution

L'index `[entity, entityId]` existe déjà, le filtre est donc rapide sans autre changement. Accepter n'importe quelle chaîne serait plus simple mais ferait perdre le 400 sur une faute de frappe.

### Témoin à écrire

Garde `src/__tests__/admin-audit-entities-listed.test.ts` : relever par lecture de `src` tous les `entity: '…'` remis à `withAudit` ou à `adminAuditLog.create`, et affirmer que chacun est dans `AUDIT_ENTITIES` (à exporter). Rouge avant : neuf manquants.

### Risque et compatibilité

Aucun pour les clients existants, la liste ne fait que grandir.

### Correction apportée par la contre-vérification

Précisions pour livrer sans rouge. (1) apps/web/src/lib/admin/audit-list.test.ts:27 relit le fichier de la passerelle : modifier les deux listes dans le même commit. (2) Côté web, compléter aussi KNOWN_TYPES et les libellés de apps/web/src/lib/admin/audit-target.ts, dans les seuls catalogues admin existants (fr, en, es, pt trouvés). (3) La garde proposée ne lit que les littéraux `entity: '…'` : elle ne verrait pas `entity: audit.entity` (contentRemoval.ts:56, 75 et rate-limits.ts:98, 112). Relever aussi ces unions de type et ces constantes.

---

## administration-outils-complet-9 · Des réglages par défaut, des nettoyeurs et des aides de message n'ont plus aucun appelant, seulement leurs tests

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26462

**Où** : `src/config/user-preferences-defaults.ts:11`, `src/config/user-preferences-defaults.ts:128`, `src/config/user-preferences-defaults.ts:321`, `src/utils/sanitize.ts:99`, `src/utils/sanitize.ts:259`, `src/utils/sanitize.ts:300`, `src/utils/sanitize.ts:316`, `src/utils/sanitize.ts:367`, `src/config/message-limits.ts:46`, `src/services/admin/user-audit.service.ts:59`, `src/services/admin/user-audit.service.ts:68`, `src/services/admin/user-audit.service.ts:96`, `src/services/location/messageLiveLocation.ts`

**Vérifié dans le code** : services/gateway/src/config/user-preferences-defaults.ts (404 lignes), utils/sanitize.ts:99-374, config/message-limits.ts:50 et 57, services/admin/user-audit.service.ts:68 et 96 : les noms listés sont tous encore là, sans appelant hors tests.

### Preuve

Comptage par `grep -rnw <nom> src scripts` hors `__tests__` : une seule occurrence, la déclaration, pour chacun de ces noms.
- `user-preferences-defaults.ts` (404 lignes) : `USER_PREFERENCES_DEFAULTS`, `VALID_FONTS`, `VALID_THEMES`, `VALID_FONT_SIZES`, `VALID_MEDIA_QUALITY`, `VALID_AUTO_DOWNLOAD`, `isValidFont`, `NOTIFICATION_PREFERENCES_DEFAULTS`, `createDefaultNotificationPreferences`, `isValidDndTime`, `getDefaultUserPreference`, `getAllDefaultUserPreferences`, `createDefaultConversationPreferences`, `createDefaultCommunityPreferences`, `validatePreferenceValue`. Ne servent encore que les valeurs de conversation, de communauté et de confidentialité et la table des anciennes clés.
- `sanitize.ts` : `sanitizeRichText`, `sanitizeMongoQuery`, `hashForLogging`, `sanitizeEmail`, `sanitizeNotificationContent`, `sanitizeUserInput`.
- `message-limits.ts` : `shouldConvertToTextAttachment`, `canTranslateMessage`.
- `user-audit.service.ts` : `getAuditLogsForUser`, `getAuditLogsByAdmin`, et un bloc vide `if (process.env.NODE_ENV === 'development') { }` (l.59-60).
- `messageLiveLocation.ts` : `messageLiveLocationFromMetadata`.

### Effet

Pas d'effet pour l'utilisateur. Un développeur qui change une valeur par défaut dans `USER_PREFERENCES_DEFAULTS` ou `NOTIFICATION_PREFERENCES_DEFAULTS` croit avoir changé le produit, et les tests restent verts. Les aides de `sanitize.ts` sans appelant ajoutent du code à relire sans rien apporter.

### Correctif

1. Pour chaque nom de la liste, relancer `grep -rnw <nom> src scripts --include=*.ts | grep -v __tests__` : s'il ne reste que la déclaration (ou des usages internes à d'autres noms de la liste), supprimer.
2. Supprimer dans le même commit les blocs de test qui ne portent que sur ces noms (`src/__tests__/unit/config/user-preferences-defaults.test.ts`, `src/__tests__/unit/utils/sanitize.test.ts`, tests de `message-limits` et de `messageLiveLocation`), jamais un fichier de test entier sans l'avoir relu.
3. Ne PAS supprimer : `CONVERSATION_PREFERENCES_DEFAULTS`, `COMMUNITY_PREFERENCES_DEFAULTS`, `PRIVACY_PREFERENCES_DEFAULTS`, `PRIVACY_KEY_MAPPING`, `PRIVACY_KEY_REVERSE_MAPPING`, `LegacyPrivacyKey`, `escapeHtml`, `sanitizeURL`, `isValidNotificationType`, `isValidPriority`.
4. Finir par `tsc --noEmit` puis les tests des fichiers touchés.

### Pourquoi cette solution

Une seule source pour les valeurs par défaut au lieu de deux dont une fausse. Alternative écartée : brancher ces fonctions, dont le rôle est déjà tenu ailleurs (schémas Zod des préférences).

### Témoin à écrire

Pas de témoin de comportement : la preuve est `tsc --noEmit` vert et la suite des fichiers touchés verte après suppression.

### Risque et compatibilité

Faible. Le seul piège est un usage par nom calculé ou dans un script hors `src` : le `grep` de l'étape 1 couvre `scripts`.

**À coordonner avec** : Un constat déjà connu couvre du code mort des posts, pas ces fichiers. Aucun fichier de #26450.
