import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le texte du bandeau (#16755, iso web `listening-band.ts`) : la CATÉGORIE pour un Proche, « titre · origine » pour un
/// Sang. Ce détail est ce que la passerelle a servi ; un titre absent n'est jamais deviné.
nonisolated enum ListeningBandText {

    static func glyph(_ category: NowPlayingCategory) -> String {
        switch category {
        case .music: return "🎵"
        case .video: return "🎬"
        case .browsing: return "🧭"
        }
    }

    static func categoryLabel(_ category: NowPlayingCategory) -> String {
        switch category {
        case .music:
            return String(localized: "listening.category.music", defaultValue: "Écoute de la musique", bundle: .main)
        case .video:
            return String(localized: "listening.category.video", defaultValue: "Regarde une vidéo", bundle: .main)
        case .browsing:
            return String(localized: "listening.category.browsing", defaultValue: "Navigue", bundle: .main)
        }
    }

    static func band(for entry: ListeningEntry?) -> AvatarListening? {
        guard let entry else { return nil }
        let text = entry.title.map { title in entry.source.map { "\(title) · \($0)" } ?? title }
            ?? categoryLabel(entry.category)
        let spoken = String(
            format: String(localized: "listening.spoken", defaultValue: "En ce moment : %@", bundle: .main), text
        )
        return AvatarListening(glyph: glyph(entry.category), text: text, spoken: spoken)
    }
}

extension ListeningCenter {
    /// Le câblage de production : le seul endroit qui nomme les singletons.
    static let shared = ListeningCenter(
        viewerId: { AuthManager.shared.currentUser?.id },
        snapshot: circleStates.read,
        connected: MessageSocketManager.shared.$isConnected.eraseToAnyPublisher(),
        opened: circleStates.opened
    )

    private static let circleStates = CircleStatesCatchUp.shared.source(.nowPlaying, from: { $0.nowPlaying }, unit: {
        try await RelationsService.shared.nowPlaying()
    })

    /// Dès l'ouverture de l'app : les écoutes servies arrivent à tout moment, pas seulement quand un avatar s'affiche.
    static func start() {
        _ = shared
    }

    /// Le bandeau d'UNE personne puis chacun de ses changements — rien de plus fin que l'écoute de cette personne.
    ///
    /// Le SDK lit ce flux depuis une tâche hors du MainActor : la demande y exécute les étapes, qui ne doivent donc
    /// hériter d'aucune isolation (#17069).
    func band(for userId: String) -> AnyPublisher<AvatarListening?, Never> {
        Self.band(of: userId, in: $byUser.eraseToAnyPublisher())
    }

    /// Hors de tout acteur (#17042) : `.values` demande hors du fil principal, et le centre y remet sa valeur courante.
    /// Un maillon isolé au MainActor y piège l'app (`dispatch_assert_queue`) dès qu'un avatar s'abonne.
    nonisolated static func band(
        of userId: String,
        in entries: AnyPublisher<[String: ListeningEntry], Never>
    ) -> AnyPublisher<AvatarListening?, Never> {
        entries
            .map { $0[userId] }
            .removeDuplicates()
            .map { @Sendable entry in ListeningBandText.band(for: entry) }
            .eraseToAnyPublisher()
    }

    /// Ce que le SDK reçoit pour peindre le bandeau (fiche d'une personne).
    var source: AvatarListeningSource {
        AvatarListeningSource { [weak self] userId in
            self?.band(for: userId) ?? Just<AvatarListening?>(nil).eraseToAnyPublisher()
        }
    }
}

/// L'avatar du pair d'un direct dans l'en-tête : sa porte (VoiceOver), puis ce qu'il écoute posé par-dessus, en
/// élément à part pour que l'avatar garde son libellé. Même porte que la liste et la fiche (#17084).
struct HeaderPeerListening: ViewModifier {
    let door: HeaderAvatarDoorAccessibility
    let userId: String?
    let avatarSize: CGFloat
    let ring: ServedProfileDecorItem?

    func body(content: Content) -> some View {
        content
            .modifier(door)
            .modifier(PeerLiveOverlays(userId: userId, avatarSize: avatarSize, ring: ring))
    }
}

/// Ce que vit un pair, posé sur son avatar, le même partout où on le voit (en-tête, carte des cercles #19885) : ce qu'il
/// écoute, sa batterie, son téléphone injoignable, l'alerte d'inactivité et « En appel » — chacun tel que servi.
struct PeerLiveOverlays: ViewModifier {
    let userId: String?
    let avatarSize: CGFloat
    /// Le contour équipé que porte cet avatar : l'orbite et chaque badge se posent hors de ce qu'il peint (#20532).
    var ring: ServedProfileDecorItem? = nil

    func body(content: Content) -> some View {
        let outerRadius = MeeshyAvatar.paintedOuterRadius(ring: ring, footprint: avatarSize)
        content
            .overlay {
                if let userId, AvatarListeningOverlay.mounts(userId: userId) {
                    AvatarListeningLive(userId: userId, avatarSize: avatarSize,
                                        outerRadius: outerRadius,
                                        source: ListeningCenter.shared.source)
                }
            }
            // La batterie du pair (#14147), dans l'en-tête comme sur la ligne de liste.
            .modifier(AvatarBatteryOverlay(userId: userId, avatarSize: avatarSize, outerRadius: outerRadius))
            // Le téléphone injoignable du pair (#18737), dans l'en-tête comme sur la ligne de liste.
            .modifier(AvatarPhoneReachabilityOverlay(userId: userId, avatarSize: avatarSize, outerRadius: outerRadius))
            // L'alerte d'inactivité du pair (#18738) : le glyphe tant qu'il n'a pas répondu à « Tout va bien ? ».
            .modifier(AvatarInactivityOverlay(userId: userId, avatarSize: avatarSize, outerRadius: outerRadius))
            // « En appel » du pair (#18753) : le glyphe et « En appel depuis… », jamais avec qui.
            .modifier(AvatarPhoneCallOverlay(userId: userId, avatarSize: avatarSize, outerRadius: outerRadius))
            // La chute détectée du pair (#18748) : le glyphe tant que l'épisode court et n'a pas expiré.
            .modifier(AvatarFallOverlay(userId: userId, avatarSize: avatarSize, outerRadius: outerRadius))
    }
}

/// Le pair dont la ligne de liste montre l'écoute (#16733) : celui d'un direct, personne d'autre.
nonisolated enum ConversationRowListening {
    static func userId(for conversation: MeeshyConversation) -> String? {
        guard conversation.type == .direct, let peer = conversation.participantUserId, !peer.isEmpty else { return nil }
        return peer
    }
}

/// L'écoute du pair, dite par la ligne : le libellé de la ligne est posé en bloc, il écrase ce que l'avatar dit de
/// lui-même — la phrase servie passe donc par la VALEUR de la ligne (#16733). Rien sans source ni sans écoute. Il pose aussi l'indice d'ouverture.
/// 👀 s'y dit dans la même valeur (#26257), directe ou groupe : deux valeurs posées à la suite se remplaceraient.
struct ConversationRowListeningSpeech: ViewModifier {
    let userId: String?
    let conversationId: String
    @Environment(\.avatarListeningSource) private var source
    @Environment(\.conversationPeekSource) private var peekSource
    @State private var spoken: String?
    @State private var spokenPeek: String?

    nonisolated static func value(peek: String?, listening: String?) -> String {
        [peek, listening].compactMap { $0 }.joined(separator: ", ")
    }

    func body(content: Content) -> some View {
        content
            .accessibilityHint(String(localized: "accessibility.opens_conversation", bundle: .main))
            .accessibilityValue(Self.value(peek: spokenPeek, listening: spoken))
            .task(id: conversationId) {
                spokenPeek = nil
                guard let peekSource, !conversationId.isEmpty else { return }
                for await peek in peekSource.peek(conversationId).values {
                    spokenPeek = peek?.spoken
                }
            }
            .task(id: userId) {
                spoken = nil
                guard let source, let userId, !userId.isEmpty else { return }
                for await band in source.band(userId).values {
                    spoken = band?.spoken
                }
            }
    }
}
