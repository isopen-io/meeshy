# Services et médias, second passage

6 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## services-medias-complet-3 · « Supprimer pour moi » sur plusieurs messages joint tous les membres de la conversation pour chaque message : 0,9 à 1,5 seconde de base

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : en partie corrigé (dafe156e359) · **Issue** : #26457

**Où** : `src/routes/user-deletions.ts:778`, `src/routes/mentions.ts:142`

**Vérifié dans le code** : services/gateway/src/routes/user-deletions.ts:778-783 : le lot se lit par identifiants, sans jointure, et l'appartenance est jugée une fois par conversation par `idsOpenedByHistory`.

**Ce qui reste** : routes/mentions.ts:142-151 (mentions d'un message) joint encore les participants dans la lecture du message.

### Preuve

user-deletions.ts:778 filtre par `conversation: { participants: { some: { userId, isActive: true } } }`, une jointure que MongoDB refait pour chaque message trouvé. Mesuré sur une base au schéma réel (db.ts : 5 000 membres, 10 000 messages, index du schéma, médiane de 7) : 1 message 18,2 ms, 50 messages 855,5 ms, 100 messages (le maximum accepté) 1 459,7 ms. Deux lectures simples pour 50 messages : 4,8 ms. La même forme sur un seul message dans GET /mentions/messages/:messageId (mentions.ts:142) : 19,6 ms → 4,5 ms.

### Effet

Sur iOS et Android, sélectionner 50 à 100 messages d'une grande conversation puis « supprimer pour moi » fait attendre une seconde ou plus et occupe la base pour tout le monde.

### Correctif

Dans src/routes/user-deletions.ts, messagesBulkDeleteForMeHandler, remplacer
```ts
        const found = await prisma.message.findMany({
          where: {
            id: { in: messageIds },
            conversation: {
              participants: {
                some: { userId, isActive: true },
              },
            },
          },
          select: { id: true, conversationId: true, createdAt: true },
        });
```
par
```ts
        const requested = await prisma.message.findMany({
          where: { id: { in: messageIds } },
          select: { id: true, conversationId: true, createdAt: true },
        });
        const memberships = await prisma.participant.findMany({
          where: { userId, isActive: true, conversationId: { in: [...new Set(requested.map((m) => m.conversationId))] } },
          select: { conversationId: true },
        });
        const memberOf = new Set(memberships.map((m) => m.conversationId));
        const found = requested.filter((m) => memberOf.has(m.conversationId));
```
La suite (idsOpenedByHistory, refus 403 si la liste est vide) ne change pas.

Optionnel, même lot, src/routes/mentions.ts:142 : lire `message.findFirst({ where: { id: messageId, deletedAt: null } })`, répondre 404 s'il est absent, puis lire `participant.findFirst({ where: { conversationId: message.conversationId, userId, ...PARTICIPATION_VIVANTE }, select: { id: true } })` et répondre le MÊME 404 s'il est absent.

### Pourquoi cette solution

Le coût passe d'une jointure par message à deux lectures, quel que soit le lot. L'index Participant(userId, isActive) existe déjà dans schema.prisma. Même règle d'accès, mêmes réponses. Écarté : ajouter un index, puisque c'est la forme de la requête qui coûte.

### Témoin à écrire

src/__tests__/unit/routes/user-deletions-routes.test.ts : pour un lot de deux messages de deux conversations dont une seule est la mienne, asserter que `message.findMany` reçoit un `where` SANS clé `conversation`, que `participant.findMany` est appelé une fois, et que seul le message de ma conversation est masqué. Rouge avant : le `where` contient `conversation`.

### Risque et compatibilité

Faible. J'ai lancé les suites existantes contre le code corrigé : trois tests tombent uniquement parce que leur faux Prisma n'a pas `participant.findMany` (« bulk delete-for-me (messages) » dans user-deletions-v1-migration, et deux tests « le lot … » dans user-deletions-broadcast). Ajouter ce double, sans toucher aux assertions.

### Correction apportée par la contre-vérification

Borner la nouvelle lecture : participant.findMany({ where: { userId, ...PARTICIPATION_VIVANTE, conversationId: { in: conversationIds } }, select: { conversationId: true }, take: 200 }). Le lot est plafonné à 100 messages, donc à 100 conversations. Si l'on préfère ne rien resserrer dans ce lot, garder `isActive: true`, mais PARTICIPATION_VIVANTE est la règle employée par les autres portes. Ajouter participant.findMany aux trois doubles Prisma cités par le constat. Pour mentions.ts:142, la forme en deux lectures avec le même 404 est bonne.

---

## services-medias-complet-4 · Ouvrir la liste des réactions d'un message charge la fiche complète de tous les membres de la conversation

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (8c6d5f8cd13) · **Issue** : #26455

**Où** : `src/routes/reactions.ts:497`, `src/routes/reactions.ts:525`, `src/routes/reactions.ts:537`, `src/routes/reactions.ts:564`

**Vérifié dans le code** : services/gateway/src/routes/reactions.ts:500-503 : la route ne demande plus que la ligne de l'appelant (`callerParticipantWhere`, un seul champ, `take: 1`), et la seconde lecture de la même personne a disparu.

### Preuve

GET /reactions/:messageId lit le message avec `conversation: { include: { participants: { where: ADMITTED_FILE_READER_WHERE } } }`, sans borne ni sélection de champs, seulement pour faire `.some(m => m.userId === userId)`. Il relit ensuite la même personne par `participant.findFirst`. Mesuré (db.ts, 5 000 membres, index du schéma, médiane de 7) : 197,8 ms et 3 926 Ko lus → 4,2 ms et 1 Ko en ne demandant que la ligne de l'appelant.

### Effet

La route sert le web, iOS et Android à chaque ouverture du détail des réactions. Dans une conversation de 5 000 membres, chaque ouverture lit 4 Mo et prend 200 ms ; quelques lecteurs simultanés suffisent à ralentir la passerelle entière.

### Correctif

Dans src/routes/reactions.ts, gestionnaire de GET /reactions/:messageId :

1) Imports : remplacer les deux lignes qui importent ADMITTED_FILE_READER_WHERE et PARTICIPATION_VIVANTE (ces noms ne servent plus dans ce fichier) par
```ts
import { callerParticipantWhere } from './conversations/utils/access-control.js';
```
2) Supprimer les trois constantes `userId`, `anonymousParticipantId` et `isAnonymous` de ce gestionnaire (tsc les signale inutilisées).
3) Dans `prisma.message.findUnique`, remplacer `conversation: { include: { participants: { where: ADMITTED_FILE_READER_WHERE } } }` par
```ts
          conversation: {
            select: {
              participants: { where: callerParticipantWhere(authRequest.authContext), select: { id: true }, take: 1 }
            }
          }
```
4) Remplacer tout le bloc `if (!isAnonymous) { ... } else { ... }` par
```ts
      const callerParticipant = message.conversation.participants[0];
      if (!callerParticipant) {
        return sendForbidden(reply, 'Access denied to this conversation');
      }
```
5) Remplacer `let currentParticipantId = ...` et le `if` qui le suit par
```ts
      const currentParticipantId = callerParticipant.id;
```
Ne PAS écrire `{ id: anonymousParticipantId }` à la main : si la valeur est absente, Prisma ignore le filtre et admet tout le monde. callerParticipantWhere refuse dans ce cas.

