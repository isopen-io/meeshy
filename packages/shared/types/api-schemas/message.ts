/**
 * Schémas d’API pour les messages : traductions, expéditeur anonyme, formes complète et minimale.
 *
 * Extrait de `types/api-schemas.ts` par #4635 (découpage du contrat de réponse
 * du dépôt, directive 2026-08-28). Le texte des schémas est INCHANGÉ : seule
 * leur adresse de fichier bouge. `types/api-schemas.ts` reste la FAÇADE qui les
 * ré-exporte, et aucun importeur n’a bougé.
 *
 * @module @meeshy/shared/types/api-schemas/message
 */

import { attachmentSummarySchema, bringMarkSchema, callSummarySchema, systemEventSchema } from './conversation-preview.js';
import { messageAttachmentSchema, sharedPlaceResponseSchema } from './message-attachment.js';
import { MESSAGE_STICKER_ANIMATIONS } from '../message-sticker.js';
import { participantProfileDecorSchema, userMinimalSchema } from './user.js';

// =============================================================================
// MESSAGE SCHEMAS
// =============================================================================

/**
 * Message translation schema
 */
export const messageTranslationSchema = {
  type: 'object',
  description: 'Translation of a message to a specific language',
  properties: {
    id: { type: 'string', description: 'Translation unique identifier' },
    messageId: { type: 'string', description: 'Parent message ID' },
    targetLanguage: { type: 'string', description: 'Target language code (ISO 639-1)' },
    translatedContent: { type: 'string', description: 'Translated message content' },
    translationModel: {
      type: 'string',
      enum: ['basic', 'medium', 'premium'],
      description: 'Translation model used'
    },
    confidenceScore: { type: 'number', nullable: true, description: 'Translation confidence (0-1)' },
    sourceLanguage: { type: 'string', nullable: true, description: 'Source language code' },
    cached: { type: 'boolean', nullable: true, description: 'Whether translation was from cache' },
    createdAt: { type: 'string', format: 'date-time', description: 'Translation creation timestamp' },
    updatedAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'Translation last update timestamp'
    },

    // Encryption fields for secure conversations
    isEncrypted: {
      type: 'boolean',
      nullable: true,
      description: 'Whether translation is encrypted (server/hybrid modes)'
    },
    encryptionKeyId: {
      type: 'string',
      nullable: true,
      description: 'Encryption key ID used for this translation'
    },
    encryptionIv: {
      type: 'string',
      nullable: true,
      description: 'Initialization vector for decryption'
    },
    encryptionAuthTag: {
      type: 'string',
      nullable: true,
      description: 'Authentication tag for integrity verification'
    }
  }
} as const;

/**
 * Anonymous sender info schema
 */
export const anonymousSenderSchema = {
  type: 'object',
  description: 'Anonymous participant sender information',
  properties: {
    id: { type: 'string', description: 'Participant ID' },
    username: { type: 'string', description: 'Generated anonymous username' },
    firstName: { type: 'string', description: 'Anonymous first name' },
    lastName: { type: 'string', description: 'Anonymous last name' },
    language: { type: 'string', description: 'Preferred language' },
    isMeeshyer: { type: 'boolean', description: 'Is a registered Meeshy user' }
  }
} as const;

/**
 * La RÉFÉRENCE d'un sticker (#23142, `StickerRef` de `sticker-ref.ts`) : les
 * champs de ses quatre genres, déclarés un à un — la passerelle ne la sert
 * qu'après `readStickerRef`, qui la copie champ par champ.
 */
export const stickerRefResponseSchema = {
  type: 'object',
  description: 'L’adresse du sticker (pack, bibliothèque, emoji, fournisseur) — un message qui la porte n’a aucune pièce jointe',
  properties: {
    kind: { type: 'string', description: 'pack · user · emoji · provider' },
    pack: { type: 'string' },
    rev: { type: 'integer' },
    key: { type: 'string' },
    alt: { type: 'string' },
    lang: { type: 'string' },
    slots: { type: 'object', additionalProperties: { type: 'string' } },
    id: { type: 'string' },
    provider: { type: 'string' },
    media: { type: 'string' },
    slug: { type: 'string' },
    title: { type: 'string' },
    width: { type: 'integer' },
    height: { type: 'integer' }
  }
} as const;

