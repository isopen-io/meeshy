import Foundation
import MeeshySDK

/// **Ce qui ôte une publication de l'écran de celui qui agit** (#11535) : sa
/// suppression (par l'auteur, sans motif ; par la modération, avec), ou son
/// passage en PRIVÉ par la modération — seul l'auteur la voit encore. Les deux
/// la font quitter le fil du modérateur : l'hôte applique le même retrait
/// optimiste et le même retour arrière, seul l'appel et le retour diffèrent.
enum PublicationWithdrawal: Sendable {
    case delete(reason: String?)
    case makePrivate(PublicationAudienceChange, via: any PublicationAudienceServiceProviding = PublicationAudienceService())

    func perform(postId: String, with posts: any PostServiceProviding) async throws {
        switch self {
        case .delete(let reason):
            try await posts.delete(postId: postId, reason: reason)
        case .makePrivate(let change, let audience):
            _ = try await audience.setAudience(postId: postId, level: change.level.rawValue, reason: change.reason)
        }
    }

    /// Le retrait, puis toutes les copies que l'app garde du post : le cache du fil sous chacune de ses clés et le
    /// miroir où les cartes de contenu s'amorcent (#19365) — sinon la citation du post retiré se montrait encore.
    func perform(postId: String, with posts: any PostServiceProviding,
                 forgettingIn feedCache: any FeedCacheStoring) async throws {
        try await perform(postId: postId, with: posts)
        await feedCache.removeEverywhere(itemId: postId)
    }

    func successText(deleted: String) -> String {
        switch self {
        case .delete(let reason):
            return ContentRemovalKind.successText(reason: reason, deleted: deleted)
        case .makePrivate(let change, _):
            return Self.madePrivateText(tellsAuthor: change.tellsAuthor)
        }
    }

    func failureText(deleteError: String) -> String {
        switch self {
        case .delete:
            return deleteError
        case .makePrivate:
            return Self.makePrivateFailedText
        }
    }

    static func madePrivateText(tellsAuthor: Bool) -> String {
        guard tellsAuthor else {
            return String(localized: "moderation.private.done.silent", defaultValue: "Publication rendue privée", bundle: .main)
        }
        return String(localized: "moderation.private.done", defaultValue: "Publication rendue privée — l'auteur est prévenu", bundle: .main)
    }

    static var makePrivateFailedText: String {
        String(localized: "moderation.private.error", defaultValue: "Impossible de rendre cette publication privée", bundle: .main)
    }
}
