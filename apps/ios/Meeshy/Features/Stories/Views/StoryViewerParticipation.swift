import Foundation
import Combine
import MeeshySDK

// =============================================================================
// L'ANNEAU DU CŒUR SUR CHAQUE GESTE DÉJÀ FAIT — directive porteur 2026-10-01 :
// « remettre dans la lecture des story les effets qu'il y avait sur l'icône son,
// le cœur […] ainsi que le contour du cœur sur tous les autres éléments lorsqu'on
// a commenté, partagé etc. »
//
// Le rail de la story les avait jusqu'au chrome commun (#8878, 19b9d089) :
// `StoryActionButton` dessinait derrière son glyphe le même symbole agrandi
// (×1,22) dans une teinte d'accent, avec une ombre de cette teinte (55 %, rayon 7)
// et un rebond au changement d'état. Le cœur posé prenait la couleur de l'avatar
// de l'auteur. L'adoption de `FullscreenActionButton` a remplacé tout cela par une
// simple teinte indigo du glyphe — et le cœur par l'émoji « + ».
//
// Ce fichier porte la LOI (quelle action reçoit quel contour) et la MÉMOIRE de
// session des gestes que la passerelle ne sert pas : sur une story, le fil sert
// `currentUserReactions` (la réaction du lecteur), mais NI son commentaire, NI son
// envoi, NI sa republication (`isRepostedByMe` n'est posé que par
// `withViewerPostState`, que `getStories` n'appelle pas).
// =============================================================================

/// Un geste du lecteur sur une story, retenu pour la session.
nonisolated enum StoryViewerParticipationMark: Hashable, Sendable {
    case commented
    case sent
    case reposted
}

/// Ce que le lecteur a déjà fait de la story affichée.
nonisolated struct StoryViewerParticipation: Equatable, Sendable {
    var hasReacted: Bool = false
    var hasCommented: Bool = false
    var hasSent: Bool = false
    var hasReposted: Bool = false

    static let none = StoryViewerParticipation()

    init(hasReacted: Bool = false, hasCommented: Bool = false, hasSent: Bool = false, hasReposted: Bool = false) {
        self.hasReacted = hasReacted
        self.hasCommented = hasCommented
        self.hasSent = hasSent
        self.hasReposted = hasReposted
    }

    init(marks: Set<StoryViewerParticipationMark>, hasReacted: Bool) {
        self.init(hasReacted: hasReacted,
                  hasCommented: marks.contains(.commented),
                  hasSent: marks.contains(.sent),
                  hasReposted: marks.contains(.reposted))
    }
}

/// Les actions du rail qui portent un contour.
nonisolated enum StoryRailEmphasisAction: Hashable, Sendable, CaseIterable {
    case sound, react, forward, repost, comments, translations
}

/// **Le contour d'une action du rail** — et sa teinte, résolue par la vue.
nonisolated enum StoryRailContour: Equatable, Sendable {
    /// Aucun contour.
    case none
    /// L'état est EN COURS : le son ouvert, la barre de réactions ouverte, le fil ou
    /// les langues ouverts — `indigo400`, l'ancien `activeGlow`.
    case live
    /// Le lecteur a déjà FAIT ce geste — la couleur de l'avatar de l'auteur, l'ancien
    /// `accentOutlineColor` du cœur, désormais porté par chaque action.
    case participated

    /// Ce qui est ouvert ou allumé à l'instant, lu par le rail.
    nonisolated struct Live: Equatable, Sendable {
        var soundOn: Bool = false
        var reactionBarOpen: Bool = false
        var commentsOpen: Bool = false
        var languagesOpen: Bool = false

        init(soundOn: Bool = false, reactionBarOpen: Bool = false, commentsOpen: Bool = false, languagesOpen: Bool = false) {
            self.soundOn = soundOn
            self.reactionBarOpen = reactionBarOpen
            self.commentsOpen = commentsOpen
            self.languagesOpen = languagesOpen
        }
    }

    /// Un geste fait l'emporte sur un état ouvert : l'anneau de l'auteur DIT quelque
    /// chose de durable, l'indigo seulement « en ce moment ».
    static func resolve(_ action: StoryRailEmphasisAction,
                        live: Live,
                        participation: StoryViewerParticipation) -> StoryRailContour {
        switch action {
        case .sound:
            return live.soundOn ? .live : .none
        case .react:
            return participated(participation.hasReacted, orLive: live.reactionBarOpen)
        case .forward:
            return participation.hasSent ? .participated : .none
        case .repost:
            return participation.hasReposted ? .participated : .none
        case .comments:
            return participated(participation.hasCommented, orLive: live.commentsOpen)
        case .translations:
            return live.languagesOpen ? .live : .none
        }
    }

    private static func participated(_ done: Bool, orLive isLive: Bool) -> StoryRailContour {
        if done { return .participated }
        return isLive ? .live : .none
    }

}

