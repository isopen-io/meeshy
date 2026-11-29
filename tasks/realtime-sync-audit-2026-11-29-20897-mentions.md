# #20897, moitié MENTIONS — les sorties d'une mention, mises côte à côte

**Date** : 2026-11-29 · **Issue** : #20897 · **Décision** :
`services/gateway/decisions/2026-11-29-la-mention-demande-a-une-seule-loi-si-le-nomme-a-droit-au-texte-20897.md`

## Ce que la moitié APERÇU avait laissé

Le premier lot de #20897 a fermé `emitConversationPreviewUpdate` en UNE ligne —
le `select` de l'aperçu portait déjà les quatre colonnes de la porte. La moitié
MENTIONS restait ouverte avec une question de placement explicitement posée dans
l'issue : *un mentionné est nommé par son `User.id`, pas par une participation ;
la loi juste est peut-être « un utilisateur non admis n'est pas mentionnable »,
auprès de `validateMentionPermissions`.*

## La question de placement est tranchée par une mesure, pas par un goût

`MentionService.validateMentionPermissions` accepte, en portée `directory`
(`public`, `global`, `broadcast`), **tout compte existant**, sans aucun filtre
d'appartenance — et son commentaire assume la largeur sur place : « la validation
reste plus large que la recherche, jamais plus étroite » (#7852). Poser la porte
des liens là rejetterait toute mention de non-membre en conversation publique.

Et une ligne `Mention` créée pendant que le lien était VIVANT ne serait pas
rattrapée par une garde à la création. **C'est la charge qui fuit, donc la loi
vit où la charge se compose** — aux deux puits.

## Le relevé qui a changé la forme du lot

| garde par destinataire | notification + e-mail | `mention:created` |
|---|---|---|
| plancher d'historique (`blockedReaderKeys`) | oui | oui |
| `readership.kind === 'unknown'` ⇒ rien | oui | oui |
| auto-mention | — | oui |
| appartenance VIVANTE (#20100 bis) | oui | non — décision produit |
| demande de message en attente (#14107, #17074) | oui | **1 transport sur 4** |
| lien de partage MORT (#20896) | **non** | **non** |

Deux défauts, deux décisions produit — et la distinction n'était lisible
qu'après avoir posé le tableau. La ligne « 1 transport sur 4 » n'était pas dans
l'issue : `withoutPendingMessageRequests` décore l'argument de `MessageHandler`
et n'existe pas chez les trois routes REST d'édition.

## Ce qui est livré

- `services/messaging/mentionRecipients.ts` — la loi des destinataires NOMMÉS,
  qui juge le lien par `withoutDeadShareLinks` (#20896) et la demande en attente
  par `pendingRequestUserIds` (#17074), plus la projection qu'elle exige et la
  lecture bornée aux seuls nommés, par `scanLiveParticipants` ;
- `emitMentionCreated` — `prisma` REQUIS (le TYPE garde les quatre transports et
  tout cinquième), la loi appliquée APRÈS les gardes gratuites (plancher,
  auto-mention) pour qu'un éventail vide ne paie aucune lecture, l'enroulage de
  `MessageHandler` retiré ;
- `notifyNewlyMentioned` — une COLONNE de plus sur une lecture qu'il faisait
  déjà, `pendingRequestUserIds` remplacé par la loi partagée.

## Ce qui reste ouvert

La population que la mort d'un lien retient ici est l'INSCRIT, et seule
l'ÉCHÉANCE le retire (décision #20896 (2)) : **ce lot ferme UNE mort sur quatre
pour cette population.** Si #20908 tranche que l'inscrit suit les trois autres
morts, les deux puits en héritent sans qu'on y revienne — c'est la raison de
passer par la loi partagée plutôt que par un test d'échéance local.

La ligne « appartenance vivante » part en issue : **#20962**, qui mesure que le
régime actuel laisse le non-membre mentionné apprendre sa mention *seulement
s'il est connecté*. La ligne « compte parti », elle, n'est PAS une décision —
elle est mesurée inerte : `revokeDeletedAccountSessions` et
`deactivatedUserSessionRevoker` coupent toutes les sockets de l'utilisateur,
donc sa room personnelle est vide et la garde manquante n'y change rien. La
première rédaction de ce journal en faisait une question de produit, ce qui
était une question et pas une mesure.

Les gardes `liveMembers` et `departed` restent donc locales au puits de
notification, et un témoin gèle le régime du socket.

## Trois corrections venues des gates et du contrat, pas d'une relecture

1. **Le cliquet des lectures non bornées (#20020) a relevé le premier jet.** Il
   écrivait un `participant.findMany` à la main, avec `conversationId` scalaire
   et la clause de participation vivante : exactement le discriminant du
   balayage. La borne EXISTAIT — la liste des nommés — mais pas la sonde, ni le
   verdict de complétude. Le cliquet avait raison pour une raison qui n'était
   pas la sienne : une lecture tronquée peut faire disparaître la ligne au lien
   MORT et donc ADMETTRE. La lecture passe désormais par `scanLiveParticipants`,
   son rétrécissement sous un `AND`, et une troncature rend `null`.
2. **La loi jugeait des LIGNES pour une question qui porte sur une PERSONNE.**
   Le schéma autorise plusieurs participations d'un même `User.id` dans une
   conversation (clé unique `(conversationId, userId, sessionTokenHash)`). Le
   premier jet retenait dès qu'UNE ligne n'était pas admise, donc retirait sa
   mention à quelqu'un qui porte une appartenance pleine à côté d'une vieille
   ligne de lien échu : un fail-closed sur le chemin nominal. Les deux sens ont
   maintenant leur témoin.
3. **Le contrat « ne lève JAMAIS » ne tenait plus gratuitement.** Il tenait
   parce que l'unité était SYNCHRONE ; devenue `async` et attendue par ses
   quatre transports, une levée inattendue rejetterait la promesse DANS le `try`
   de l'appelant, et l'édition — déjà commise — repartirait au client en
   « échec ». La porte est enrobée, du côté fermé.

## Ce que l'audit adversarial a cassé

**Constat 1, BLOQUANT.** Déplacer la garde de la demande en attente vers la loi
l'a fait lire par `scanLiveParticipants`, donc sous `PARTICIPATION_VIVANTE` : la
règle n'a pas changé de prédicat, elle a changé de **population**. La garde
d'origine n'a aucune clause d'activité, et la population perdue existe par des
chemins nominaux (`delete-for-me.ts`, `leave.ts`, `participant-ban-core.ts`
écrivent `isActive: false` ; seul `messageRequests.ts` efface `messageRequestAt`,
et son `where` exige `isActive: true`). Réparé : la dimension se lit à part, sans
clause d'activité, et une lecture tombée retient tous les candidats.

**Constat 2.** « Deux puits » était faux : `mention:created` a TROIS émetteurs, et
le chemin d'ENVOI n'interroge aucune porte de lien (#20970). La table des trois
supports est re-axée sur `ENVOI | ÉDITION`.

**Constat 3.** `GET /mentions/me` sert le même texte à toutes les populations
retenues, sur une admission `isActive` NUE (#20971). Pré-existant, et c'est la
réponse à la question que ce lot pose.

**Constat 5.** Les deux polarités sont opposées — le lien ouvre un droit (admis
si UNE ligne admet), la demande est une restriction (retenu si UNE ligne la
porte) — et une seule était instruite. Écrit sur place.

Et une leçon de méthode sur mes propres témoins : le premier harnais écrit pour
réparer le constat 1 ne honorait pas `isActive` dans la branche des demandes,
donc **un seul témoin sur trois tombait** sous la mutation qui produit le défaut.
C'est l'angle mort exact des quatre harnais de `MessageHandler`, reproduit en
voulant le corriger.
