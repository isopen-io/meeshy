import Foundation
import MeeshySDK

/// **Un éphémère mort ne se publie plus au fil** (#8352).
///
/// Le fil rend les lignes de `MessageStore` (GRDB), pas `ConversationViewModel
/// .messages` : un éphémère échu — mort gravée au registre (flamme-œil
/// consommée, `message:expired`) ou échéance passée pendant que l'app dormait —
/// que la base ou le réseau RESSERT (l'upsert réécrit `deletedAt` depuis le
/// serveur) revenait dans les quatre modes. Les Bulles le masquaient
/// (`isExpired` ⇒ `EmptyView`), Focal, Script et la Rivière le rendaient, et
/// une flamme-œil consommée reparaissait en « Message supprimé ».
///
/// La question se pose ici, en LECTURE seule : aucune réception n'est stampée
/// (une ligne à moi n'a pas de réception, donc pas d'horloge locale).
enum ExpiredEphemeralRow {

    static func isGone(_ record: MessageRecord,
                       ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
                       now: Date = Date()) -> Bool {
        isGone(id: record.serverId ?? record.localId, flags: MessageEffectFlags(rawValue: record.effectFlags),
               expiresAt: record.expiresAt, ephemeralDuration: record.ephemeralDuration, ledger: ledger, now: now)
    }

    /// **Le fil SANS ses lignes mortes, citations comprises** (#10433) — une
    /// réponse part au même instant que ce qu'elle cite (`QuoteCascade`), chaque
    /// maillon lu dans CES lignes et dans la citation gravée. Une ligne au bout de
    /// sa durée de vie n'y est plus non plus, sans emporter ses réponses (#26334).
    static func living(_ records: [MessageRecord],
                       ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
                       now: Date = Date()) -> [MessageRecord] {
        let thread = QuoteCascade.RecordThread(records, ledger: ledger, now: now)
        return records.filter { record in
            guard !isGone(record, ledger: ledger, now: now), !record.hasLeftWithItsLifetime(at: now) else { return false }
            guard let inherited = thread.inheritedDeath(of: record) else { return true }
            return inherited > now
        }
    }

    /// **L'instant de la mort d'une ligne échue** (#17938) — la plus ANCIENNE
    /// des échéances connues : destruction gravée au registre, échéance servie,
    /// réception locale plus durée. `nil` tant que la ligne vit. C'est elle qui
    /// dit si une mort est « en cours » (elle brûle) ou ancienne (elle part
    /// sans rejouer sa combustion) : la plus ancienne, pour qu'un retrait à
    /// `EphemeralBurn.fullDuration` après l'allumage la trouve toujours
    /// passée, quelle que soit la source qui a allumé.
    static func deathInstant(_ record: MessageRecord,
                             ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
                             now: Date = Date()) -> Date? {
        guard isGone(record, ledger: ledger, now: now) else { return nil }
        let id = record.serverId ?? record.localId
        let local: Date? = {
            guard let duration = record.ephemeralDuration, duration > 0,
                  let received = ledger.firstReception(of: id) else { return nil }
            return received.addingTimeInterval(TimeInterval(duration))
        }()
        let candidates = [ledger.destruction(of: id), record.expiresAt, local].compactMap { $0 }.filter { $0 <= now }
        return candidates.min() ?? now
    }

    static func isGone(id: String, flags: MessageEffectFlags, expiresAt: Date?, ephemeralDuration: Int?,
                       ledger: EphemeralReceiptRecording, now: Date) -> Bool {
        guard flags.contains(.ephemeral) || expiresAt != nil || (ephemeralDuration ?? 0) > 0 else { return false }
        let death = ledger.destruction(of: id)
        return MessageProtectionDescriptor.resolve(
            flags: flags,
            servedExpiresAt: death.map { min($0, now) } ?? expiresAt,
            ephemeralDuration: ephemeralDuration,
            localReceivedAt: death == nil ? ledger.firstReception(of: id) : nil,
            now: now
        ).isExpired
    }
}

/// **Ce que le rattrapage depuis le cache a le droit de remettre en base** (#7552).
///
/// `observeSync` recopie dans GRDB les messages que le cache tient et que le
/// fil n'a pas. Or un éphémère mort n'est PLUS au fil, par construction — et
/// `deleteExpiredEphemeral` l'a effacé de la base : il revenait comme « nouveau »,
/// réinséré sans drapeau, sans durée ni échéance, c'est-à-dire en message
/// ORDINAIRE que plus aucun balayage ne pouvait retirer. Un mort ne remonte
/// pas ; un vivant remonte avec sa protection. Un message au bout de sa durée de
/// vie ne remonte pas davantage : il recommencerait son décompte (#26334).
enum CachedThreadSurfacing {

    static func rows(_ cached: [Message],
                     present: Set<String>,
                     ledger: EphemeralReceiptRecording = EphemeralReceiptLedger.shared,
                     now: Date = Date()) -> [MessagePersistenceActor.IncomingMessageData] {
        let thread = QuoteCascade.MessageThread(cached, ledger: ledger, now: now)
        return cached
            .filter { !present.contains($0.id) && !$0.hasLeftWithItsLifetime(at: now) }
            .filter { message in
                !ExpiredEphemeralRow.isGone(id: message.id, flags: message.protectionFlags,
                                            expiresAt: message.expiresAt,
                                            ephemeralDuration: message.effects.ephemeralDuration,
                                            ledger: ledger, now: now)
            }
            // #10433 — la réponse d'un mort ne remonte pas non plus.
            .filter { message in thread.inheritedDeath(of: message).map { $0 > now } ?? true }
            .map { message in
                MessagePersistenceActor.IncomingMessageData(
                    id: message.id,
                    conversationId: message.conversationId,
                    senderId: message.senderId,
                    content: message.content.isEmpty ? nil : message.content,
                    createdAt: message.createdAt,
                    computedState: .delivered,
                    messageSource: message.messageSource.rawValue,
                    messageType: message.messageType.rawValue,
                    expiresAt: message.expiresAt,
                    effectFlags: message.protectionFlags.rawValue,
                    ephemeralDuration: message.effects.ephemeralDuration,
                    isEncrypted: message.isEncrypted,
                    encryptionMode: message.encryptionMode,
                    lifetime: message.lifetime,
                    threadNotice: message.threadNotice
                )
            }
    }
}
