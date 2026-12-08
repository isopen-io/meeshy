import Foundation
import MeeshySDK

/// **Ce qu'une publication offre au Kernel** (G4, #22451) — ses médias
/// gardables, et le média que l'hôte AFFICHE quand il le sait. Une publication
/// à plusieurs médias dont l'hôte connaît le média affiché demande d'abord
/// « toute la publication ou ce média » ; le texte n'est jamais gardé, les
/// médias se rangent par type.
struct PublicationKernelKeep: Equatable, Identifiable {
    enum Choice: Equatable {
        case whole
        case shown
    }

    let postId: String
    let whole: [PostSaveMedia]
    let shown: PostSaveMedia?

    var id: String { postId }

    /// La place du média affiché parmi les médias de la publication, comptée depuis 1.
    var shownPosition: Int? {
        shown.flatMap { whole.firstIndex(of: $0) }.map { $0 + 1 }
    }

    var asksFirst: Bool { whole.count > 1 && shown != nil }

    func requests(for choice: Choice) -> [MediaSaveRequest] {
        switch choice {
        case .whole: whole.map(\.request)
        case .shown: shown.map { [$0.request] } ?? []
        }
    }

    /// Par le même portillon que « Sauvegarder ». Une publication COMPOSÉE
    /// (scène, effets) ne livre ses fichiers bruts qu'à son auteur : dans une
    /// scène, recadrage et coupe ne sont que des bornes (`StoryMediaObject.crop`,
    /// `sourceStart`), et le fichier servi est la source ENTIÈRE — ce que
    /// l'auteur a masqué y est. « Sauvegarder » la rend ; le Kernel d'un autre
    /// n'en reçoit rien. « Ce média » n'existe que si l'hôte dit lequel il montre.
    static func resolve(for post: FeedPost, mayLeave: Bool, viewerId: String?,
                        shownMediaId: String? = nil) -> PublicationKernelKeep? {
        guard mayLeave, post.mayLeaveRawToKernel(viewerId: viewerId) else { return nil }
        let author = post.savedWorkAuthorUsername
        let medias = post.reelDisplayMedia.compactMap { media -> (FeedMedia, PostSaveMedia)? in
            guard let url = media.url, !url.isEmpty else { return nil }
            return (media, PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName, authorUsername: author))
        }
        guard !medias.isEmpty else { return nil }
        let shown = medias.count == 1 ? medias.first?.1 : medias.first(where: { $0.0.id == shownMediaId })?.1
        return PublicationKernelKeep(postId: post.id, whole: medias.map(\.1), shown: shown)
    }
}

extension FeedPost {
    /// Les médias que `reelDisplayMedia` rend : ceux du post, ou ceux du post
    /// repartagé quand le repartage est nu — leur auteur et leur scène suivent.
    fileprivate func mayLeaveRawToKernel(viewerId: String?) -> Bool {
        let borrowed = media.isEmpty && !(repost?.media.isEmpty ?? true)
        let composed = storyEffects != nil || (borrowed && repost?.storyEffects != nil)
        guard composed else { return true }
        let owner = borrowed ? repost?.authorId : authorId
        guard let viewerId, !viewerId.isEmpty else { return false }
        return owner == viewerId
    }
}

/// **Une story se garde par ses médias** (G4) — son texte et ses effets
/// restent sur le serveur. Une story est une scène : ses médias portent
/// recadrage et coupe en bornes, la source entière part. Seul son auteur la
/// garde ; aucune permission de sortie de l'auteur n'est servie pour les autres.
enum StoryKernelKeep {
    static func requests(for story: StoryItem, authorUsername: String?, isOwnStory: Bool) -> [MediaSaveRequest] {
        guard isOwnStory else { return [] }
        return story.media.compactMap { media in
            guard let url = media.url, !url.isEmpty else { return nil }
            return PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName,
                                 authorUsername: authorUsername).request
        }
    }
}

/// **La boucle de « Chiffrer et garder »** : reprend au premier média non
/// gardé et s'arrête au premier refus. Rend combien sont gardés — un nouvel
/// essai repart de là, il ne double rien.
@MainActor
enum KernelKeepRun {
    static func resume(_ items: [KernelIncoming], from kept: Int,
                       add: (KernelIncoming) async -> Bool) async -> Int {
        var kept = kept
        while kept < items.count {
            guard await add(items[kept]) else { return kept }
            kept += 1
        }
        return kept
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

    /// L'échec d'un lot dit aussi ce qui est déjà gardé.
    static func failure(_ message: String, kept: Int, of total: Int) -> String {
        guard kept > 0 else { return message }
        return message + "\n" + String(localized: "kernel.keep.partial", defaultValue: "\(kept) sur \(total) déjà gardés")
    }

    static var batchTooLarge: String {
        String(localized: "kernel.keep.batchTooLarge", defaultValue: "Ces médias sont trop volumineux pour le Kernel en une fois.")
    }

    static var filedByType: String {
        String(localized: "kernel.keep.filedByType", defaultValue: "Chaque média se range selon son type.")
    }
}