/**
 * Forme de RÉPONSE du sticker hissé depuis `metadata.sticker` (#4823).
 *
 * Source unique pour la même raison que `sharedPlaceResponseSchema` :
 * fast-json-stringify TRONQUE en silence tout champ qu'un schéma de réponse ne
 * déclare pas. Un `slots` déclaré sans `additionalProperties` sortirait `{}`
 * — le gabarit s'afficherait sans ses textes, sans qu'aucun témoin rougisse.
 * Toute réponse hissant `sticker` doit épandre CE schéma, en ne surchargeant
 * que `description`.
 */
export const messageStickerResponseSchema = {
  type: 'object',
  nullable: true,
  description: 'Sticker (gabarit + slots + animation, emoji, ou sticker de bibliothèque) — hissé depuis metadata.sticker, validé serveur ; null si absent',
  properties: {
    templateId: { type: 'string' },
    slots: { type: 'object', additionalProperties: { type: 'string' } },
    animation: { type: 'string', enum: [...MESSAGE_STICKER_ANIMATIONS] },
    emoji: { type: 'string' },
    stickerId: { type: 'string', description: 'Sticker de bibliothèque d’où vient l’image jointe (#7938)' },
    ref: stickerRefResponseSchema
  }
} as const;

/**
 * Message schema for API responses
 * Aligned with schema.prisma Message model
 */
