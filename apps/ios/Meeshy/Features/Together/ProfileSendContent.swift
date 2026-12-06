import Foundation
import MeeshySDK

/// Ce que « Lui envoyer un contenu » propose (#19628, planche `Autre-Actions`) : mes publications (photos, vidéos ou
/// texte), mes réels, mes stories. Une story se propose quelle que soit son audience : elle part vers UNE personne, et
/// la passerelle rejuge qui peut l'ouvrir.
nonisolated enum ProfileSendContentKind: String, CaseIterable, Identifiable, Hashable, Sendable {
    case publication
    case reel
    case story

    var id: String { rawValue }

    var genre: ProfilePublicationGenre {
        switch self {
        case .publication: return .photos
        case .reel: return .reels
        case .story: return .stories
        }
    }

    func accepts(_ post: FeedPost) -> Bool {
        let served = ProfilePublicationGenre.of(post)
        switch self {
        case .publication: return served == .photos || served == nil
        case .reel, .story: return served == genre
        }
    }
}

/// Ce que la rangée de « Lui envoyer un contenu » rend : jamais un vide avant que la première lecture ait conclu,
/// jamais un vide quand une page de plus reste à lire (mes réels et mes stories peuvent vivre au-delà de la première
/// page), une erreur — et non un faux vide — quand la lecture a échoué sans rien servir.
nonisolated enum ProfileSendContentListing: Equatable, Sendable {
    case loading
    case failed
    case empty
    case choices

    static func resolve(hasChoices: Bool, settled: Bool, isLoading: Bool, hasMore: Bool,
                        pagination: PaginationState) -> ProfileSendContentListing {
        if hasChoices { return .choices }
        if !settled || isLoading { return .loading }
        if case .error = pagination { return .failed }
        if pagination == .exhausted || !hasMore { return .empty }
        return .loading
    }

    /// Aucune vignette de ce genre sur ce qui est servi, et une page de plus reste à lire : la feuille la demande
    /// d'elle-même. Une page en échec ne se redemande pas seule — « Réessayer » s'en charge.
    static func pagesFurther(hasChoices: Bool, settled: Bool, isLoading: Bool, hasMore: Bool,
                             pagination: PaginationState) -> Bool {
        !hasChoices && settled && !isLoading && hasMore && pagination == .idle
    }
}

/// La carte qui part : une publication ou un réel avec son lien suivi, une story avec le sien seulement si elle est
/// PUBLIQUE (`ShareCard.mintsTrackedLink`).
enum ProfileSendContent {
    static func subject(for post: FeedPost) -> ShareSubject {
        let imageURL = ProfilePublicationTiles.thumbnail(of: post)
        if post.isStory {
            return .story(id: post.id, authorName: post.author, authorId: post.authorId,
                          isPublic: (post.visibility ?? "").uppercased() == "PUBLIC", imageURL: imageURL)
        }
        return .publication(id: post.id, isReel: post.isReel, authorName: post.author, authorId: post.authorId,
                            imageURL: imageURL, type: PostType(rawValue: (post.type ?? "").uppercased()))
    }
}

/// L'envoi d'un de mes contenus à la personne de la fiche, vers NOTRE conversation directe : le destinataire est la
/// PERSONNE, et le chemin unique du partage (`ShareDispatching.deliver`) retrouve ou crée la directe à l'envoi, garde
/// de chiffrement comprise (fail-closed). Un envoi à la fois.
@MainActor
final class ProfileSendContentViewModel: ObservableObject {
    nonisolated deinit {}

    enum Phase: Equatable {
        case idle
        case sending
        case sent(conversationId: String)
        case failed(reason: String)
    }

    @Published private(set) var phase: Phase = .idle
    @Published var kind: ProfileSendContentKind = .publication
    @Published var selectedId: String?

    let displayName: String
    private let recipient: ShareRecipient
    private let dispatcher: ShareDispatching

    var isSending: Bool { phase == .sending }

    init(userId: String, displayName: String, dispatcher: ShareDispatching = LiveShareDispatcher()) {
        self.displayName = displayName
        self.recipient = ShareRecipient(id: "user:\(userId)", kind: .person, conversationId: nil, userId: userId,
                                        title: displayName, detail: .direct, avatarURL: nil)
        self.dispatcher = dispatcher
    }

    func choices(from posts: [FeedPost]) -> [FeedPost] {
        posts.filter { kind.accepts($0) }
    }

    @discardableResult
    func send(_ post: FeedPost) async -> ShareDeliveryOutcome? {
        guard !isSending else { return nil }
        phase = .sending
        let subject = await linked(ProfileSendContent.subject(for: post))
        let outcome = await dispatcher.deliver(request(for: subject), to: recipient)
        switch outcome {
        case .sent(let id), .queued(let id): phase = .sent(conversationId: id)
        case .failed(let reason): phase = .failed(reason: reason)
        }
        return outcome
    }

    private func linked(_ subject: ShareSubject) async -> ShareSubject {
        guard case .card(var card) = subject, card.mintsTrackedLink,
              let link = await dispatcher.resolvedLink(for: card) else { return subject }
        card.url = link
        return .card(card)
    }

    private func request(for subject: ShareSubject) -> ShareSendRequest {
        ShareSendRequest(subject: subject, keptMessageIds: [], caption: "", captionPlacement: nil,
                         grouping: .together, chosenDurationSeconds: nil, copyOnDevice: false)
    }
}

// MARK: - La grille (#20243)

nonisolated extension ProfileSendContentKind {
    /// Une publication se tient en 4:5 ; un réel et une story dans le portrait de la scène.
    var cardAspectRatio: CGFloat { self == .publication ? 4.0 / 5.0 : SceneShape.aspect }
}

/// Trois cartes larges par ligne, défilement vertical : la largeur se partage entre deux gouttières.
nonisolated enum ProfileSendContentGridLayout {
    static let columns = 3

    static func cardSize(width: CGFloat, spacing: CGFloat, kind: ProfileSendContentKind) -> CGSize {
        guard width > 0 else { return .zero }
        let side = (width - spacing * CGFloat(columns - 1)) / CGFloat(columns)
        return CGSize(width: side, height: side / kind.cardAspectRatio)
    }
}

/// Ce qui se joue sur place : la vidéo d'une carte qui EST une vidéo seule (`ContentCard.Visual.media` vidéo), muette,
/// élue par la politique du fil (une seule, la plus centrée). Un diaporama se fait glisser, il ne se joue pas.
nonisolated enum ProfileSendContentPlayback {
    static func inlineVideo(of post: FeedPost, showcase: ContentCard.Showcase? = nil) -> FeedMedia? {
        guard case .media(let shown) = (showcase ?? ContentCard.Showcase(post: post)).visual,
              shown.kind == .video else { return nil }
        return post.media.first { $0.id == shown.id }
    }

    /// À la fermeture, le moteur partagé se libère s'il joue une vidéo de la feuille — jamais celle d'un autre écran.
    static func releasesEngine(activeURL: String, shown: [FeedPost]) -> Bool {
        guard !activeURL.isEmpty else { return false }
        return shown.contains { inlineVideo(of: $0)?.toMessageAttachment().fileUrl == activeURL }
    }
}
