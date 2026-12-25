import Foundation
import MeeshySDK

/// **Le RENDU d'une œuvre composée se garde quand son auteur le permet** (#22821). Dans une scène, recadrage
/// et coupe ne sont que des bornes : le fichier servi est la source ENTIÈRE. Ce qui entre dans le Kernel d'un
/// autre est donc ce que « Enregistrer » rend, jamais un fichier de la publication.
nonisolated extension FeedPost {
    /// L'œuvre dont le rendu peut se garder : la publication elle-même, ou la source d'un repartage NU, dont
    /// la permission est celle de l'original. Une copie d'une source éphémère, une source retirée ou elle-même
    /// repartagée, une republication qui porte ses propres fichiers : jamais.
    var renderedKeepWork: FeedPost? {
        guard !isRepostSourceUnavailable, !copiesEphemeralSource else { return nil }
        guard let repost else { return allowKeeping ? self : nil }
        guard repost.allowKeeping, showsTheRepostFiles, storyEffects == nil,
              repost.originalRepostOfId == nil, !repost.copiesEphemeralSource else { return nil }
        var source = FeedPost(id: repost.id, author: repost.author, authorId: repost.authorId,
                              authorUsername: repost.authorUsername, authorAvatarURL: repost.authorAvatarURL,
                              type: repost.type, content: repost.content, timestamp: repost.timestamp,
                              media: repost.media, originalLanguage: repost.originalLanguage)
        source.storyEffects = repost.storyEffects
        source.authorRing = repost.authorRing
        source.allowKeeping = true
        return source
    }
}

/// Ce que le lecteur de stories remet au Kernel : les fichiers de MA story, ou le rendu de celle d'un autre.
enum StoryKernelOffer {
    case files([MediaSaveRequest])
    case rendered(StoryItem, author: StoryExportAuthor?, provenance: KernelProvenance)
}

extension StoryKernelKeep {
    static func offer(for story: StoryItem, in group: StoryGroup?, viewerId: String?) -> StoryKernelOffer? {
        let files = requests(for: story, in: group, viewerId: viewerId)
        guard files.isEmpty else { return .files(files) }
        guard let group, let viewerId, !viewerId.isEmpty, allowsRendered(story) else { return nil }
        return .rendered(story, author: StoryExportAuthor.served(from: group),
                         provenance: KernelProvenance(author: story.repostAuthorName ?? group.username, date: story.createdAt))
    }

    /// Une story repartagée montre l'œuvre de sa source : seule la permission de celle-ci compte.
    static func allowsRendered(_ story: StoryItem) -> Bool {
        guard story.copiesEphemeralSource != true else { return false }
        guard let sourceId = story.repostOfId else {
            return story.originalRepostOfId == nil && story.allowKeeping == true
        }
        return (story.originalRepostOfId ?? sourceId) == sourceId && story.sourceAllowKeeping == true
    }
}

/// **Garder le rendu** : le chemin de « Enregistrer », jusqu'au fichier temporaire que Meeshy possède ; il est
/// lu en mémoire puis effacé.
@MainActor
enum KernelRenderedKeep {
    static func offers(_ post: FeedPost, mayLeave: Bool) -> Bool {
        guard let work = post.renderedKeepWork else { return false }
        return PostSaveRoute.resolve(for: work, mayLeave: mayLeave) == .renderScene
    }

    static func keep(_ post: FeedPost, coordinator: MediaSaveCoordinator, service: StoryPhotoSaveService = .shared) async {
        guard offers(post, mayLeave: coordinator.mayLeave(nil)), let work = post.renderedKeepWork else { return }
        await coordinator.keepInKernel(rendering: { await service.renderSceneFile(of: work) },
                                       provenance: work.kernelProvenance, discard: { service.discardRendered($0) })
    }

    static func keep(_ offer: StoryKernelOffer, coordinator: MediaSaveCoordinator,
                     service: StoryPhotoSaveService = .shared) async {
        switch offer {
        case .files(let requests):
            await coordinator.keepInKernel(requests, source: .publication)
        case .rendered(let story, let author, let provenance):
            await coordinator.keepInKernel(rendering: { await service.renderStoryFile(of: story, author: author) },
                                           provenance: provenance, discard: { service.discardRendered($0) })
        }
    }
}