### Pourquoi cette solution

La base ne rend que la réponse à la question posée : cette personne est-elle admise ? 47 fois plus rapide, 4 000 fois moins de données, une requête de moins. La loi d'admission (actif et jamais banni) reste la même, portée par la fonction partagée. Le code corrigé passe tsc.

### Témoin à écrire

src/__tests__/unit/routes/reactions-get-admission.test.ts : asserter que `findUnique` reçoit un `where` de participants qui contient l'identité de l'appelant ET la loi partagée, avec `take: 1`. Rouge avant : le `where` ne nomme pas l'appelant.

### Risque et compatibilité

Faible. Suites existantes lancées contre le code corrigé : quatre tests à adapter. Trois dans reactions-routes.test.ts (les deux 403, et « resolves currentParticipantId from DB »), dont le faux Prisma rend des participants sans appliquer le filtre : lui faire rendre une liste vide pour un non-membre. Un dans reactions-get-admission.test.ts, qui compare le `where` exact.

---

## services-medias-complet-5 · Une invitation par e-mail qui n'est jamais partie est annoncée comme envoyée, et une relance ratée consomme un des trois essais et 72 heures

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (948e78a6637) · **Issue** : #26474

**Où** : `src/routes/invitations.ts:105`, `src/routes/invitations.ts:119`, `src/routes/invitations-sent.ts:37`, `src/routes/invitations-sent.ts:121`, `src/services/EmailService.ts:348`

**Vérifié dans le code** : services/gateway/src/routes/invitations.ts:105-117 : un e-mail non parti retire l'invitation et son jeton et rend 503, avant les points d'engagement ; routes/invitations-sent.ts:133-136 : la relance ratée rend l'essai et répond 503.

### Preuve

