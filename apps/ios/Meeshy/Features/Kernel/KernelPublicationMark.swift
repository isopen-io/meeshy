import Foundation
import MeeshySDK

/// **Ce qu'« Ajouter au Kernel » garde d'une publication** (#26059) : son lien et la date, jamais une copie. La même règle
/// vaut pour toutes, les miennes comprises, avec ou sans média : la carte se relit en direct, sous les droits du lecteur.
struct KernelPublicationMark: Equatable, Sendable {
    let postId: String
    /// Le genre servi (`POST`, `REEL`, `STORY`…).
    let type: String
    /// Ce que la feuille en dit, en mémoire : ni l'un ni l'autre n'entre dans le Kernel.
    let author: String
    let excerpt: String?

    init(postId: String, type: String?, author: String, excerpt: String?) {
        self.postId = postId
        self.type = type.flatMap { $0.isEmpty ? nil : $0.uppercased() } ?? "POST"
        self.author = author
        let line = excerpt?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        self.excerpt = line.isEmpty ? nil : line
    }
}

extension KernelPublicationMark {
    /// Pas encore envoyée, la publication n'a pas d'adresse à garder.
    @MainActor
    init?(_ post: FeedPost) {
        guard !post.id.isEmpty, !PendingPublicationMarker.isPending(postId: post.id) else { return nil }
        self.init(postId: post.id, type: post.type, author: post.author, excerpt: post.displayContent)
    }

    @MainActor
    init?(_ story: StoryItem, in group: StoryGroup?) {
        guard !story.id.isEmpty, !PendingStoryMarker.isPending(storyId: story.id) else { return nil }
        self.init(postId: story.id, type: "STORY", author: group?.username ?? "", excerpt: story.content)
    }

    /// Une scène de l'onglet Meeshy : sa publication entière, quel que soit le média touché.
    init(_ media: KernelService.SceneMedia, author: String) {
        self.init(postId: media.origin.postId, type: media.origin.type, author: author, excerpt: media.origin.excerpt)
    }
}

extension KernelKeptPreparer {
    /// Un signet se fige sans rien lire : ni réseau, ni fichier, ni portillon à relire.
    static func prepare(_ mark: KernelPublicationMark, account: String?, now: Date = Date()) -> KernelKeptPreparation {
        let link = KernelKeptLink(.post(id: mark.postId, type: mark.type), keptAt: KernelKeptComposer.instant(now))
        guard let account, case .ready(let draft) = KernelKeptDraft.compose(link, account: account, addedAt: now) else {
            return .refused(KernelVaultModel.message(for: KernelCrypto.Failure.malformed))
        }
        return .ready(KernelKeptParcel(draft: draft, messageId: mark.postId, author: mark.author, excerpt: mark.excerpt,
                                       messageType: mark.type, shape: .text, thumbnail: nil, categories: [],
                                       recheck: { nil }, subject: .publication))
    }
}

/// Les mots des signets (#26059).
enum KernelBookmarkCopy {
    static var folder: String { String(localized: "kernel.bookmark.folder", defaultValue: "Publications") }
    static var linkOnly: String { String(localized: "kernel.bookmark.linkOnly", defaultValue: "Un lien privé, pas une copie.") }
    static var kept: String { String(localized: "kernel.bookmark.done", defaultValue: "Lien gardé dans le Kernel") }
    static var notKept: String { String(localized: "kernel.bookmark.notKept", defaultValue: "Lien non gardé. Recommence depuis la publication.") }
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
    static var deleteQuestion: String {
        String(localized: "kernel.bookmark.delete.question", defaultValue: "Retirer ce lien du Kernel ? La publication, elle, ne change pas.")
    }

    static var open: String { String(localized: "kernel.bookmark.open", defaultValue: "Ouvrir") }
    static var deleted: String { String(localized: "kernel.bookmark.deleted", defaultValue: "Publication supprimée") }
    static var unavailable: String { String(localized: "kernel.bookmark.unavailable", defaultValue: "Publication indisponible") }
    static var unreachable: String { String(localized: "kernel.bookmark.unreachable", defaultValue: "Impossible de charger") }
    static var signedOut: String { String(localized: "kernel.bookmark.signedOut", defaultValue: "Reconnecte-toi pour la voir") }

    static func kind(_ type: String) -> String {
        switch type.uppercased() {
        case "STORY": String(localized: "content.kind.story", defaultValue: "Story")
        case "REEL": String(localized: "content.kind.reel", defaultValue: "Réel")
        case "STATUS": String(localized: "content.kind.mood", defaultValue: "Humeur")
        default: String(localized: "content.kind.post", defaultValue: "Publication")
        }
    }

    static func symbol(_ type: String) -> String {
        switch type.uppercased() {
        case "STORY": "circle.dashed"
        case "REEL": "play.rectangle.fill"
        case "STATUS": "face.smiling"
        default: "square.text.square.fill"
        }
    }
}
