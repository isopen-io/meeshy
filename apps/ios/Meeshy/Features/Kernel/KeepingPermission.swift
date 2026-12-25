import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La permission de garder le RENDU d'une publication** (#22821) — son auteur la donne à la composition,
/// et la change ensuite depuis le menu ⋯ de sa publication.
@MainActor
final class KeepingPermission: ObservableObject {
    nonisolated deinit {}

    static let shared = KeepingPermission()

    /// Fermé : d'une publication, le Kernel d'iOS ne garde plus que le lien (#26059), la permission ne se donne donc plus.
    /// Déjà donnée, elle reste au menu pour se RETIRER : l'application Android copie encore le rendu qu'elle autorise.
    nonisolated static let isServed = false

    /// Ce que l'auteur vient d'écrire, en attendant que la publication resservie le porte.
    @Published private(set) var written: [String: Bool] = [:]
    private let service: PostServiceProviding
    private let refused: @MainActor () -> Void

    init(service: PostServiceProviding = PostService.shared,
         refused: @escaping @MainActor () -> Void = { FeedbackToastManager.shared.showError(Copy.failure) }) {
        self.service = service
        self.refused = refused
    }

    func isAllowed(_ postId: String, served: Bool) -> Bool { written[postId] ?? served }

    /// Les gestes d'une publication : le dernier seul compte, et ils partent l'un après l'autre.
    private struct Gestures {
        var last = 0
        var tail: Task<Void, Never>?
        /// Le dernier état que la passerelle a écrit : ce qu'un refus remet.
        var confirmed: Bool?
    }

    private var gestures: [String: Gestures] = [:]

    /// Optimiste ; l'état ÉCRIT par la passerelle fait foi, un refus remet le dernier écrit et le dit. Un geste
    /// que le suivant a remplacé ne touche plus à l'état affiché : la réponse la plus ancienne ne gagne jamais.
    func set(_ allowed: Bool, on postId: String) async {
        var mine = gestures[postId] ?? Gestures()
        mine.last += 1
        let rank = mine.last
        let previous = mine.tail
        let turn = Task { [weak self] in
            await previous?.value
            guard let self else { return }
            await self.write(allowed, on: postId, rank: rank)
        }
        mine.tail = turn
        gestures[postId] = mine
        written[postId] = allowed
        await turn.value
    }

    private func write(_ allowed: Bool, on postId: String, rank: Int) async {
        guard gestures[postId]?.last == rank else { return }
        do {
            let applied = try await service.setAllowKeeping(postId: postId, allowed: allowed)
            gestures[postId]?.confirmed = applied
            if gestures[postId]?.last == rank { written[postId] = applied }
        } catch {
            guard gestures[postId]?.last == rank else { return }
            written[postId] = gestures[postId]?.confirmed
            refused()
        }
    }

    /// L'auteur seul, et seulement sur une œuvre à lui qui se compose : un média sans scène se garde déjà tel
    /// quel, une republication suit la permission de l'original.
    nonisolated static func isOffered(for post: FeedPost, viewerId: String?, isServed: Bool = isServed) -> Bool {
        guard isServed || post.allowKeeping, let viewerId, !viewerId.isEmpty, viewerId == post.authorId, post.repost == nil,
              !post.isRepostSourceUnavailable, !post.copiesEphemeralSource else { return false }
        return post.storyEffects != nil || post.storyEffectsUndecodable
    }

    nonisolated static func isOffered(for story: StoryItem?, isOwnStory: Bool, isServed: Bool = isServed) -> Bool {
        guard let story, isOwnStory, isServed || story.allowKeeping == true else { return false }
        return story.repostOfId == nil && story.originalRepostOfId == nil && story.copiesEphemeralSource != true
    }

    nonisolated enum Copy {
        static let symbol = "lock.square"
        static var allow: String {
            String(localized: "publication.keeping.allow", defaultValue: "Autoriser à garder dans le Kernel", bundle: .main)
        }
        static var hint: String {
            String(localized: "publication.keeping.hint",
                   defaultValue: "Les autres gardent le rendu de cette publication, jamais tes fichiers d'origine.", bundle: .main)
        }
        static var failure: String {
            String(localized: "publication.keeping.error", defaultValue: "Impossible de modifier cette permission", bundle: .main)
        }
    }
}

/// La coche du menu ⋯ de MA publication. L'hôte ne la monte que si `KeepingPermission.isOffered`.
struct KeepingPermissionMenuItem: View {
    let postId: String
    let served: Bool
    @ObservedObject var permission: KeepingPermission

    var body: some View {
        Toggle(isOn: Binding(get: { permission.isAllowed(postId, served: served) },
                             set: { allowed in Task { await permission.set(allowed, on: postId) } })) {
            Label(KeepingPermission.Copy.allow, systemImage: KeepingPermission.Copy.symbol)
        }
        .accessibilityHint(KeepingPermission.Copy.hint)
        .accessibilityIdentifier("post.keeping.permission")
    }
}

extension KeepingPermissionMenuItem {
    /// L'entrée, quand elle s'offre pour `post` — rien sinon.
    @MainActor @ViewBuilder
    static func offered(for post: FeedPost?) -> some View {
        if let post, KeepingPermission.isOffered(for: post, viewerId: AuthManager.shared.currentUser?.id) {
            KeepingPermissionMenuItem(postId: post.id, served: post.allowKeeping, permission: .shared)
        }
    }
}
