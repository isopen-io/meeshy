import Foundation
import MeeshySDK

/// **Ce qu'une publication offre au Kernel** (G4, #22451) — tous ses médias
/// gardables, et celui que « Sauvegarder » enregistrerait : le média affiché.
/// Une publication à plusieurs médias demande d'abord « toute la publication ou
/// ce média » ; le texte n'est jamais gardé, les médias se rangent par type.
struct PublicationKernelKeep: Equatable, Identifiable {
    enum Choice: Equatable {
        case whole
        case shown
    }

    let postId: String
    let whole: [PostSaveMedia]
    let shown: PostSaveMedia

    var id: String { postId }

    /// La place du média affiché parmi les médias de la publication, comptée depuis 1.
    var shownPosition: Int {
        (whole.firstIndex(of: shown) ?? 0) + 1
    }

    var asksFirst: Bool { whole.count > 1 }

    func requests(for choice: Choice) -> [MediaSaveRequest] {
        switch choice {
        case .whole: whole.map(\.request)
        case .shown: [shown.request]
        }
    }

    /// Par le même portillon que « Sauvegarder », mais pas par sa route : une
    /// publication qui porte sa scène se SAUVEGARDE rendue en vidéo, alors que
    /// le Kernel garde ses médias. Le média affiché est celui que la surface
    /// joue (`primaryReelDisplayMedia`). Sans média ni portillon ouvert, rien.
    static func resolve(for post: FeedPost, mayLeave: Bool) -> PublicationKernelKeep? {
        guard mayLeave else { return nil }
        let author = post.savedWorkAuthorUsername
        let medias = post.reelDisplayMedia.compactMap { media -> (FeedMedia, PostSaveMedia)? in
            guard let url = media.url, !url.isEmpty else { return nil }
            return (media, PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName, authorUsername: author))
        }
        let shownId = post.primaryReelDisplayMedia?.id
        guard let shown = medias.first(where: { $0.0.id == shownId })?.1 ?? medias.first?.1 else { return nil }
        return PublicationKernelKeep(postId: post.id, whole: medias.map(\.1), shown: shown)
    }
}

/// **Une story se garde par ses médias** (G4) — son texte et ses effets
/// restent sur le serveur.
enum StoryKernelKeep {
    static func requests(for story: StoryItem, authorUsername: String?) -> [MediaSaveRequest] {
        story.media.compactMap { media in
            guard let url = media.url, !url.isEmpty else { return nil }
            return PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName,
                                 authorUsername: authorUsername).request
        }
    }
}

/// Ce que la feuille G6 reçoit : un ou plusieurs médias, en mémoire.
struct KernelKeepBatch: Identifiable {
    let id = UUID()
    var items: [KernelIncoming]
}

extension KernelKeepCopy {
    static var choiceTitle: String {
        String(localized: "kernel.keep.choice.title", defaultValue: "Ajouter quoi au Kernel ?")
    }

    static func wholePublication(count: Int) -> String {
        String(localized: "kernel.keep.choice.whole", defaultValue: "La publication · ses \(count) médias")
    }

    static func shownMedia(position: Int, of count: Int) -> String {
        String(localized: "kernel.keep.choice.shown", defaultValue: "Ce média · \(position) sur \(count)")
    }

    static func kept(count: Int) -> String {
        String(localized: "kernel.keep.done.many", defaultValue: "\(count) médias gardés dans le Kernel")
    }

    static func mediaCount(_ count: Int) -> String {
        String(localized: "kernel.keep.mediaCount", defaultValue: "\(count) médias")
    }

    static var filedByType: String {
        String(localized: "kernel.keep.filedByType", defaultValue: "Chaque média se range selon son type.")
    }
}
