import Foundation
import MeeshySDK

/// **Ce qu'« Ajouter au Kernel » garde d'une publication** (#26059) : son lien et la date, jamais une copie. La même règle
/// vaut pour toutes, les miennes comprises, avec ou sans média : la carte se relit en direct, sous les droits du lecteur.
struct KernelPublicationMark: Equatable, Sendable {
    let postId: String
    /// Le genre servi (`POST`, `REEL`, `STORY`…).
    let type: String
    /// Ce que la feuille en dit, en mémoire : rien de cela n'entre dans le Kernel.
    let author: String
    let excerpt: String?
    let date: Date?

    init(postId: String, type: String?, author: String, excerpt: String?, date: Date? = nil) {
        self.postId = postId
        self.type = type.flatMap { $0.isEmpty ? nil : $0.uppercased() } ?? "POST"
        self.author = author
        let line = excerpt?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        self.excerpt = line.isEmpty ? nil : line
        self.date = date
    }
}

extension KernelPublicationMark {
    /// Pas encore envoyée, la publication n'a pas d'adresse à garder.
    @MainActor
    init?(_ post: FeedPost) {
        guard !post.id.isEmpty, !PendingPublicationMarker.isPending(postId: post.id) else { return nil }
        self.init(postId: post.id, type: post.type, author: post.author, excerpt: post.displayContent, date: post.timestamp)
    }

    @MainActor
    init?(_ story: StoryItem, in group: StoryGroup?) {
        guard !story.id.isEmpty, !PendingStoryMarker.isPending(storyId: story.id) else { return nil }
        self.init(postId: story.id, type: "STORY", author: group?.username ?? "", excerpt: story.content, date: story.createdAt)
    }

    /// Une scène de l'onglet Meeshy : sa publication entière, quel que soit le média touché. La copie de la story d'un
    /// autre n'est pas l'œuvre de `author` : personne n'est nommé (#26502).
    init(_ media: KernelService.SceneMedia, author: String) {
        self.init(postId: media.origin.postId, type: media.origin.type,
                  author: media.origin.copiesAnotherOnesWork ? "" : author, excerpt: media.origin.excerpt,
                  date: media.origin.createdAt)
    }
}

extension KernelKeptPreparer {
    static func prepare(_ mark: KernelPublicationMark, account: String?, now: Date = Date()) -> KernelKeptPreparation {
        prepare(link: .post(id: mark.postId, type: mark.type), id: mark.postId, type: mark.type, title: mark.author,
                excerpt: mark.excerpt, subject: .publication, date: mark.date, account: account, now: now)
    }

    /// Un signet se fige sans rien lire : ni réseau, ni fichier, ni portillon à relire.
    static func prepare(link target: KernelKeptLink.Target, id: String, type: String, title: String, excerpt: String?,
                        subject: KernelKeptParcel.Subject, date: Date? = nil, account: String?, now: Date) -> KernelKeptPreparation {
        let link = KernelKeptLink(target, keptAt: KernelKeptComposer.instant(now))
        guard let account, case .ready(let draft) = KernelKeptDraft.compose(link, account: account, addedAt: now) else {
            return .refused(KernelVaultModel.message(for: KernelCrypto.Failure.malformed))
        }
        return .ready(KernelKeptParcel(draft: draft, messageId: id, author: title, excerpt: excerpt,
                                       messageType: type, shape: .text, thumbnail: nil, categories: [],
                                       recheck: { nil }, subject: subject, date: date))
    }
}

/// Les mots des signets (#26059).
enum KernelBookmarkCopy {
    static var folder: String { String(localized: "kernel.bookmark.folder", defaultValue: "Publications") }
    static var communities: String { String(localized: "communities.title", defaultValue: "Communautés") }
    static func folder(_ subject: KernelKeptParcel.Subject) -> String { subject == .community ? communities : folder }
    static var linkOnly: String { String(localized: "kernel.bookmark.linkOnly", defaultValue: "Un lien privé, pas une copie.") }
    static var kept: String { String(localized: "kernel.bookmark.done", defaultValue: "Lien gardé dans le Kernel") }
    static var notKept: String { String(localized: "kernel.bookmark.notKept", defaultValue: "Lien non gardé. Recommence depuis la publication.") }
    static var communityNotKept: String {
        String(localized: "kernel.bookmark.community.notKept", defaultValue: "Lien non gardé. Recommence depuis la communauté.")
    }
    static var maybeKept: String {
        String(localized: "kernel.bookmark.maybeKept", defaultValue: "Ce lien est peut-être déjà gardé. Réessaie : il ne sera pas gardé deux fois.")
    }
    static var inProgress: String { String(localized: "kernel.bookmark.inProgress", defaultValue: "Ce lien est en train d'être gardé.") }
    static var unconfirmed: String {
        String(localized: "kernel.bookmark.unconfirmed", defaultValue: "Impossible de vérifier si le lien est gardé. Regarde dans ton Kernel.")
    }

    static var empty: String {
        String(localized: "kernel.bookmark.empty", defaultValue: "« Ajouter au Kernel » sur une publication ou une story garde son lien ici")
    }
    static var communitiesEmpty: String {
        String(localized: "kernel.bookmark.community.empty", defaultValue: "« Ajouter au Kernel » sur une communauté garde son lien ici")
    }
    static var communityDeleteQuestion: String {
        String(localized: "kernel.bookmark.community.delete.question", defaultValue: "Retirer ce lien du Kernel ? La communauté, elle, ne change pas.")
    }
    static var deleteQuestion: String {
        String(localized: "kernel.bookmark.delete.question", defaultValue: "Retirer ce lien du Kernel ? La publication, elle, ne change pas.")
    }

    static var open: String { String(localized: "kernel.bookmark.open", defaultValue: "Ouvrir") }
    static var deleted: String { String(localized: "kernel.bookmark.deleted", defaultValue: "Publication supprimée") }
    static func unavailable(_ type: String) -> String {
        type == KernelCommunityMark.type
            ? String(localized: "kernel.bookmark.community.unavailable", defaultValue: "Communauté indisponible")
            : String(localized: "kernel.bookmark.unavailable", defaultValue: "Publication indisponible")
    }
    static var unreachable: String { String(localized: "kernel.bookmark.unreachable", defaultValue: "Impossible de charger") }
    static var signedOut: String { String(localized: "kernel.bookmark.signedOut", defaultValue: "Reconnecte-toi pour la voir") }

    static func kind(_ type: String) -> String {
        switch type.uppercased() {
        case "STORY": String(localized: "content.kind.story", defaultValue: "Story")
        case "REEL": String(localized: "content.kind.reel", defaultValue: "Réel")
        case "STATUS": String(localized: "content.kind.mood", defaultValue: "Humeur")
        case KernelCommunityMark.type: String(localized: "conversation.type.community", defaultValue: "Communauté")
        default: String(localized: "content.kind.post", defaultValue: "Publication")
        }
    }

    static func symbol(_ type: String) -> String {
        switch type.uppercased() {
        case "STORY": "circle.dashed"
        case "REEL": "play.rectangle.fill"
        case "STATUS": "face.smiling"
        case KernelCommunityMark.type: "person.3.fill"
        default: "square.text.square.fill"
        }
    }
}
