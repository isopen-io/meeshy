import Combine
import Foundation
import MeeshySDK

/// Les états de la carte d'un lien de contenu (#19332, contrat § 3) — servis
/// cache d'abord : une carte déjà connue paraît à la première image, même
/// périmée ; le squelette n'existe que sur cache vide.
@MainActor
final class ContentLinkCardViewModel: ObservableObject {
    nonisolated deinit {}

    enum Phase: Equatable {
        /// Rien de connu : le squelette de la carte, jamais une roue.
        case loading
        case card(ContentCard)
        /// Supprimé, expiré ou hors audience : une ligne atténuée, non cliquable.
        case unavailable(PostType?)
        /// Pas un contenu, ou une panne sans rien en mémoire : ce que l'hôte
        /// montrait avant la carte (l'aperçu générique dans une bulle).
        case fallback
    }

    @Published private(set) var phase: Phase {
        didSet { refreshEngagement() }
    }
    /// Mon j'aime et mon favori, avec leurs chiffres — `nil` tant qu'aucune carte n'est montrée (#21165).
    @Published private(set) var engagement: ContentLinkCardEngagement?

    let target: ContentLinkTarget
    /// Le contenu qui porte le lien : il ne se cite jamais lui-même.
    let excludedPostId: String?
    private let store: ContentCardStoreProviding
    private let engaging: ContentLinkCardEngaging
    private var isFresh: Bool

    init(target: ContentLinkTarget, store: ContentCardStoreProviding, excludedPostId: String? = nil,
         engaging: ContentLinkCardEngaging? = nil) {
        self.target = target
        self.store = store
        self.excludedPostId = excludedPostId
        self.engaging = engaging ?? ContentLinkCardEngagementWriter()
        switch store.cached(target) {
        case .fresh(let resolution, _):
            phase = Self.phase(after: resolution, current: .loading, excluding: excludedPostId)
            isFresh = true
        case .stale(let resolution, _):
            phase = Self.phase(after: resolution, current: .loading, excluding: excludedPostId)
            isFresh = false
        case .expired, .empty:
            phase = .loading
            isFresh = false
        }
        refreshEngagement()
    }

    /// Relit la carte, sauf si le cache est frais. Une carte affichée reste à
    /// l'écran pendant la relecture, et après une panne.
    func load() async {
        guard !isFresh else { return }
        let resolution = await store.refresh(target)
        isFresh = true
        phase = Self.phase(after: resolution, current: phase, excluding: excludedPostId)
    }

    /// Le flux que le toucher ouvre (#21306) — celui du type SERVI, jamais le
    /// détail. `nil` tant qu'aucune carte n'est montrée.
    var flow: ContentCardFlow? {
        guard case .card(let card) = phase else { return nil }
        return ContentCardFlow.destination(kind: card.kind, postId: card.postId)
    }

    /// Le jeton d'un lien suivi : ouvrir la carte compte le clic, comme toucher le lien.
    var trackedToken: String? {
        guard case .card = phase, case .tracked(let token) = target else { return nil }
        return token
    }

    /// Ce que « Envoyer » remet à la vue d'envoi Meeshy : la carte du contenu
    /// servi, qui part avec le lien de l'utilisateur.
    var sendSubject: ShareSubject? {
        guard case .card(let card) = phase else { return nil }
        switch card.kind {
        case .story:
            return .story(id: card.postId, authorName: card.author.name, authorId: card.ownerId,
                          imageURL: card.media?.imageURL)
        case .post, .reel, .status:
            return .publication(id: card.postId, isReel: card.kind == .reel, authorName: card.author.name,
                                authorId: card.ownerId, imageURL: card.media?.imageURL, type: card.kind)
        }
    }

    /// La vue d'envoi propose « Enregistrer » quand le contenu porte une vidéo ou un son (#21306).
    var carriesSavableMedia: Bool {
        guard case .card(let card) = phase else { return false }
        if case .sound = card.visual { return true }
        return card.media?.kind == .video
    }

    // MARK: - Le j'aime et le favori (planche § 7.4)

    /// Photographie, application à l'image même, envoi ; un refus rend le j'aime
    /// d'avant sans défaire un favori posé entre-temps.
    func toggleLike() async {
        guard case .card(let card) = phase, let before = engagement else { return }
        apply(before.togglingLike(), postId: card.postId)
        guard let after = engagement else { return }
        await engaging.like(postId: card.postId, liked: after.isLiked, likes: after.likes) { [weak self] in
            guard let self, let current = self.engagement else { return }
            self.apply(current.restoringLike(from: before), postId: card.postId)
        }
    }

    func toggleBookmark() async {
        guard case .card(let card) = phase, let before = engagement else { return }
        apply(before.togglingBookmark(), postId: card.postId)
        guard let after = engagement else { return }
        await engaging.bookmark(postId: card.postId, bookmarked: after.isBookmarked) { [weak self] in
            guard let self, let current = self.engagement else { return }
            self.apply(current.restoringBookmark(from: before), postId: card.postId)
        }
    }

    private func apply(_ next: ContentLinkCardEngagement, postId: String) {
        store.remember(next, forPostId: postId)
        if engagement != next { engagement = next }
    }

    /// La carte montrée dit l'état ; un geste fait sur une autre carte du même
    /// post depuis la dernière lecture l'emporte, jusqu'à la réponse du serveur.
    private func refreshEngagement() {
        guard case .card(let card) = phase else {
            if engagement != nil { engagement = nil }
            return
        }
        let next = store.engagement(forPostId: card.postId) ?? ContentLinkCardEngagement(card: card)
        if engagement != next { engagement = next }
    }

    /// Le compteur de vues n'est une commande que sur MA publication, et seulement
    /// quand la passerelle me sert sa liste (`PublicationViewersAccess`) : sinon le
    /// toucher tombe sur la carte et ouvre la feuille.
    static func viewsOpenViewers(card: ContentCard, viewerId: String?, viewerRole: String?) -> Bool {
        let isAuthor = viewerId.map { !$0.isEmpty && $0 == card.ownerId } ?? false
        guard isAuthor || PublicationViewersAccess.isAdministrator(role: viewerRole) else { return false }
        return PublicationViewersAccess.mayList(postType: card.kind.rawValue, isAuthor: isAuthor, viewerRole: viewerRole)
    }

    /// Le nombre de vues d'une story, d'un post ou d'un réel partagé ne se montre
    /// qu'à son AUTEUR (#24747, directive porteur du 2026-12-19) — ni à un
    /// lecteur, ni à l'administration : sur la carte, c'est une donnée de l'auteur.
    static func showsViewCount(card: ContentCard, viewerId: String?) -> Bool {
        guard let viewerId, !viewerId.isEmpty else { return false }
        return viewerId == card.ownerId
    }

    static func phase(after resolution: ContentCardResolution, current: Phase, excluding excludedPostId: String?) -> Phase {
        switch resolution {
        case .card(let card) where card.postId.lowercased() == excludedPostId?.lowercased():
            return .fallback
        case .card(let card):
            return .card(card)
        case .unavailable(let kind):
            return .unavailable(kind)
        case .notContent:
            return .fallback
        case .failed:
            if case .card = current { return current }
            return .fallback
        }
    }
}