export const messageSchema = {
  type: 'object',
  description: 'Chat message with translations and metadata',
  properties: {
    // Identifiers
    id: { type: 'string', description: 'Message unique identifier (MongoDB ObjectId)' },
    clientMessageId: {
      type: 'string',
      nullable: true,
      description: 'Client-generated idempotency key (cid_<uuid v4>) — optimistic-send reconciliation key. MUST be exposed so clients can match an optimistic row to its server record and avoid duplicate bubbles.'
    },
    conversationId: { type: 'string', description: 'Parent conversation ID' },
    senderId: { type: 'string', description: 'Sender participant ID' },

    // Content
    content: { type: 'string', description: 'Message content (original language)' },
    originalLanguage: { type: 'string', description: 'Original message language (ISO 639-1)' },
    messageType: {
      type: 'string',
      enum: ['text', 'image', 'file', 'audio', 'video', 'location', 'system', 'sticker'],
      description: 'Type of message — `sticker` : une référence de sticker, aucune pièce jointe (#23142)'
    },
    messageSource: {
      type: 'string',
      enum: ['user', 'system', 'ads', 'app', 'agent', 'authority'],
      description: 'Source/origin of the message'
    },
    // #21177 — how the TEXT was born; null = unknown (history, old client) ⇒ no marker.
    origin: {
      type: 'string',
      nullable: true,
      description: 'captured | typed | pasted | imported | forwarded ; null = unknown'
    },
    metadata: {
      type: 'object',
      nullable: true,
      // `additionalProperties: true` — sans lui, fast-json-stringify strippe
      // SILENCIEUSEMENT le contenu de metadata à la sérialisation de la
      // réponse (même piège que le schéma inline de `GET /messages/:messageId`
      // et que `messageMinimalSchema`). Les routes construisent bien
      // `metadata: message.metadata`, mais le client ne recevait rien : la
      // bulle système d'appel restait bloquée sur `kind: 'call-live'`
      // ("Appel en cours / Toucher pour rejoindre") pour toujours, la
      // transition vers `kind: 'call'` (édition du MÊME message côté gateway)
      // n'atteignant jamais l'app.
      additionalProperties: true,
      description: 'Structured per-type payload (call-summary facts, postReplyTo, location…) — forme libre'
    },

    // State
    isEdited: { type: 'boolean', description: 'Message has been edited' },
    editedAt: { type: 'string', format: 'date-time', nullable: true, description: 'Edit timestamp' },
    editedById: { type: 'string', nullable: true, description: '#11375 — the third-party (platform moderator) editor of the last version, as served to THIS reader: his User.id for ADMIN/BIGBOSS and himself, the mark "moderator" otherwise; null when the author did' },
    editedByRole: { type: 'string', nullable: true, description: '#11375 — that moderator\'s global role at edit time, served only with his identity; null otherwise' },
    deletedAt: { type: 'string', format: 'date-time', nullable: true, description: 'Deletion timestamp (null = not deleted)' },

    // Reply & Forward
    replyToId: { type: 'string', nullable: true, description: 'ID of message being replied to' },
    postReplyTo: {
      type: 'object',
      nullable: true,
      description: 'Snapshot figé du post cité (status/story/reel/post) — mood emoji, contenu, date, vignette, compteurs like/commentaire/partage — capturé au moment de la réponse et stocké dans metadata.postReplyTo. Survit à l\'expiration du post. null seulement pour un message legacy dont le post a été supprimé avant le snapshot.',
      properties: {
        id: { type: 'string' },
        // STATUS | STORY | POST | REEL — pilote le rendu (mood vs story) côté client.
        type: { type: 'string', nullable: true },
        reactionCount: { type: 'integer' },
        commentCount: { type: 'integer' },
        shareCount: { type: 'integer' },
        createdAt: { type: 'string', format: 'date-time' },
        thumbnailUrl: { type: 'string', nullable: true },
        previewText: { type: 'string' },
        // Non-null ⇒ mood/statut : citation dédiée emoji + contenu + date.
        moodEmoji: { type: 'string', nullable: true },
        // Auteur figé par `buildPostReplyTo` (2026-08-10), décodé par iOS
        // (`APIPostReplyTarget.authorName`) : sans déclaration,
        // fast-json-stringify les retirait en silence.
        authorId: { type: 'string', nullable: true },
        authorName: { type: 'string', nullable: true },
        // #7950 — la story citée a été SUPPRIMÉE par son auteur (même nom que
        // `replyTo.deletedAt`, #7927) : la passerelle a vidé tout ce qui décrit
        // son contenu (aperçu, vignette, emoji, compteurs), et le client rend
        // « Story indisponible », non tapable. Absent ⇒ disponible — une story
        // seulement EXPIRÉE garde son instantané (`servedPostReply.ts`).
        deletedAt: { type: 'string', format: 'date-time', nullable: true }
      }
    },
    location: {
      ...sharedPlaceResponseSchema,
      description: 'Lieu partagé (position figée + POI enrichi) — hissé depuis metadata.location. Validé serveur (parseSharedPlace) ; null si le message ne porte aucun lieu.'
    },
    sticker: {
      ...messageStickerResponseSchema,
      description: 'Sticker du message — hissé depuis metadata.sticker. Validé serveur (parseMessageSticker) ; null si le message n’en porte aucun.'
    },
    replyTo: {
      type: 'object',
      nullable: true,
      description: 'Nested reply-to message details (when include_replies=true)',
      properties: {
        id: { type: 'string' },
        content: { type: 'string' },
        originalLanguage: { type: 'string' },
        createdAt: { type: 'string', format: 'date-time' },
        senderId: { type: 'string', nullable: true },
        validatedMentions: { type: 'array', items: { type: 'string' } },
        // #4945 — la citation descend le Prisme au chargement comme en direct :
        // la route projette `replyTo.translations` (même tableau que la racine)
        // et, sans cette déclaration, fast-json-stringify la strippait en
        // silence — le select et le mapping étaient justes, le fil restait vide.
        translations: {
          type: 'array',
          nullable: true,
          items: messageTranslationSchema,
          description: 'Traductions du message cité (absentes quand il est protégé)'
        },
        // La protection du message CITÉ, au niveau MESSAGE — jumelle de celle
        // que la copie inline déclare déjà sur ses `attachments`
        // (`reply-attachment-protection-contract`). Le défaut est le même une
        // couche plus haut : sans ces champs, un client rend le texte d'un
        // message à VUE UNIQUE dès qu'on lui répond, la protection contournée
        // par une réponse. Mêmes formes que le schéma racine, pour qu'un client
        // typé sur la racine lise la même chose ici.
        expiresAt: { type: 'string', format: 'date-time', nullable: true },
        ephemeralDuration: { type: 'integer', nullable: true },
        isViewOnce: { type: 'boolean' },
        isBlurred: { type: 'boolean' },
        effectFlags: { type: 'number' },
        isEncrypted: { type: 'boolean' },
        encryptionMode: { type: 'string', nullable: true },
        // #7927 — un message cité SUPPRIMÉ : son texte est vidé par
        // `servedQuotedMessage`, et ce champ dit au client de rendre
        // « Message supprimé » plutôt qu'une citation vide.
        deletedAt: { type: 'string', format: 'date-time', nullable: true },
        // #6164 — la PIÈCE NOMMÉE que cette réponse vise, quand elle en vise
        // une : l'instantané FIGÉ gravé dans `metadata.attachmentReplyTo` du
        // message QUI CITE (arbitrage porteur du 2026-09-12, #6123 voie C —
        // aucune colonne, `Message.metadata Json?` existe déjà).
        //
        // DEUX champs, et deux seulement — l'ancre du saut et la NATURE du
        // média. Tout ce qui DÉCRIT la pièce (sa vignette, son nom, son poids,
        // sa durée, sa transcription) se relit à chaque service sur
        // `attachments` ci-dessous, pièce par pièce, et y est retenu par
        // `mediaMayTravel` : figer l'un d'eux ici survivrait à une protection
        // posée APRÈS la réponse et à la suppression de la pièce. La liste
        // complète de ce qui est révocable vit avec la forme, dans
        // `services/messaging/attachmentReplySnapshot.ts`.
        //
        // Sans cette déclaration, fast-json-stringify strippe le champ EN
        // SILENCE — c'est arrivé à `replyTo.translations` (#4945) : sélectionner
        // juste et mapper juste ne suffit pas, le fil reste vide sans erreur.
        // #9915 — le nombre TOTAL de tuiles (photos et vidéos) du message
        // cité : `attachments` n'en sert que quatre. Optionnel : absent, le
        // client compte les pièces servies. Jamais pour un message protégé.
        visualAttachmentCount: {
          type: 'integer',
          nullable: true,
          description: 'Nombre total de photos et vidéos du message cité (les pièces servies sont plafonnées à quatre)'
        },
        // #17441 — la métadonnée d'un avis CITÉ (appel, arrivée, départ
        // annoncé) : le client le dit dans la langue de SON lecteur. Une carte
        // ouverte DÉCLARÉE (`additionalProperties`), jamais un objet nu, que
        // fast-json-stringify viderait.
        notice: {
          type: 'object',
          nullable: true,
          additionalProperties: true,
          description: 'Métadonnée de l’avis cité (appel, arrivée, départ annoncé) — absente pour tout autre message.'
        },
        bring: bringMarkSchema,
        attachmentReplyTo: {
          type: 'object',
          nullable: true,
          description: 'Pièce jointe NOMMÉE par la réponse (instantané figé) — ancre du saut et nature du média. Absent ⇒ la réponse vise le message entier, et le client retombe sur son média représentatif.',
          properties: {
            attachmentId: { type: 'string' },
            kind: { type: 'string', enum: ['image', 'video', 'audio', 'location', 'file'] }
          }
        },
        sender: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string' },
            userId: { type: 'string', nullable: true },
            username: { type: 'string' },
            displayName: { type: 'string' },
            avatar: { type: 'string', nullable: true },
            // Même discriminant que sur `messageSchema.sender` : une citation
            // d'un auteur sans compte doit le dire aussi, sinon le marqueur
            // disparaît dès qu'on cite quelqu'un.
            type: { type: 'string', enum: ['user', 'anonymous', 'bot'] }
          }
        },
        anonymousSender: {
          type: 'object',
          nullable: true,
          properties: {
            id: { type: 'string' },
            username: { type: 'string' },
            firstName: { type: 'string' },
            lastName: { type: 'string' }
          }
        },
        attachments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              fileName: { type: 'string' },
              originalName: { type: 'string' },
              mimeType: { type: 'string' },
              fileSize: { type: 'number' },
              fileUrl: { type: 'string' },
              thumbnailUrl: { type: 'string', nullable: true },
              width: { type: 'number', nullable: true },
              height: { type: 'number', nullable: true },
              duration: { type: 'number', nullable: true },
              // La protection du média cité, DÉCLARÉE ici sous peine d'être
              // retirée. `attachmentFullSelect` la rend depuis toujours, mais
              // cette copie inline est plus pauvre que `messageAttachmentSchema`
              // (qui, lui, les déclare) : fast-json-stringify les strippait du
              // seul chemin REST. Côté client l'absence n'est pas un champ
              // manquant mais une INVERSION — `declaredProtection` rend `nil`
              // quand les deux sont absents, un silence que la citation lit
              // comme « rien à protéger », et la vignette d'un média à vue
              // unique s'affichait entière après un rechargement pendant que
              // le même message reçu par socket restait masqué.
              isViewOnce: { type: 'boolean' },
              isBlurred: { type: 'boolean' },
              effectFlags: { type: 'number', nullable: true, description: 'Bitfield d’effets de la pièce citée (vue unique / flou)' },
              // #6122 — ce qu'un vocal cité DIT, et sa piste, dans la langue du
              // lecteur. Forme réduite de `messageAttachmentSchema` : une citation
              // ne rend ni segments ni analyse, et quatre pièces par message les
              // paieraient. Retirées par `servedQuotedAttachments` sous protection.
              transcription: {
                type: 'object',
                nullable: true,
                properties: {
                  type: { type: 'string' },
                  text: { type: 'string' },
                  language: { type: 'string' },
                  confidence: { type: 'number' },
                  source: { type: 'string' },
                  durationMs: { type: 'number', nullable: true }
                }
              },
              translations: {
                type: 'object',
                nullable: true,
                description: 'Pistes traduites de la pièce citée — Map: langue → piste (filtrée par `?languages=`)',
                additionalProperties: {
                  type: 'object',
                  properties: {
                    type: { type: 'string' },
                    transcription: { type: 'string' },
                    url: { type: 'string', nullable: true },
                    durationMs: { type: 'number', nullable: true },
                    format: { type: 'string', nullable: true },
                    cloned: { type: 'boolean', nullable: true },
                    createdAt: { type: 'string', format: 'date-time' }
                  }
                }
              }
            }
          }
        },
        _count: {
          type: 'object',
          nullable: true,
          properties: {
            reactions: { type: 'number' }
          }
        }
      }
    },
    forwardedFromId: { type: 'string', nullable: true, description: 'Original message ID if forwarded' },
    forwardedFromConversationId: { type: 'string', nullable: true, description: 'Original conversation ID if forwarded' },
    // Les deux objets IMBRIQUÉS de l'aperçu de transfert. `GET
    // /conversations/:id/messages` les construit (deux requêtes Prisma par
    // page) ; sans déclaration ici, fast-json-stringify les strippait en
    // silence — la bulle transférée arrivait sans auteur d'origine, sans
    // vignette et sans nom de conversation source, exactement comme
    // `metadata` plus haut. Toute évolution de la forme construite par la
    // route doit se refléter ici, sinon le champ neuf disparaît sans signal.
    forwardedFrom: {
      type: 'object',
      nullable: true,
      description: 'Message d’ORIGINE d’un transfert — expéditeur résolu, première pièce jointe (chip), lieu partagé. null quand la source a été purgée.',
      properties: {
        id: { type: 'string' },
        content: { type: 'string', nullable: true },
        messageType: { type: 'string', nullable: true },
        createdAt: { type: 'string', format: 'date-time' },
        sender: {
          type: 'object',
          nullable: true,
          description: 'Expéditeur d’origine, résolu (displayName / avatar / username hissés du User quand le participant n’en porte pas)',
          properties: {
            id: { type: 'string' },
            userId: { type: 'string', nullable: true },
            username: { type: 'string', nullable: true },
            displayName: { type: 'string', nullable: true },
            avatar: { type: 'string', nullable: true }
          }
        },
        attachments: {
          type: 'array',
          nullable: true,
          description: 'Première pièce jointe de l’origine (attachmentForwardPreviewSelect, take: 1) — la vignette du transfert de média',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              mimeType: { type: 'string' },
              thumbnailUrl: { type: 'string', nullable: true },
              fileUrl: { type: 'string', nullable: true }
            }
          }
        },
        location: {
          ...sharedPlaceResponseSchema,
          description: 'Lieu du message TRANSFÉRÉ (Lot 2) — hissé de son propre metadata.location, jamais celui du porteur'
        },
        sticker: {
          ...messageStickerResponseSchema,
          description: 'Sticker du message TRANSFÉRÉ — hissé de son propre metadata.sticker, jamais celui du porteur'
        }
      }
    },
    forwardedFromConversation: {
      type: 'object',
      nullable: true,
      description: 'Conversation SOURCE du transfert (« Transféré de … ») — absente quand la provenance n’a pas été transmise ou n’existe plus',
      properties: {
        id: { type: 'string' },
        title: { type: 'string', nullable: true },
        identifier: { type: 'string', nullable: true },
        type: { type: 'string', nullable: true },
        avatar: { type: 'string', nullable: true }
      }
    },

    // Expiration & View-once
    expiresAt: { type: 'string', format: 'date-time', nullable: true, description: 'Échéance SERVIE À CE LECTEUR pour un éphémère (#7451) : D(lecteur) pour un destinataire, la plus tardive des D connues pour l\'expéditeur, null tant que rien n\'a démarré. Pour un non-éphémère, la grâce de vue unique.' },
    ephemeralDuration: { type: 'integer', nullable: true, description: 'Durée d\'un éphémère, en secondes. Le décompte part de la RÉCEPTION de chaque destinataire (#7451).' },
    isViewOnce: { type: 'boolean', description: 'View-once message (disappears after view)' },
    viewOnceCount: { type: 'number', description: 'Vue unique (#7578) : destinataires ACTIFS (auteur exclu) qui l\'ont ouverte' },
    consumedByMe: { type: 'boolean', description: 'Vue unique (#7578) : CE lecteur l\'a déjà ouverte (auteur compris). Vrai ⇒ ni texte, ni traduction, ni pièce jointe ne sont servis ; la bulle reste « ouverte »' },
    isFullyConsumed: { type: 'boolean', description: 'Vue unique (#7578) : tous les destinataires actifs l\'ont ouverte — la purge du contenu est programmée ou faite. Ne retire JAMAIS la bulle' },
    isBlurred: { type: 'boolean', description: 'Content blurred until tap to reveal' },
    // Bitfield des effets, recomposé serveur (`MessageProcessor.saveMessage`)
    // depuis isBlurred / expiresAt / isViewOnce. La route l'émet déjà au
    // niveau message ; non déclaré, il ne franchissait pas le sérialiseur —
    // les clients qui lisent le bitfield plutôt que les trois colonnes
    // rendaient donc une copie transférée comme un message ordinaire.
    effectFlags: { type: 'number', description: 'Bitfield for message effects (blurred / ephemeral / view-once)' },

    // Pinning
    pinnedAt: {
      type: 'string',
      format: 'date-time',
      nullable: true,
      description: 'Date when message was pinned (null = not pinned)'
    },
    pinnedBy: {
      type: 'string',
      nullable: true,
      description: 'User ID who pinned the message'
    },

    // Delivery Status
    deliveredCount: { type: 'number', description: 'Number of recipients who received the message' },
    readCount: { type: 'number', description: 'Number of recipients who read the message' },
    recipientCount: { type: 'number', description: 'Number of active recipients (participants excluding the sender) — all-or-nothing denominator' },
    deliveredToAllAt: { type: 'string', format: 'date-time', nullable: true, description: 'Delivered to all timestamp' },
    readByAllAt: { type: 'string', format: 'date-time', nullable: true, description: 'Read by all timestamp' },

    // Reactions
    reactionSummary: {
      type: 'object',
      nullable: true,
      description: 'Reaction counts by emoji (e.g., {"❤️": 5, "👍": 3})',
      additionalProperties: { type: 'number' }
    },
    reactionCount: {
      type: 'number',
      description: 'Total number of reactions on this message',
      default: 0
    },
    currentUserReactions: {
      type: 'array',
      items: { type: 'string' },
      description: "Emojis the READER has put on this message (#7936) — resolved per page in one query, never another participant's"
    },

    // Mentions
    validatedMentions: {
      type: 'array',
      items: { type: 'string' },
      nullable: true,
      description: 'Array of validated user IDs mentioned in message'
    },

    // Encryption
    //
    // `encryptionMode` était annoté ici « only on Conversation ». C'est FAUX :
    // `schema.prisma` le porte sur `Message` aussi (« Encryption mode: e2ee,
    // server, hybrid »), deux routes le CHARGENT (`conversations/messages.ts`
    // pour la liste, `messages.ts` pour le détail) et le SDK iOS le DÉCLARE sur
    // son message (`APIMessage.encryptionMode`, décodé). Il manquait ici, et
    // seulement ici — mesuré au sérialiseur sur la charge utile de la liste :
    //
    //   in  : { …, isEncrypted: true, encryptionMode: 'e2ee', encryptedContent }
    //   out : { …, isEncrypted: true,                         encryptedContent }
    //
    // Un client E2EE recevait donc `isEncrypted: true` et le chiffré, sans
    // jamais savoir SOUS QUEL RÉGIME déchiffrer. C'est le même défaut que le
    // R5 des pièces jointes, une couche plus haut : `messageAttachmentSchema`
    // a gagné son enveloppe E2EE et un cliquet
    // (`attachmentIncludes.test.ts`), le MESSAGE porteur ne l'avait pas.
    isEncrypted: { type: 'boolean', description: 'Message is encrypted' },
    encryptionMode: {
      type: 'string',
      nullable: true,
      description: 'Encryption mode of this message: e2ee, server, hybrid (null = not encrypted)'
    },
    encryptedContent: {
      type: 'string',
      nullable: true,
      description: 'Base64 encoded ciphertext for E2EE messages'
    },
    encryptionMetadata: {
      type: 'object',
      nullable: true,
      description: 'Encryption metadata (IV, auth tag, key version)',
      additionalProperties: true
    },
    e2eeUpgradeRequired: {
      type: 'boolean',
      description: 'True when the message is end-to-end encrypted: a client without libsignal (#3706) cannot read it and shows an update prompt instead of an empty bubble'
    },

    // View-once limit
    maxViewOnceCount: {
      type: 'number',
      nullable: true,
      description: 'Vue unique (#7578) : destinataires ACTIFS (auteur exclu) — le dénominateur. viewOnceCount ≥ maxViewOnceCount ⇔ tous l\'ont ouverte'
    },

    // Timestamps
    createdAt: { type: 'string', format: 'date-time', description: 'Message creation timestamp' },
    updatedAt: { type: 'string', format: 'date-time', nullable: true, description: 'Last update timestamp' },
    timestamp: { type: 'string', format: 'date-time', description: 'Alias for createdAt' },

    // Sender info (populated)
    // Le contour ÉQUIPÉ de l'auteur (#10713) voyage avec lui : un auteur hors
    // des participants chargés (groupe de plus de 100 membres) a le sien dans
    // la bulle. Additif — absent sans contour ou sans compte.
    sender: {
      ...userMinimalSchema,
      properties: { ...userMinimalSchema.properties, profileDecor: participantProfileDecorSchema },
      nullable: true,
      description: 'Sender user info',
    },
    anonymousSender: { ...anonymousSenderSchema, nullable: true, description: 'Anonymous sender info' },

    // Translations
    translations: {
      type: 'array',
      items: messageTranslationSchema,
      description: 'Available translations'
    },
    availableLanguages: {
      type: 'array',
      items: { type: 'string' },
      description: 'Served only on a window read with `?languages=`: every language with a usable stored translation, before the filter, sorted, original language excluded. Absent otherwise.'
    },

    // Attachments
    attachments: {
      type: 'array',
      items: messageAttachmentSchema,
      nullable: true,
      description: 'Message attachments (files, images, etc.)'
    }
  }
} as const;