/// **La mémoire de session des gestes du lecteur sur les stories.** Notée aux sites
/// où le geste part — le POST d'un commentaire (`StoryInteractionService`), l'envoi
/// d'une story depuis la feuille de partage (`SharePickerView`), la publication d'une
/// republication (`StoryRepublishComposer`) — et lue par le rail.
@MainActor
protocol StoryViewerParticipationRecording: AnyObject {
    func note(_ mark: StoryViewerParticipationMark, storyId: String)
}

@MainActor
final class StoryViewerParticipationStore: ObservableObject, StoryViewerParticipationRecording {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage hors
    // d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = StoryViewerParticipationStore()

    @Published private(set) var marks: [String: Set<StoryViewerParticipationMark>] = [:]

    /// Un geste déjà noté ne publie rien : aucun rail ne se redessine pour rien.
    func note(_ mark: StoryViewerParticipationMark, storyId: String) {
        guard !storyId.isEmpty, marks[storyId]?.contains(mark) != true else { return }
        marks[storyId, default: []].insert(mark)
    }

    /// Déconnexion : les gestes notés appartiennent au compte sortant.
    func resetForLogout() {
        guard !marks.isEmpty else { return }
        marks = [:]
    }

    func participation(for storyId: String?, hasReacted: Bool) -> StoryViewerParticipation {
        StoryViewerParticipation(marks: storyId.flatMap { marks[$0] } ?? [], hasReacted: hasReacted)
    }
}

// =============================================================================
// LE MARQUE-PAGE DU LECTEUR DE STORIES (#22636) — comme le fil et les réels.
//
// À la différence des gestes ci-dessus, celui-ci est SERVI : chaque story porte
// `isBookmarkedByMe` et `bookmarkCount` (`StoryItem`). Le lecteur garde par-dessus
// l'INTENTION locale — posée au toucher, avant le réseau — et l'envoi passe par
// l'écrivain du fil (`PostBookmarkWriter`) : la file durable `.toggleBookmarkPost`,
// sa ligne en route reposée sur une story relue (`pendingBookmarkFlags`), et son
// retour arrière si la file ou le serveur la refuse.
// =============================================================================

/// Ce que le bouton marque-page montre pour une story.
nonisolated struct StoryBookmarkState: Equatable, Sendable {
    let isBookmarked: Bool
    let count: Int

    /// - Parameters:
    ///   - servedBookmarked / servedCount: l'état servi (`nil` = charge antérieure).
    ///   - intent: le marque-page voulu localement, s'il diffère encore du servi.
    ///   - liveCount: le compteur ABSOLU reçu en temps réel (`post:bookmarked`),
    ///     qui fait autorité sur la dérivation.
    static func resolve(servedBookmarked: Bool?, servedCount: Int?, intent: Bool?, liveCount: Int? = nil) -> StoryBookmarkState {
        let served = servedBookmarked ?? false
        let wanted = intent ?? served
        if let liveCount { return StoryBookmarkState(isBookmarked: wanted, count: max(0, liveCount)) }
        let base = max(0, servedCount ?? 0)
        guard wanted != served else { return StoryBookmarkState(isBookmarked: served, count: base) }
        return StoryBookmarkState(isBookmarked: wanted, count: max(0, base + (wanted ? 1 : -1)))
    }
}

/// L'envoi d'un marque-page — `PostBookmarkWriter` en production.
@MainActor
protocol StoryBookmarkWriting {
    func write(bookmarked: Bool, postId: String, post: FeedPost?, onRejected: @escaping @MainActor () -> Void) async
}

