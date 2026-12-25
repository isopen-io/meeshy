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
/// lu en mémoire puis effacé. La permission affichée peut venir d'un cache : la publication se relit une fois rendue, puis
/// juste avant de sceller : retirée, rien n'est gardé ; illisible, le rendu attend un nouvel essai (#22821).
@MainActor
enum KernelRenderedKeep {
    typealias Reread = @MainActor @Sendable (String) async throws -> APIPost

    typealias Permission = @MainActor @Sendable () async -> KernelKeepPermit

    static let served: Reread = { try await PostService.shared.getPost(postId: $0) }

    static func offers(_ post: FeedPost, mayLeave: Bool) -> Bool {
        guard let work = post.renderedKeepWork else { return false }
        return PostSaveRoute.resolve(for: work, mayLeave: mayLeave) == .renderScene
    }

    static func keep(_ post: FeedPost, coordinator: MediaSaveCoordinator, service: StoryPhotoSaveService = .shared,
                     reread: @escaping Reread = KernelRenderedKeep.served) async {
        guard offers(post, mayLeave: coordinator.mayLeave(nil)), let work = post.renderedKeepWork else { return }
        let postId = post.id, workId = work.id
        let permits: Permission = {
            await permit(of: postId, by: reread) { $0.toFeedPost(preferredLanguages: []).renderedKeepWork?.id == workId }
        }
        await coordinator.keepInKernel(rendering: {
            await permitted(await service.renderSceneFile(of: work), service: service, permits: permits)
        },
                                       provenance: work.kernelProvenance, permits: permits, discard: { service.discardRendered($0) })
    }

    static func keep(_ offer: StoryKernelOffer, coordinator: MediaSaveCoordinator,
                     service: StoryPhotoSaveService = .shared, reread: @escaping Reread = KernelRenderedKeep.served) async {
        switch offer {
        case .files(let requests):
            await coordinator.keepInKernel(requests, source: .publication)
        case .rendered(let story, let author, let provenance):
            let permits: Permission = {
                await permit(of: story.id, by: reread) { post in
                    var current = story
                    current.allowKeeping = post.allowKeeping
                    current.sourceAllowKeeping = post.repostOf?.allowKeeping
                    current.copiesEphemeralSource = post.copiesEphemeralSource || post.repostOf?.copiesEphemeralSource == true
                    return StoryKernelKeep.allowsRendered(current)
                }
            }
            await coordinator.keepInKernel(rendering: {
                await permitted(await service.renderStoryFile(of: story, author: author), service: service, permits: permits)
            },
                                           provenance: provenance, permits: permits, discard: { service.discardRendered($0) })
        }
    }

    /// Un refus que la passerelle a répondu ne changera pas ; tout autre échec ne dit rien de l'auteur.
    private static func permit(of postId: String, by reread: Reread, allows: (APIPost) -> Bool) async -> KernelKeepPermit {
        do {
            return allows(try await reread(postId)) ? .granted : .withdrawn
        } catch MeeshyError.forbidden {
            return .withdrawn
        } catch MeeshyError.server(let status, _) where [403, 404, 410].contains(status) {
            return .withdrawn
        } catch {
            return .unread
        }
    }

    /// Le rendu, sauf si la publication relue ne le permet plus : il s'efface alors et rien n'est gardé. Illisible, elle se
    /// relira avant de sceller.
    private static func permitted(_ file: URL?, service: StoryPhotoSaveService, permits: Permission) async -> URL? {
        guard let file else { return nil }
        guard await permits() != .withdrawn else {
            service.discardRendered(file)
            return nil
        }
        return file
    }
}
