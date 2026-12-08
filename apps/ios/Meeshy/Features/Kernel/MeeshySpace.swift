import Foundation
import MeeshySDK

/// **Les puces de l'onglet Meeshy** (écran P4, #22448) : ce que l'utilisateur a
/// créé, rangé par scène, puis les médias de ses conversations par famille, puis
/// son Kernel. Une passerelle qui ne sert pas `/me/media-library` (#22601) ne
/// montre aucune puce de scène ; le Kernel suit `KernelEntryAvailability`.
nonisolated enum MeeshySpaceFilter: String, CaseIterable, Sendable {
    case scenes, stories, reels, posts, conversations, media, audios, documents, kernel

    var label: String {
        switch self {
        case .scenes: return String(localized: "meeshySpace.filter.scenes", defaultValue: "Scènes", bundle: .main)
        case .stories: return String(localized: "meeshySpace.filter.stories", defaultValue: "Stories", bundle: .main)
        case .reels: return String(localized: "meeshySpace.filter.reels", defaultValue: "Réels", bundle: .main)
        case .posts: return String(localized: "meeshySpace.filter.posts", defaultValue: "Publications", bundle: .main)
        case .conversations: return String(localized: "meeshySpace.filter.conversations", defaultValue: "Conversations", bundle: .main)
        case .media: return String(localized: "meeshySpace.filter.media", defaultValue: "Médias", bundle: .main)
        case .audios: return String(localized: "meeshySpace.filter.audios", defaultValue: "Audios", bundle: .main)
        case .documents: return String(localized: "meeshySpace.filter.documents", defaultValue: "Documents", bundle: .main)
        case .kernel: return String(localized: "meeshySpace.filter.kernel", defaultValue: "Kernel", bundle: .main)
        }
    }

    static var rowLabel: String {
        String(localized: "meeshySpace.filters", defaultValue: "Filtrer mon espace Meeshy", bundle: .main)
    }

    /// Les genres de scène que la puce lit ; vide pour les conversations et le Kernel.
    var sceneKinds: [KernelService.SceneKind] {
        switch self {
        case .scenes: return [.story, .reel, .post]
        case .stories: return [.story]
        case .reels: return [.reel]
        case .posts: return [.post]
        case .conversations, .media, .audios, .documents, .kernel: return []
        }
    }

    /// Les puces qui cherchent dans les médias de mes conversations, par nom.
    var searchesConversations: Bool {
        switch self {
        case .conversations, .media, .audios, .documents: return true
        case .scenes, .stories, .reels, .posts, .kernel: return false
        }
    }

    /// La famille d'un média de conversation que la puce garde.
    func admits(mimeType: String) -> Bool {
        let visual = mimeType.hasPrefix("image/") || mimeType.hasPrefix("video/")
        let audio = mimeType.hasPrefix("audio/")
        switch self {
        case .media: return visual
        case .audios: return audio
        case .documents: return !visual && !audio
        case .conversations, .scenes, .stories, .reels, .posts, .kernel: return true
        }
    }

    /// L'origine de `SourcesSheet` que la puce montre.
    var source: SourcesSheet.Source {
        switch self {
        case .scenes, .stories, .reels, .posts: return .scenes
        case .conversations, .media, .audios, .documents: return .conversations
        case .kernel: return .kernel
        }
    }

    /// Ce qui ne peut pas agir n'apparaît pas (loi 3).
    static func available(mediaLibrary: GatewayCapabilityVerdict, kernelShown: Bool) -> [MeeshySpaceFilter] {
        allCases.filter { filter in
            switch filter {
            case .kernel: return kernelShown
            case .scenes, .stories, .reels, .posts: return mediaLibrary != .absent
            case .conversations, .media, .audios, .documents: return true
            }
        }
    }

    /// La puce montrée : celle qu'on a touchée si elle est encore servie, sinon la première servie.
    static func shown(chosen: MeeshySpaceFilter, among available: [MeeshySpaceFilter]) -> MeeshySpaceFilter {
        available.contains(chosen) ? chosen : (available.first ?? .conversations)
    }
}

/// Une scène et ses médias, dans leur ordre.
nonisolated struct MeeshySpaceSection: Identifiable, Equatable, Sendable {
    let id: String
    let kind: KernelService.SceneKind
    let createdAt: Date
    let items: [KernelService.SceneMedia]

    var title: String {
        "\(Self.kindLabel(kind)) · \(createdAt.formatted(.dateTime.day().month(.abbreviated)))"
    }

    static func kindLabel(_ kind: KernelService.SceneKind) -> String {
        switch kind {
        case .story: return String(localized: "meeshySpace.kind.story", defaultValue: "Story", bundle: .main)
        case .reel: return String(localized: "meeshySpace.kind.reel", defaultValue: "Réel", bundle: .main)
        case .post: return String(localized: "meeshySpace.kind.post", defaultValue: "Publication", bundle: .main)
        }
    }

    static func kind(of type: String) -> KernelService.SceneKind {
        switch type.uppercased() {
        case "REEL": return .reel
        case "POST": return .post
        default: return .story
        }
    }
}

/// Les médias servis, réunis par scène : la plus récente d'abord, chaque média une seule fois.
nonisolated enum MeeshySpaceSections {
    static func group(_ items: [KernelService.SceneMedia]) -> [MeeshySpaceSection] {
        var seen = Set<String>()
        let unique = items.filter { seen.insert($0.id).inserted }
        return Dictionary(grouping: unique, by: \.origin.postId)
            .map { postId, media in
                let first = media[0].origin
                return MeeshySpaceSection(id: postId, kind: MeeshySpaceSection.kind(of: first.type), createdAt: first.createdAt,
                                          items: media.sorted { $0.origin.mediaIndex < $1.origin.mediaIndex })
            }
            .sorted { ($0.createdAt, $0.id) > ($1.createdAt, $1.id) }
    }
}

/// Lire plusieurs genres à la fois : un genre en échec ne retire pas les autres ; tous en échec, l'échec se dit.
nonisolated enum MeeshySpaceScenes {
    static func load(kinds: [KernelService.SceneKind],
                     fetch: @escaping @Sendable (KernelService.SceneKind) async throws -> [KernelService.SceneMedia])
        async throws -> [KernelService.SceneMedia] {
        let results = await withTaskGroup(of: (Int, Result<[KernelService.SceneMedia], Error>).self) { group in
            for (index, kind) in kinds.enumerated() {
                group.addTask {
                    do { return (index, .success(try await fetch(kind))) } catch { return (index, .failure(error)) }
                }
            }
            var collected: [(Int, Result<[KernelService.SceneMedia], Error>)] = []
            for await result in group { collected.append(result) }
            return collected.sorted { $0.0 < $1.0 }.map(\.1)
        }
        let served = results.compactMap { try? $0.get() }
        if served.isEmpty, case .failure(let error)? = results.first { throw error }
        return served.flatMap { $0 }
    }
}