EmailService.sendEmail ne lève jamais : il rend `{ success: false, error }` quand aucun fournisseur n'a pris le message. Les deux routes ignorent ce résultat, et le type `Promise<unknown>` (invitations-sent.ts:37) le cache au compilateur. Exécuté avec les vraies routes et le vrai EmailService sans fournisseur (invitation.ts) : le service rend `{"success":false,"error":"No email providers configured"}`, mais POST /invitations/email répond 201 avec `sentAt`, et la relance répond 200 avec `resendCount:1, resendsLeft:2, canResend:false`, la base gardant resendCount = 1. Le `claim.release()` prévu pour ce cas est dans un `catch` qui ne s'exécute jamais. Les tests existants ne simulent qu'un envoi qui LÈVE, ce que le vrai service ne fait pas.

### Effet

Pendant une panne du fournisseur d'e-mails, la personne lit « invitation envoyée » alors que son ami n'a rien reçu. Elle gagne même les points d'engagement prévus pour un e-mail parti. Si elle relance, elle perd un essai sur trois et attend 72 heures. Le même silence touche tout refus du service pour une adresse non vérifiée.

### Correctif

1) src/routes/invitations-sent.ts, ligne 37, remplacer le type et ajouter la fonction partagée :
```ts
type InvitationMailer = { sendInvitationEmail: (data: InvitationEmailData) => Promise<{ readonly success: boolean } | undefined> };

/** `EmailService` ne lève pas : il répond `{ success: false }` quand aucun fournisseur n'a pris l'e-mail. */
export async function invitationEmailLeft(mailer: InvitationMailer, data: InvitationEmailData): Promise<boolean> {
  const result = await mailer.sendInvitationEmail(data);
  return !result || result.success !== false;
}
```
2) Dans resendHandler, remplacer `await mailer.sendInvitationEmail({` par `const left = await invitationEmailLeft(mailer, {` et, juste après la fermeture `});` de cet appel, encore DANS le `try` :
```ts
      if (!left) {
        await claim.release();
        return sendError(reply, 503, 'Envoi d\'e-mail indisponible', { code: 'EMAIL_UNAVAILABLE' });
      }
```
3) src/routes/invitations.ts : importer `invitationEmailLeft` depuis './invitations-sent' (à côté de invitationMailerOf) ; garder la ligne créée, `const invitation = await fastify.prisma.emailInvitation.create({` ; remplacer `await emailService.sendInvitationEmail({` par `const left = await invitationEmailLeft(emailService, {` ; et juste après cet appel, AVANT le crédit d'engagement :
```ts
      if (!left) {
        await fastify.prisma.emailInvitation.delete({ where: { id: invitation.id } });
        await fastify.prisma.affiliateToken.delete({ where: { id: affiliateToken.id } });
        return sendError(reply, 503, "L'envoi d'e-mails est indisponible", { code: 'EMAIL_SERVICE_UNAVAILABLE' });
      }
```

### Pourquoi cette solution

iOS et Android savent déjà afficher 503 EMAIL_SERVICE_UNAVAILABLE (EmailInvitationRefusal des deux côtés) : aucun client à changer. Après correctif, le même script rend 503 sur les deux routes, resendCount reste à 0, et l'invitation comme son jeton sont retirés. Écarté : faire lever EmailService partout, ce qui changerait une vingtaine d'appelants et croiserait la PR #26450.

### Témoin à écrire

src/__tests__/unit/routes/invitations-routes.test.ts et invitations-sent-list-resend.test.ts : `sendInvitationEmail: jest.fn().mockResolvedValue({ success: false, error: 'All providers failed' })`, puis attendre 503, aucun appel d'engagement, et `resendCount` revenu à 0 après la relance. Rouge avant : 201 et 200.

### Risque et compatibilité

Très faible. Les suites d'invitation existantes restent vertes contre le code corrigé, y compris celles dont le double rend `undefined`. D'autres appelants d'EmailService ignorent aussi le résultat (mot de passe oublié, changement d'e-mail, suppression de compte) : à relire dans une issue séparée, je ne les ai pas prouvés.

---