/**
 * Minimal message schema for lists (includes sender & attachments for ConversationList display)
 */
export const messageMinimalSchema = {
  type: 'object',
  description: 'Minimal message data for conversation lists',
  properties: {
    id: { type: 'string', description: 'Message ID' },
    content: { type: 'string', description: 'Message content (truncated)' },
    senderId: { type: 'string', nullable: true, description: 'Sender ID' },
    messageType: { type: 'string', description: 'Message type' },
    createdAt: { type: 'string', format: 'date-time', description: 'Creation timestamp' },
    // #6111 — sans ces quatre déclarations, fast-json-stringify les retire en
    // SILENCE de l'aperçu de liste : la classification cliente
    // (`LastMessageSummaryKind`) recevait toujours `false`/`null`, et un
    // dernier message à vue unique, flouté ou éphémère périmé s'affichait en
    // clair au démarrage à froid — le défaut se corrigeant tout seul à la
    // première mise à jour temps réel (le socket transporte déjà ces mêmes
    // drapeaux en clés plates), ce qui le rendait fugace et invisible.
    //
    // `nullable: true` sur les TROIS non-dates aussi (porté de #6112 à la
    // fusion du 2026-09-12) : les colonnes Prisma sont optionnelles, donc la
    // valeur servie peut être `null` — la déclarer non nullable fait coercer
    // ce `null` en `false`/`0` au lieu de le transmettre, et le client ne peut
    // plus distinguer « pas protégé » de « le serveur ne sait pas ». Les deux
    // lots avaient posé la même déclaration ; celui-ci en avait la forme juste.
    expiresAt: { type: 'string', format: 'date-time', nullable: true, description: 'Échéance SERVIE À CE LECTEUR pour un éphémère (#7451) : D(lecteur) pour un destinataire, la plus tardive des D connues pour l\'expéditeur, null tant que rien n\'a démarré. Pour un non-éphémère, la grâce de vue unique.' },
    ephemeralDuration: { type: 'integer', nullable: true, description: 'Durée d\'un éphémère, en secondes. Le décompte part de la RÉCEPTION de chaque destinataire (#7451).' },
    isViewOnce: { type: 'boolean', nullable: true, description: 'View-once message (disappears after view)' },
    isBlurred: { type: 'boolean', nullable: true, description: 'Content blurred until tap to reveal' },
    effectFlags: { type: 'number', nullable: true, description: 'Bitfield for message effects (blurred / ephemeral / view-once)' },
    // #7594 — par LECTEUR : sans déclaration, fast-json-stringify le retire.
    viewOnceConsumed: { type: 'boolean', nullable: true, description: 'Le lecteur a déjà ouvert ce message à vue unique (MessageStatusEntry.viewedOnceAt) — false pour l’expéditeur et hors vue unique' },
    // #7545 — la NATURE du dernier message, pour le composeur partagé
    // (`composeConversationPreview`, #7546). Mêmes champs que les clés plates
    // `lastMessage*` de `conversation:updated`.
    isEncrypted: { type: 'boolean', nullable: true, description: 'Message chiffré' },
    isForwarded: { type: 'boolean', nullable: true, description: 'Message transféré (forwardedFromId posé)' },
    systemEvent: systemEventSchema,
    callSummary: callSummarySchema,
    bring: bringMarkSchema,
    attachmentSummary: attachmentSummarySchema,
    // Lot 3 (partage de position) — hissé depuis metadata.location. Un
    // message géolocalisé sans légende a un `content` vide ; ce champ est
    // ce qui permet au client de rendre malgré tout un aperçu pertinent.
    // Absent du schéma = tronqué en silence par fast-json-stringify, cf.
    // le commentaire de `cursorPagination` plus bas dans ce fichier.
    location: {
      ...sharedPlaceResponseSchema,
      description: 'Lieu partagé (aperçu de conversation) — validé serveur, null si absent'
    },
    sticker: {
      ...messageStickerResponseSchema,
      description: 'Sticker (aperçu de conversation) — validé serveur, null si absent'
    },
    // Sender info (required for ConversationList.tsx getSenderName())
    sender: { ...userMinimalSchema, nullable: true, description: 'Sender user info' },
    anonymousSender: { ...anonymousSenderSchema, nullable: true, description: 'Anonymous sender info' },
    // Attachments (required for ConversationList.tsx attachment preview)
    attachments: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string', description: 'Attachment ID' },
          mimeType: { type: 'string', description: 'MIME type' },
          originalName: { type: 'string', nullable: true, description: 'Original filename' },
          width: { type: 'number', nullable: true, description: 'Width (images/videos)' },
          height: { type: 'number', nullable: true, description: 'Height (images/videos)' },
          duration: { type: 'number', nullable: true, description: 'Duration in ms (audio/video)' },
          fps: { type: 'number', nullable: true, description: 'FPS (videos)' },
          bitrate: { type: 'number', nullable: true, description: 'Bitrate (audio/video)' },
          sampleRate: { type: 'number', nullable: true, description: 'Sample rate (audio)' },
          pageCount: { type: 'number', nullable: true, description: 'Page count (PDFs)' },
          audioKind: { type: 'string', nullable: true, description: 'Nature d’un audio : voice | file | talkie | voicemail ; null si inconnue ou retenue (#21184)' },
          lineCount: { type: 'number', nullable: true, description: 'Line count (code/text)' },
          fileSize: { type: 'number', nullable: true, description: 'Taille en octets (#7545)' },
          thumbnailUrl: { type: 'string', nullable: true, description: 'Vignette (#7545)' },
          // #7594 — le texte alternatif (phrase d'un sticker de texte), null
          // quand le message ou la pièce est protégé ; et la protection de la
          // PIÈCE elle-même, pour que le composeur dessine son placeholder.
          alt: { type: 'string', nullable: true, description: 'Texte alternatif — null si absent ou si le message ou la pièce est protégé (#7594)' },
          isViewOnce: { type: 'boolean', nullable: true, description: 'Pièce à vue unique (protection propre à la pièce)' },
          isBlurred: { type: 'boolean', nullable: true, description: 'Pièce floutée (protection propre à la pièce)' },
          effectFlags: { type: 'number', nullable: true, description: 'Bitfield d’effets de la pièce (vue unique / flou)' },
          // La JUMELLE de `messageAttachmentSchema.metadata` — celle de
          // l'APERÇU de conversation, pas celle du fil — et elle portait le
          // même objet NU, avec une description qui NOMMAIT
          // `audioEffectsTimeline` pendant qu'elle le supprimait.
          metadata: { type: 'object', nullable: true, additionalProperties: true, description: 'Additional metadata (audioEffectsTimeline, etc.)' }
        }
      },
      nullable: true,
      description: 'Message attachments for preview (typically truncated to first item; total count lives in `_count.attachments`)'
    },
    // Prisma exposes a `_count` relation for nested counts. The gateway
    // returns `_count: { attachments: N }` so the client can render the
    // "+N" badge in conversation rows even when `attachments` above is
    // truncated to a single preview item. Without this field declared,
    // Fastify's response serializer silently strips it from the payload.
    _count: {
      type: 'object',
      nullable: true,
      description: 'Nested Prisma counts',
      properties: {
        attachments: { type: 'number', description: 'Total attachments on the message' }
      }
    }
  }
} as const;