extension PostBookmarkWriter: StoryBookmarkWriting {}

/// **L'état local du marque-page des stories**, partagé par le rail du lecteur.
@MainActor
final class StoryBookmarkStore: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage hors
    // d'une tâche. Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = StoryBookmarkStore()

    /// L'intention locale par story — posée au toucher, reprise de la file en route,
    /// ou dictée par le serveur en temps réel.
    @Published private(set) var intents: [String: Bool] = [:]
    /// Le compteur absolu reçu en temps réel, par story.
    @Published private(set) var liveCounts: [String: Int] = [:]

    private var inFlight: Set<String> = []
    private let writer: StoryBookmarkWriting
    private let pendingFlags: @MainActor () async -> [String: Bool]
    private var cancellables = Set<AnyCancellable>()

    init(writer: StoryBookmarkWriting? = nil,
         pendingFlags: (@MainActor () async -> [String: Bool])? = nil,
         serverEvents: AnyPublisher<SocketPostBookmarkedData, Never>? = nil) {
        self.writer = writer ?? PostBookmarkWriter()
        self.pendingFlags = pendingFlags ?? { await DependencyContainer.shared.feedPersistence.pendingBookmarkFlags() }
        (serverEvents ?? SocialSocketManager.shared.postBookmarked.eraseToAnyPublisher())
            .receive(on: DispatchQueue.main)
            .sink { [weak self] in self?.applyServer(postId: $0.postId, bookmarked: $0.bookmarked, bookmarkCount: $0.bookmarkCount) }
            .store(in: &cancellables)
    }

    func state(for story: StoryItem?) -> StoryBookmarkState {
        guard let story else { return StoryBookmarkState(isBookmarked: false, count: 0) }
        return StoryBookmarkState.resolve(servedBookmarked: story.isBookmarkedByMe, servedCount: story.bookmarkCount,
                                          intent: intents[story.id], liveCount: liveCounts[story.id])
    }

    /// Bascule le marque-page de `story` : l'état change à l'instant, l'envoi suit
    /// par la file durable. Une story encore en attente n'a pas d'adresse serveur.
    func toggle(_ story: StoryItem) {
        guard let postId = PendingStoryMarker.serverId(of: story.id), !inFlight.contains(postId) else { return }
        let before = state(for: story)
        let wanted = !before.isBookmarked
        inFlight.insert(postId)
        apply(postId: postId, bookmarked: wanted, from: before.isBookmarked)
        if wanted { EngagementTracker.shared.recordAction(.bookmarked, surface: .storyViewer) }
        Task { [weak self] in
            guard let self else { return }
            await writer.write(bookmarked: wanted, postId: postId, post: nil, onRejected: { [weak self] in
                self?.apply(postId: postId, bookmarked: before.isBookmarked, from: wanted)
            })
            inFlight.remove(postId)
        }
    }

    /// Les marque-pages encore EN ROUTE dans la file — reposés sur des stories
    /// relues dont l'état servi a pu précéder le geste. Une intention prise depuis
    /// dans ce lecteur ne se laisse pas écraser.
    func absorbPendingBookmarks() async {
        let pending = await pendingFlags()
        guard !pending.isEmpty else { return }
        intents.merge(pending) { local, _ in local }
    }

    /// `post:bookmarked` : l'état et le compteur absolus du serveur.
    func applyServer(postId: String, bookmarked: Bool, bookmarkCount: Int?) {
        intents[postId] = bookmarked
        if let bookmarkCount { liveCounts[postId] = bookmarkCount }
    }

    /// Déconnexion : les intentions appartiennent au compte sortant.
    func resetForLogout() {
        intents = [:]
        liveCounts = [:]
        inFlight = []
    }

    /// Le compteur temps réel, s'il y en a un, suit la bascule ; sinon `resolve`
    /// dérive le compteur affiché du servi et de l'intention.
    private func apply(postId: String, bookmarked: Bool, from shown: Bool) {
        intents[postId] = bookmarked
        guard let live = liveCounts[postId], shown != bookmarked else { return }
        liveCounts[postId] = max(0, live + (bookmarked ? 1 : -1))
    }
}
