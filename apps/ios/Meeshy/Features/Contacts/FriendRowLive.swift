import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ce qu'un ami vit, en direct (vue Amis v2, #22468)

/// Ce qu'un ami vit, tel que servi : ce qu'il écoute, sa batterie pendant un épisode, la distance d'un Sang, la position
/// qu'il me partage (l'aperçu au long press la montre et en tire l'itinéraire). `nil` : rien de servi, rien ne se montre.
struct FriendLiveSignals: Equatable {
    var listening: AvatarListening?
    var battery: BatteryReaderState?
    var distance: BloodDistanceState?
    var position: SharedLocationEntry?
    /// Sa dernière position connue (« Tu es où ? », #23175) : la mini-carte la montre quand il ne partage rien en direct.
    var known: LocationKnownPosition?
}

/// Abonne la ligne d'un ami aux flux que l'en-tête et la carte lisent déjà (`ListeningCenter`, `BatteryLiveState`,
/// `BloodDistanceLiveState`, le magasin des positions partagées) : la valeur du cache tout de suite, puis chaque changement. La ligne reçoit des VALEURS et
/// reste une feuille `Equatable` ; on ne se réabonne qu'au changement de personne.
struct FriendLive<Content: View>: View {
    let userId: String
    let content: (FriendLiveSignals) -> Content

    @Environment(\.avatarListeningSource) private var listeningSource
    @State private var signals = FriendLiveSignals()

    init(userId: String, @ViewBuilder content: @escaping (FriendLiveSignals) -> Content) {
        self.userId = userId
        self.content = content
    }

    var body: some View {
        content(signals)
            .task(id: userId) {
                signals.listening = nil
                guard let listeningSource else { return }
                for await band in listeningSource.band(userId).values {
                    signals.listening = band
                }
            }
            .task(id: userId) {
                signals.battery = nil
                for await next in BatteryLiveState.stream(of: userId).values {
                    signals.battery = next
                }
            }
            .task(id: userId) {
                signals.distance = nil
                for await next in BloodDistanceLiveState.stream(of: userId).values {
                    signals.distance = next
                }
            }
            .task(id: userId) {
                signals.position = nil
                for await next in FriendPreviewPlace.position(of: userId).values {
                    signals.position = next
                }
            }
            .task(id: userId) {
                signals.known = nil
                for await next in FriendPreviewKnownMap.known(of: userId).values {
                    signals.known = next
                }
            }
            .task(id: signals.distance?.expiresAt) { await expireDistance() }
    }

    /// Passé `expiresAt`, la distance s'efface d'elle-même, sans attendre un nouvel état.
    private func expireDistance() async {
        guard let expiresAt = signals.distance?.expiresAt else { return }
        let wait = expiresAt.timeIntervalSinceNow
        if wait > 0 {
            do {
                try await Task.sleep(for: .seconds(wait))
            } catch {
                return
            }
        }
        guard let distance = signals.distance, distance.isExpired(at: Date()) else { return }
        signals.distance = nil
    }
}

// MARK: - La série de chaque ami, sans requête par ligne

/// Relie chaque ami à sa conversation DIRECTE, lue une fois dans le cache de la liste de conversations (jamais le
/// réseau, jamais une requête par ligne). La série elle-même vient du magasin des points
/// (`ConversationEngagementStore`), que le socket tient à jour : le plus récent de lui et du cache gagne. Chaque
/// changement du magasin redessine qui lit le répertoire.
@MainActor
final class FriendFlameDirectory: ObservableObject {
    struct Entry: Equatable {
        let conversationId: String
        let seed: ConversationEngagementSnapshot?
    }

    @Published private(set) var entries: [String: Entry]
    private let store: ConversationEngagementStore
    private var relay: AnyCancellable?

    init(entries: [String: Entry] = [:], store: ConversationEngagementStore = .shared) {
        self.entries = entries
        self.store = store
        relay = store.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
    }

    nonisolated deinit {}

    /// La conversation directe la plus récente de chaque personne (la liste est rangée du plus récent au plus ancien).
    static func entries(from conversations: [MeeshyConversation]) -> [String: Entry] {
        conversations.reduce(into: [:]) { table, conversation in
            guard conversation.type == .direct, let peer = conversation.participantUserId, !peer.isEmpty,
                  table[peer] == nil else { return }
            table[peer] = Entry(conversationId: conversation.id, seed: conversation.viewerEngagement)
        }
    }

