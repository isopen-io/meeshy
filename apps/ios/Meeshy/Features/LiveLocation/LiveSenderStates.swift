import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce que les Instants en direct suivent, par expéditeur (#23813, #23815)

/// **L'état de chaque expéditeur qui partage sa position en direct dans la conversation**, tel que ses
/// Instants en direct le montrent : sa position et son téléphone.
///
/// Il ne sait rien de plus que ce que le partage montre déjà à la conversation, et ne le montre que sous la
/// même loi que la pastille des partages (`LiveLocationPeers`) : un partage échu ou dont le dernier relevé a
/// plus de `LiveLocationPeers.staleAfter` ne se suit plus, même si l'arrêt n'est jamais arrivé ; une
/// conversation chiffrée de bout en bout n'a aucun état (#13365). Rien n'est géocodé : la position d'un pair
/// ne quitte pas l'appareil du lecteur.
@MainActor
final class LiveSenderStates: ObservableObject {
    private struct Entry: Equatable {
        let state: StickerSenderState
        let expiresAt: Date
        let lastUpdated: Date
    }

    @Published private var entries: [String: Entry] = [:]

    init() {}

    nonisolated deinit {}

    /// Les partages en cours de la conversation remplacent ceux d'avant.
    func update(_ sessions: [ActiveLiveLocation], isEndToEnd: Bool) {
        let live = isEndToEnd ? [] : sessions
        let next = Dictionary(live.map { session in
            (session.userId, Entry(state: StickerSenderState(latitude: session.latitude,
                                                              longitude: session.longitude,
                                                              device: session.device),
                                   expiresAt: session.expiresAt, lastUpdated: session.lastUpdated))
        }, uniquingKeysWith: { _, last in last })
        if next != entries { entries = next }
    }

    /// Ce que les Instants de `senderId` montrent à l'instant `now` ; `nil` sans partage vivant et frais.
    func state(of senderId: String, at now: Date = Date()) -> StickerSenderState? {
        guard let entry = entries[senderId], entry.expiresAt > now,
              now.timeIntervalSince(entry.lastUpdated) <= LiveLocationPeers.staleAfter else { return nil }
        return entry.state
    }

    /// Le dernier point de `senderId`, pour la carte en direct de ses bulles (#24831) : `nil` sans partage vivant et frais.
    func lastPoint(of senderId: String, at now: Date = Date()) -> LiveSenderPoint? {
        guard let entry = entries[senderId], state(of: senderId, at: now) != nil else { return nil }
        return LiveSenderPoint(latitude: entry.state.latitude, longitude: entry.state.longitude,
                               updatedAt: entry.lastUpdated)
    }

    /// Un dessin d'Instant SUIT-il son expéditeur ? Parti en direct pour une donnée que le partage écrit.
    static func follows(_ vivant: StickerVivant, slots: [String: String]) -> Bool {
        guard let live = StickerLive.of(slots), live.datum == vivant.livable else { return false }
        return StickerLive.followed.contains(live.datum)
    }
}

/// Le dernier point d'un partage en direct : où, et quand il est arrivé.
struct LiveSenderPoint: Equatable {
    let latitude: Double
    let longitude: Double
    let updatedAt: Date
}

// MARK: - Mon partage, pour mes propres cartes en direct (#24831)

/// Ce que mes cartes en direct savent de MON partage dans la conversation : son échéance, et comment l'arrêter.
struct LiveLocationMyShare {
    let expiresAt: Date?
    let stop: () -> Void
}

private struct LiveLocationMyShareKey: EnvironmentKey {
    static let defaultValue: LiveLocationMyShare? = nil
}

extension EnvironmentValues {
    var liveLocationMyShare: LiveLocationMyShare? {
        get { self[LiveLocationMyShareKey.self] }
        set { self[LiveLocationMyShareKey.self] = newValue }
    }
}

/// La conversation pose mon partage au-dessus de ses bulles : seules les cartes en direct le lisent.
struct LiveLocationMyShareHost: ViewModifier {
    let conversationId: String
    @ObservedObject var sharer: ConversationLiveLocationSharer

    func body(content: Content) -> some View {
        content.environment(\.liveLocationMyShare, LiveLocationMyShare(
            expiresAt: sharer.shares[conversationId]?.expiresAt,
            stop: { [sharer, conversationId] in sharer.stop(conversationId: conversationId) }))
    }
}

// MARK: - L'hôte : la conversation pose le registre au-dessus de ses bulles

private struct LiveSenderStatesKey: EnvironmentKey {
    static let defaultValue: LiveSenderStates? = nil
}

extension EnvironmentValues {
    var liveSenderStates: LiveSenderStates? {
        get { self[LiveSenderStatesKey.self] }
        set { self[LiveSenderStatesKey.self] = newValue }
    }
}

/// Le registre vit le temps de la conversation, et suit ses partages en direct.
struct LiveSenderStatesHost: ViewModifier {
    let sessions: [ActiveLiveLocation]
    let isEndToEnd: Bool
    @StateObject private var store = LiveSenderStates()

    func body(content: Content) -> some View {
        content
            .environment(\.liveSenderStates, store)
            .task(id: Self.key(sessions, isEndToEnd: isEndToEnd)) {
                store.update(sessions, isEndToEnd: isEndToEnd)
            }
    }

    /// Ce qui change quand un partage commence, bouge, se relève, s'arrête ou que le téléphone change.
    static func key(_ sessions: [ActiveLiveLocation], isEndToEnd: Bool) -> String {
        let parts = sessions.map { session in
            "\(session.userId)@\(session.latitude),\(session.longitude)#\(session.expiresAt.timeIntervalSince1970)"
                + "~\(session.lastUpdated.timeIntervalSince1970)"
                + "|\(session.device?.battery ?? -1)\(session.device?.charging == true ? "+" : "")"
                + "\(session.device?.network?.rawValue ?? "")"
        }
        return (isEndToEnd ? "e2ee;" : "") + parts.sorted().joined(separator: ";")
    }
}

/// **Un Instant qui suit son expéditeur** : seule cette vue observe le registre, si bien qu'un relevé de
/// position ne réévalue que les Instants en direct, jamais le fil entier. Elle relit l'état toutes les
/// `recheck` secondes : un partage qui échoit ou se tait cesse d'être suivi sans attendre d'événement.
struct LiveSenderFollow<Content: View>: View {
    static var recheck: TimeInterval { 30 }

    @ObservedObject var store: LiveSenderStates
    let senderId: String
    @ViewBuilder let content: Content

    var body: some View {
        TimelineView(.periodic(from: .now, by: Self.recheck)) { context in
            content.environment(\.stickerSenderState, store.state(of: senderId, at: context.date))
        }
    }
}
