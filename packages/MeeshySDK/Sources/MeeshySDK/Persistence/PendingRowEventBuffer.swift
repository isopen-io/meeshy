import Foundation
import os

struct PendingTombstone: Sendable {
    let deletedAt: Date
    let sparingOpenedViewOnce: Bool
    let expired: Bool
    /// Lancée sur cet appareil, pas encore acceptée par le serveur (#13001).
    var awaitingConfirmation = false
    /// Annoncée par la passerelle seule, ou authentifiée (#13060).
    var origin: PlaintextErasureOrigin = .announced
}

struct PendingEdit: Sendable {
    let newContent: String
    let editedAt: Date
    let marksEdited: Bool
    let noticeJson: Data?
    var authorship: EditAuthorship = .untouched
}

/// Une pièce retirée (`attachment:deleted`) avant que son message n'ait atteint la base.
struct PendingAttachmentRemoval: Sendable {
    let attachmentId: String
    let conversationId: String
    let removedAt: Date
}

typealias PendingReactionChange = @Sendable ([MeeshyReaction]) -> [MeeshyReaction]?

/// Ce qui attend une ligne, dans l'ordre où cela se rejoue : la
/// modification, les réactions, les pièces retirées, puis la suppression, qui l'emporte.
/// Les traductions se jugent en dernier, sur la ligne que tout cela a laissée
/// (`MessageEnrichmentLaw`, #18934).
struct PendingRowEvents: Sendable {
    let rememberedAt: Date
    var edit: PendingEdit?
    var reactions: [PendingReactionChange] = []
    var attachmentRemovals: [PendingAttachmentRemoval] = []
    var tombstone: PendingTombstone?
    var translations: [TranslationRecord] = []

    /// Une modification rend caduques les traductions tamponnées : elles
    /// traduisaient l'ancien texte, et rejouées elles doubleraient le nouveau
    /// d'un faux (audit #19352).
    var holdsOnlyTranslations: Bool {
        edit == nil && reactions.isEmpty && attachmentRemovals.isEmpty && tombstone == nil
    }

    mutating func keep(_ edit: PendingEdit) {
        self.edit = edit
        translations = []
    }
}

extension PendingRowEvents {

    /// Chaque étape se rejoue SEULE : une édition ou une réaction qui lève ne prive pas la traduction de son tour.
    func replay(onto id: String, on persistence: isolated MessagePersistenceActor) {
        attempt("edit", id) {
            guard let edit else { return }
            try persistence.applyServerEdit(localId: id, newContent: edit.newContent, editedAt: edit.editedAt,
                                            marksEdited: edit.marksEdited, noticeJson: edit.noticeJson,
                                            authorship: edit.authorship)
        }
        attempt("reactions", id) { for change in reactions { try persistence.mutateReactions(localId: id, change: change) } }
        attempt("attachmentRemovals", id) {
            for removal in attachmentRemovals { try MessageAttachmentRemovalStore.apply(removal, toMessage: id, on: persistence) }
        }
        attempt("tombstone", id) {
            guard let tombstone else { return }
            try persistence.markDeleted(localId: id, deletedAt: tombstone.deletedAt,
                                        sparingOpenedViewOnce: tombstone.sparingOpenedViewOnce, expired: tombstone.expired,
                                        awaitingConfirmation: tombstone.awaitingConfirmation, origin: tombstone.origin)
        }
        attempt("translations", id) { try MessageEnrichmentWriter.replay(translations, on: persistence) }
    }

    private func attempt(_ step: String, _ id: String, _ body: () throws -> Void) {
        do { try body() } catch {
            Logger.messages.error("replayPendingRowEvents \(step, privacy: .public) failed for \(id, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }
}

/// Mémoire des événements arrivés avant leur message, bornée en NOMBRE (le plus
/// ancien part) et en DURÉE : ceux d'un message qu'on ne recevra jamais — hors
/// de la fenêtre chargée — ne s'accumulent pas. Valeur pure : l'acteur la possède
/// et l'applique, elle ne touche ni la base ni l'horloge.
struct PendingRowEventBuffer: Sendable {
    static let cap = 512
    static let lifetime: TimeInterval = 300
    static let reactionCapPerRow = 32

    private var events: [String: PendingRowEvents] = [:]
    private var order: [String] = []

    var isEmpty: Bool { events.isEmpty }
    var count: Int { events.count }
    subscript(id: String) -> PendingRowEvents? { events[id] }

    mutating func remember(_ id: String, now: Date, _ update: (inout PendingRowEvents) -> Void) {
        dropExpired(now: now)
        var current = events[id] ?? PendingRowEvents(rememberedAt: now)
        if events[id] == nil { order.append(id) }
        update(&current)
        if current.reactions.count > Self.reactionCapPerRow {
            current.reactions.removeFirst(current.reactions.count - Self.reactionCapPerRow)
        }
        events[id] = current
        while order.count > Self.cap { evictOne(sparing: id) }
    }

    /// Une traduction attend sa ligne et se retrouve au REST ; une réaction se retrouve au REST aussi ; une
    /// suppression et une modification ne se retrouvent nulle part, et une pierre tombale perdue laisse un clair
    /// que plus rien n'efface. Au plafond, l'éviction suit donc cet ordre : ce qui ne tient que des traductions,
    /// puis ce qui n'a pas de pierre tombale, et la pierre tombale en dernier recours seulement — un afflux de
    /// réactions sur des messages absents n'en évince pas une.
    private mutating func evictOne(sparing id: String) {
        let others = order.filter { $0 != id }
        let victimId = others.first { events[$0]?.holdsOnlyTranslations == true }
            ?? others.first { events[$0]?.tombstone == nil }
            ?? others.first
            ?? order[0]
        order.removeAll { $0 == victimId }
        events.removeValue(forKey: victimId)
    }

    /// L'ordre de mémoire est celui des dates : les échus sont en tête.
    mutating func dropExpired(now: Date) {
        while let oldest = order.first,
              let current = events[oldest],
              now.timeIntervalSince(current.rememberedAt) > Self.lifetime {
            order.removeFirst()
            events.removeValue(forKey: oldest)
        }
    }

    mutating func take(_ id: String) -> PendingRowEvents? {
        guard let taken = events.removeValue(forKey: id) else { return nil }
        order.removeAll { $0 == id }
        return taken
    }
}
