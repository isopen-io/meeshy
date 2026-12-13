/**
 * Migration 022 : poser la valeur par défaut des champs que la passerelle lit
 * sous une NÉGATION, sur les documents qui n'en portent pas la clé (#8309)
 *
 * Contexte — sur MongoDB, Prisma écarte de toute négation (`NOT`, `not`,
 * `notIn`) le document où la clé est ABSENTE (mesuré contre mongo:8 avec le
 * vrai client Prisma, 2026-10-02). Un document écrit avant que le champ n'ait
 * son défaut sortait donc en silence :
 *
 *   - Post.visibilityUserIds        NOT has  → un post EXCEPT fermé à tous les amis
 *   - CallRecording.consentedUserIds NOT has → un consentement à l'enregistrement perdu
 *   - CallRecording.requiredUserIds          → né sans défaut, comme le précédent
 *   - Message.isViewOnce            NOT true → un message absent de l'index des médias
 *   - MessageAttachment.isViewOnce  NOT true → une pièce absente de l'index des médias
 *   - Notification.isRead           NOT {isRead, type} → une notification absente de la liste
 *
 * Idempotent : ne touche que les documents où le champ est ABSENT, jamais une
 * valeur posée (une liste remplie, un `true`).
 *
 * Usage :
 *   Local   : docker exec -i meeshy-local-database mongosh < scripts/migrations/mongodb/022_backfill_fields_read_under_negation.js
 *   Prod    : ssh root@meeshy.me "docker exec -i meeshy-database mongosh" < scripts/migrations/mongodb/022_backfill_fields_read_under_negation.js
 */

// `const db = …` OMBRERAIT le global sur toute la portée du script, et son
// propre initialiseur ne pourrait pas le lire : `ReferenceError` avant la
// première écriture, donc une migration qui ne tourne jamais (#23683).
const meeshy = db.getSiblingDB("meeshy");

print("=== Migration 022 : défauts des champs lus sous une négation ===\n");

const BACKFILLS = [
  { collection: "Post", field: "visibilityUserIds", value: [] },
  { collection: "CallRecording", field: "consentedUserIds", value: [] },
  { collection: "CallRecording", field: "requiredUserIds", value: [] },
  { collection: "Message", field: "isViewOnce", value: false },
  { collection: "MessageAttachment", field: "isViewOnce", value: false },
  { collection: "Notification", field: "isRead", value: false },
  // Ajoutés par #23683, après le relevé de #23682 : deux champs lus sous une
  // négation que cette table ne couvrait pas.
  //   - GameSeason.claimedSteps : `NOT: { claimedSteps: { has: étape } }` est le
  //     compare-and-swap de la réclamation. Sans la clé, le compte vaut zéro et
  //     le service répondait « déjà réclamée » — récompense perdue POUR TOUJOURS
  //     (#23627, fermé en code par `claimStepOnAbsentList` ; ce $set retire la
  //     reprise du chemin nominal).
  //   - Report.priority : les DEUX paliers de la file de modération se ferment
  //     sur une clé absente — le prioritaire par `priority: { gte: 1 }`, l'autre
  //     par `NOT: OPEN_URGENT`. Un signalement d'avant #14110 est donc invisible
  //     pour les modérateurs, et aucune clause ne peut le nommer (`priority` est
  //     un `Int` NON optionnel, donc sans `isSet`).
  { collection: "GameSeason", field: "claimedSteps", value: [] },
  { collection: "Report", field: "priority", value: 0 },
  // Ajoutés par #23691 : `messageProtectionWhereExclusion` compare les TROIS
  // booléens de protection POSITIVEMENT (`isViewOnce: false, isBlurred: false,
  // isEncrypted: false`), et une comparaison positive n'apparie pas plus une clé
  // absente qu'une négation. Le site porte pourtant l'idiome `isSet: false` pour
  // `expiresAt`, un `DateTime?` : l'auteur savait, et les booléens ne peuvent pas
  // l'avoir (`Boolean @default(false)` NON optionnel ⇒ pas d'`isSet`). Un média
  // ordinaire écrit avant la colonne était donc introuvable dans « En commun »
  // (Fichiers et Liens), dans la recherche de pièces jointes et dans le
  // rattrapage d'historique à l'arrivée. `isViewOnce` était déjà couvert ; ses
  // deux voisins ne l'étaient pas, sur aucune des deux collections.
  { collection: "Message", field: "isBlurred", value: false },
  { collection: "Message", field: "isEncrypted", value: false },
  { collection: "MessageAttachment", field: "isBlurred", value: false },
  { collection: "MessageAttachment", field: "isEncrypted", value: false },
];

let failures = 0;
BACKFILLS.forEach(({ collection, field, value }) => {
  const missing = { [field]: { $exists: false } };
  const before = meeshy[collection].countDocuments(missing);
  const result = before === 0 ? { modifiedCount: 0 } : meeshy[collection].updateMany(missing, { $set: { [field]: value } });
  const after = meeshy[collection].countDocuments(missing);
  if (after !== 0) failures += 1;
  print(`${collection}.${field} : ${before} sans la clé, ${result.modifiedCount} complétés, ${after} restants ${after === 0 ? "(OK)" : "(ÉCHEC)"}`);
});

print(`\n=== Migration 022 terminée ${failures === 0 ? "(OK)" : `(${failures} ÉCHEC)`} ===`);