## services-medias-complet-7 · Deux premières lectures simultanées du code de parrainage rendent deux codes différents, dont un ne mène à personne

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/ReferralCodeService.ts:41`, `src/services/ReferralCodeService.ts:52`, `src/routes/users/referral-code.ts:48`

**Vérifié dans le code** : services/gateway/src/services/ReferralCodeService.ts:52-56 : le code est toujours écrit par un `user.update` sans condition, donc le second écrivain écrase le premier.

### Preuve

`ensureReferralCode` lit le code, en génère un s'il manque, puis écrit SANS condition : le second écrivain écrase le premier. Mesuré avec la vraie fonction sur MongoDB (ref3.ts, 30 comptes neufs, deux appels simultanés) : 30 paires de codes différents sur 30, et 30 codes rendus qui ne désignent plus aucun compte. Avec le correctif : 0 et 0.

### Effet

Une application qui demande le code deux fois à l'ouverture (écran et widget, ou deux appareils) peut afficher et faire partager un code mort. Les amis invités avec lui ne sont rattachés à personne, et rien ne le signale.

### Correctif

Dans src/services/ReferralCodeService.ts, remplacer `update` dans le type ReferralCodePrisma par
```ts
    updateMany: (args: {
      where: { id: string; OR: [{ referralCode: null }, { referralCode: { isSet: false } }] };
      data: { referralCode: string };
    }) => Promise<{ count: number }>;
```
Puis remplacer la fin de la fonction (`const updated = await prisma.user.update(...)` et `return updated.referralCode ?? code;`) par
```ts
  await prisma.user.updateMany({
    where: { id: userId, OR: [{ referralCode: null }, { referralCode: { isSet: false } }] },
    data: { referralCode: code },
  });
  const stored = await prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
  if (!stored?.referralCode) throw new Error(`ensureReferralCode: code not stored (${userId})`);
  return stored.referralCode;
```
Les deux branches du OR sont nécessaires : un compte ancien n'a pas du tout le champ.

### Pourquoi cette solution

La base décide seule du gagnant, et chacun rend ce qui est réellement enregistré. Une lecture de plus, une seule fois dans la vie du compte. Écarté : un verrou Redis, plus lourd et dépendant d'un service en plus.

### Témoin à écrire

src/__tests__/unit/services/ReferralCodeService.test.ts : un faux Prisma en mémoire dont `updateMany` n'écrit que si le code est vide ; `Promise.all([ensureReferralCode(p, id), ensureReferralCode(p, id)])` doit rendre deux fois le même code, égal à celui en mémoire. Rouge avant : deux codes différents.

### Risque et compatibilité

Faible. Cinq tests existants comptent les appels à `user.update` (trois dans ReferralCodeService.test.ts, deux dans users/referral-code.test.ts) : remplacer par `updateMany` et rendre le code au second `findUnique`.

---

## services-medias-complet-9 · Un lien d'invitation que son auteur prolonge pendant le ménage des liens expirés est quand même fermé, et ses invités sont expulsés

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26473

**Où** : `src/services/ExpiredShareLinksCleanupService.ts:380`, `src/services/ExpiredShareLinksCleanupService.ts:401`, `src/services/ExpiredShareLinksCleanupService.ts:414`, `src/routes/links/management.ts:332`

**Vérifié dans le code** : services/gateway/src/services/ExpiredShareLinksCleanupService.ts:414-417 : le lien est fermé par son seul identifiant, sans revérifier sa date, après la révocation de ses invités.

### Preuve

La passe lit jusqu'à 200 liens expirés, puis les traite un par un et termine par `update({ where: { id: link.id }, data: { isActive: false } })`, sans revérifier la date. Exécuté avec le vrai service et une base simulée (link.ts) : l'auteur prolonge le lien B de 30 jours pendant le traitement du lien A ; résultat : lien B `isActive=false`, invité expulsé. Avec le correctif : lien B actif, invité présent.

### Effet

L'auteur voit « prolongé de 30 jours », mais le lien est mort et ses invités sont sortis de la conversation. La fenêtre dure tout le traitement du lot, donc plusieurs secondes quand des liens ont beaucoup d'invités.

### Correctif

Dans `revokeExpiredLinks` :
1) après `const now = this.now();` : `const expired = { isActive: true, expiresAt: { not: null, lt: now } };` et utiliser `where: expired,` dans le `findMany`.
2) au début du `try` de la boucle :
```ts
        const stillExpired = await this.prisma.conversationShareLink.count({ where: { id: link.id, ...expired } });
        if (stillExpired === 0) continue;
```
3) remplacer le `update` final et `revokedLinks += 1;` par
```ts
        const closed = await this.prisma.conversationShareLink.updateMany({
          where: { id: link.id, ...expired },
          data: { isActive: false },
        });
        revokedLinks += closed.count;