    func load() async {
        switch await CacheCoordinator.shared.conversations.load(for: "list") {
        case .fresh(let list, _), .stale(let list, _):
            let next = Self.entries(from: list)
            if next != entries { entries = next }
        case .expired, .empty:
            break
        }
    }

    /// La série de cet ami, relue au jour du lecteur ; `nil` sans conversation directe connue.
    func snapshot(for userId: String, at now: Date = Date()) -> ConversationEngagementSnapshot? {
        guard let entry = entries[userId] else { return nil }
        return store.displayed(for: entry.conversationId, seed: entry.seed, at: now)
    }
}

// MARK: - La ligne posée par les listes

/// La ligne d'un ami telle que « Mes amis » et la section Amis de la vue Amis la posent : ce qu'il vit en direct, sa
/// présence résolue, son humeur, son cercle servi et sa flamme.
struct LiveFriendRow: View {
    let friend: FriendRequestUser
    let flameDays: Int?
    let isDark: Bool
    let onOpen: () -> Void
    var onRename: (() -> Void)? = nil
    let onReach: (ConversationComposerDoor?) -> Void

    @EnvironmentObject private var statusViewModel: StatusViewModel
    @Environment(\.avatarCircleLevels) private var circleLevels

    var body: some View {
        FriendLive(userId: friend.id) { live in
            LivePresence { FriendRow(
                user: friend,
                moodEmoji: statusViewModel.statusForUser(userId: friend.id)?.moodEmoji,
                presence: PresenceManager.shared.resolvedState(userId: friend.id, isOnline: friend.isOnline, lastActiveAt: friend.lastActiveAt),
                circle: circleLevels.level(for: friend.id),
                flameDays: flameDays,
                live: live,
                isDark: isDark,
                onOpen: onOpen,
                onRename: onRename,
                onMoodTap: statusViewModel.moodTapHandler(for: friend.id),
                onReach: onReach
            )
            .equatable() }
        }
    }
}

// MARK: - Les pièces de la ligne

/// La flamme d'amitié à côté du nom : la pastille ambre du kit (K41), le glyphe flamme et les jours de série.
struct FriendFlamePill: View, Equatable {
    let days: Int

    var body: some View {
        MeeshyBadge(
            .count(days),
            leading: .systemImage("flame.fill"),
            surface: .tonal,
            kind: .warn,
            size: .s18,
            cap: FriendRowFlame.cap,
            label: FriendRowFlame.spoken(days: days)
        )
        .fixedSize()
        .accessibilityIdentifier("friends.row.flame")
    }
}

/// La ligne de détail : le cercle, la distance d'un Sang, « Vu il y a … », séparés par « · ». Décorative pour
/// VoiceOver : le libellé de la ligne la dit.
struct FriendRowDetailLine: View, Equatable {
    let parts: [FriendRowDetail.Part]
    let isDark: Bool

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(Array(parts.enumerated()), id: \.offset) { index, part in
                if index > 0 {
                    Text(verbatim: "·")
                        .foregroundStyle(isDark ? MeeshyColors.indigo400 : MeeshyColors.indigo300)
                }
                item(part)
            }
        }
        .font(.caption2.weight(.medium))
        .lineLimit(1)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func item(_ part: FriendRowDetail.Part) -> some View {
        switch part {
        case .circle(let level):
            Label {
                Text(CircleLevelNames.title(of: level))
            } icon: {
                Image(meeshySymbol: AvatarCircleBadge.glyph(level))
            }
            .labelStyle(.titleAndIcon)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(isDark ? MeeshyColors.indigo300 : MeeshyColors.indigo700)
        case .distance(let value):
            Label {
                Text(BloodDistanceWording.line(value))
            } icon: {
                Image(systemName: BloodDistanceWording.iconName)
            }
            .labelStyle(.titleAndIcon)
            .font(.caption2.weight(.semibold))
            .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
        case .lastSeen(let date):
            Text(FriendRowDetail.lastSeenText(date))
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
        }
    }
}
