import Foundation

extension MessageRecord {

    /// Converts a persistence row to the domain `MeeshyMessage` used by ViewModels and Views.
    ///
    /// JSON blob columns (reactionsJson, attachmentsJson, replyToJson) are decoded when present.
    /// Fields that carry rich relational data in the API path (sender details, forward context)
    /// are populated from the denormalised columns stored on the record.
    public func toMessage(currentUserId: String) -> MeeshyMessage {
        let msgType: MeeshyMessage.MessageType = {
            switch messageType.lowercased() {
            case "image": return .image
            case "file": return .file
            case "audio": return .audio
            case "video": return .video
            case "location": return .location
            default: return .text
            }
        }()

        let msgSource: MeeshyMessage.MessageSource = {
            switch messageSource.lowercased() {
            case "system": return .system
            case "ads": return .ads
            case "app": return .app
            case "agent": return .agent
            case "authority": return .authority
            default: return .user
            }
        }()

        // Un seul JSONDecoder reutilise pour toutes les colonnes JSON de cette
        // ligne. toMessage() est appele PAR MESSAGE au chargement d'une
        // conversation ; reutiliser l'instance evite jusqu'a 5 allocations de
        // decoder par message. Tous les blobs sont en config par defaut (aucune
        // strategie date/cle custom), donc l'instance partagee est byte-identique
        // a l'ancien code (et l'usage reste sequentiel mono-thread).
        let decoder = JSONDecoder()

        let uiAttachments = attachmentsJson.flatMap {
            decoder.decodeOrLog([MeeshyMessageAttachment].self, from: $0, field: "attachmentsJson", id: localId)
        } ?? []

        let uiReactions = reactionsJson.flatMap {
            decoder.decodeOrLog([MeeshyReaction].self, from: $0, field: "reactionsJson", id: localId)
        } ?? []

        let uiReplyTo = replyToJson.flatMap {
            decoder.decodeOrLog(ReplyReference.self, from: $0, field: "replyToJson", id: localId)
        }

        let uiForwardedFrom = forwardedFromJson.flatMap {
            decoder.decodeOrLog(ForwardReference.self, from: $0, field: "forwardedFromJson", id: localId)
        }

        let uiCallSummary = callSummaryJson.flatMap {
            decoder.decodeOrLog(CallSummaryMetadata.self, from: $0, field: "callSummaryJson", id: localId)
        }

        // Arrivée OU capture (#9617) — la colonne porte l'avis du message système.
        let systemNotice = SystemNoticeColumn.decode(joinNoticeJson, decoder: decoder, id: localId)

        let uiLocation = locationJson.flatMap { json -> SharedPlace? in
            guard let data = json.data(using: .utf8) else { return nil }
            return decoder.decodeOrLog(SharedPlace.self, from: data, field: "locationJson", id: localId)
        }

        // Un sticker relu du cache mais non rendable vaut absence — la règle
        // vit dans `MessageSticker.ifWireWorthy`, elle n'est pas réécrite ici.
        let uiSticker = stickerJson.flatMap { json -> MessageSticker? in
            guard let data = json.data(using: .utf8) else { return nil }
            return decoder.decodeOrLog(MessageSticker.self, from: data, field: "stickerJson", id: localId)?.ifWireWorthy
        }

        var effects = MessageEffects.none
        if effectFlags > 0 {
            effects.flags = MessageEffectFlags(rawValue: effectFlags)
        }
        // #7508 — la DURÉE remonte du cache, exactement comme
        // `APIMessage.toMessage` la remonte du fil. Sans elle, un éphémère
        // arrivé par `message:new` (qui ne porte AUCUNE échéance, contrat
        // #7451 point 4) ressortait de GRDB sans la moindre horloge : le
        // drapeau disait « éphémère », `EphemeralDeadline.resolve` rendait
        // `.notEphemeral` faute de source, et le fil n'affichait ni flamme ni
        // décompte tout en ne retirant jamais la bulle.
        if let ephemeralDuration, ephemeralDuration > 0 {
            effects.ephemeralDuration = ephemeralDuration
            effects.flags.insert(.ephemeral)
        }

        let deliveryStatus: MeeshyMessage.DeliveryStatus = {
            // Server-driven counters take priority — they're the source of
            // truth for "the recipient(s) have actually received / read".
            if readCount > 0 || readByAllAt != nil { return .read }
            if deliveredCount > 0 || deliveredToAllAt != nil { return .delivered }
            // State-machine driven fallback. The state machine flips
            // .sent → .delivered on `.delivered(count, at)` events but
            // doesn't propagate the count onto the record's
            // `deliveredCount` column, so without recognising
            // `state == .delivered` here the bubble would silently
            // regress to .sent (single check) and the user would never
            // see the double check (✓✓). Same goes for `state == .read`.
            switch state {
            case .sending: return .sending
            // A row that has fallen back to the durable outbox (a failed or
            // timed-out attempt that still has retries left) is genuinely
            // struggling — surface the distinct "slow connection" affordance
            // (warning clock + "Envoi lent") instead of an identical fresh-send
            // clock, so the user can tell a retrying message from one that just
            // left. Offline still takes precedence (hourglass) via
            // BubbleDeliveryCheck's `isOffline` gate.
            case .queued: return .slow
            case .failed: return .failed
            case .delivered: return .delivered
            case .read: return .read
            default: return .sent
            }
        }()

        let resolvedColor = senderName.map { DynamicColorGenerator.colorForName($0) }

        var message = MeeshyMessage(
            id: serverId ?? localId,
            conversationId: conversationId,
            senderId: senderId,
            content: content ?? "",
            originalLanguage: originalLanguage,
            messageType: msgType,
            messageSource: msgSource,
            isEdited: isEdited,
            editedAt: editedAt, editedById: editedById,
            deletedAt: deletedAt,
            replyToId: replyToId,
            storyReplyToId: storyReplyToId,
            forwardedFromId: forwardedFromId,
            forwardedFromConversationId: forwardedFromConversationId,
            expiresAt: expiresAt,
            effects: effects,
            maxViewOnceCount: maxViewOnceCount,
            viewOnceCount: viewOnceCount,
            pinnedAt: pinnedAt,
            pinnedBy: pinnedBy,
            isEncrypted: isEncrypted,
            encryptionMode: encryptionMode,
            createdAt: createdAt,
            updatedAt: updatedAt,
            attachments: uiAttachments,
            reactions: uiReactions,
            replyTo: uiReplyTo,
            forwardedFrom: uiForwardedFrom,
            senderName: senderName,
            senderUsername: senderUsername,
            senderColor: resolvedColor ?? senderColor,
            senderAvatarURL: senderAvatarURL,
            senderUserId: senderId == currentUserId ? currentUserId : nil,
            senderIsAnonymous: senderIsAnonymous ?? false,
            // #10286 — inconnu (ligne antérieure, écho sans sender) ⇒ liens
            // INERTES chez autrui ; la revalidation REST remplit la colonne.
            senderHasAccount: senderHasAccount ?? (senderId == currentUserId || msgSource != .user),
            deliveryStatus: deliveryStatus,
            isMe: senderId == currentUserId,
            deliveredToAllAt: deliveredToAllAt,
            readByAllAt: readByAllAt,
            deliveredCount: deliveredCount,
            readCount: readCount,
            recipientCount: recipientCount,
            cachedTimeString: cachedTimeString,
            callSummary: uiCallSummary,
            joinNotice: systemNotice.join,
            captureNotice: systemNotice.capture,
            arrivalsNotice: systemNotice.arrivals, encryptionSwitchNotice: systemNotice.encryptionSwitch,
            location: uiLocation,
            sticker: uiSticker
        )
        // #7579 — l'état « déjà ouvert » d'une vue unique vit dans la colonne ;
        // le fil, qui ne lit que GRDB, le reçoit d'ici.
        (message.viewOnceOpenedAt, message.servedClientMessageId, message.origin) = (viewOnceOpenedAt, servedClientMessageId, ContentOrigin(wire: origin))
        message.senderRing = Self.decodeJSONText(ServedProfileDecorItem.self, senderRingJson, field: "senderRingJson", id: localId)
        message.trackedLinkMap = Self.decodeJSONText([TrackedLink].self, trackedLinksJson,
                                                     field: "trackedLinksJson", id: localId)?.trackedLinkMap ?? [:]
        return message
    }
}