```
Garder l'ordre actuel : révoquer d'abord, fermer ensuite.

### Pourquoi cette solution

La fenêtre passe de toute la durée du lot à celle d'un seul lien, et un lien prolongé n'est plus jamais fermé. Écarté : fermer d'abord puis révoquer, qui supprimerait toute la fenêtre mais contredit une règle testée (« un lien dont la révocation échoue reste actif et repris à la passe suivante »).

### Témoin à écrire

src/services/__tests__/ExpiredShareLinksCleanupService.test.ts : deux liens expirés ; pendant la révocation du premier, le double prolonge le second ; asserter que le second reste `isActive: true` et que son invité n'est pas révoqué. Rouge avant : les deux sont fermés.

### Risque et compatibilité

Faible. Cinq tests de cette suite utilisent un double de `update` sans `count` ni `updateMany` : leur ajouter `count` (1) et `updateMany` ({ count: 1 }). L'ordre qu'ils vérifient ne change pas.

---

## services-medias-complet-10 · L'enregistrement d'un profil vocal par fichier est documenté mais toujours refusé, et le consentement vocal ne rend jamais les dates annoncées

**Gravité** : mineur · **Effort** : S · **État au 2026-12-25** : à faire · **Issue** : #26467

**Où** : `src/routes/voice-profile.ts:226`, `src/routes/voice-profile.ts:227`, `src/routes/voice-profile.ts:425`, `src/services/VoiceProfileService.ts:225`, `src/services/VoiceProfileService.ts:390`

**Vérifié dans le code** : services/gateway/src/routes/voice-profile.ts:226-233 : l'envoi par fichier est toujours annoncé avec un corps exigé de type objet ; VoiceProfileService.ts:225 garde la branche par pièce jointe et l.392 ne rend toujours que `consentUpdated`.

### Preuve

(a) POST /voice/profile/register annonce `multipart/form-data` et porte environ 50 lignes pour le lire, mais son schéma exige `body: { type: 'object' }` alors que le module multipart ne remplit pas `body`. Reproduit sur un Fastify réglé pareil (multipart.ts) : 400 FST_ERR_VALIDATION « body must be object » avec le schéma, 200 sans. (b) `resolveAudioInput` sait partir d'une pièce jointe, mais les deux routes exigent `audioData` : cette branche n'est jamais atteinte. (c) `updateConsent` relit les trois dates de consentement puis rend `{ consentUpdated: true }`, que le schéma de réponse 200 ne déclare pas : la réponse servie est vide (déduit du schéma, non exécuté sur la vraie route).

### Effet

Aucun client actuel n'est gêné : iOS envoie du JSON, et iOS comme Android ignorent la réponse du consentement. Mais la documentation promet un envoi par fichier qui échoue toujours, et une centaine de lignes trompent le prochain lecteur.

### Correctif

1) voice-profile.ts : retirer 'multipart/form-data' de `consumes`, la propriété `file` du schéma, les phrases qui parlent d'envoi par fichier, puis la branche `if (isMultipart) { ... } else { ... }` : il reste
```ts
    const registerRequest = request.body as RegisterProfileRequest;
```
2) VoiceProfileService.ts : supprimer « Option 2: From attachment » dans resolveAudioInput et le champ `attachmentId` de AudioInput, puis verifyAttachmentAccess et mimeTypeToFormat si tsc confirme qu'ils n'ont plus d'appelant.
3) VoiceProfileService.ts:392, remplacer `data: { consentUpdated: true }` par
```ts
        data: {
          consentUpdated: true,
          voiceRecordingConsentAt: result.voiceProfileConsentAt,
          voiceCloningEnabledAt: result.voiceCloningEnabledAt,
          ageVerificationConsentAt: result.ageVerifiedAt
        }
```
(compléter le type de retour de la même façon).
4) Régénérer le manifeste des routes et les catalogues.

### Pourquoi cette solution

On retire ce que personne ne peut appeler au lieu de le réparer sans besoin mesuré. Écarté : faire marcher l'envoi par fichier, qui ouvrirait une seconde porte à sécuriser sans demandeur.

### Témoin à écrire

Suite de voice-profile : (1) POST /voice/profile/consent doit rendre `voiceRecordingConsentAt` non nul (rouge avant : `data` vide) ; (2) la définition de /register n'annonce plus que application/json (rouge avant).

### Risque et compatibilité

Très faible : la voie retirée répond 400 aujourd'hui. Vérifier par grep qu'aucun script interne n'appelle resolveAudioInput avec attachmentId.

### Correction apportée par la contre-vérification

Ajouter `nullable: true` à voiceRecordingConsentAt dans la réponse 200 de POST /consent (les deux autres dates l'ont déjà). Rendre aussi les trois dates dans la sortie anticipée « date de naissance seule », qui renvoie { consentUpdated } et restera sinon vide une fois sérialisée. Témoin à travers Fastify, pas sur l'objet : le retrait du consentement sert `null`, jamais une chaîne vide.
