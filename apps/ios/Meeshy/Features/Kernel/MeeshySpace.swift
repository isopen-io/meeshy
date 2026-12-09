import Foundation
import MeeshySDK
import MeeshyUI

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

    /// La famille que la passerelle filtre (`GET /attachments/search?family=`) ; `nil` sans famille.
    var searchFamily: String? {
        switch self {
        case .media: return "media"
        case .audios: return "audio"
        case .documents: return "document"
        case .scenes, .stories, .reels, .posts, .conversations, .kernel: return nil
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
    /// La première ligne du texte de la publication, quand la passerelle la sert.
    var excerpt: String? = nil

    var title: String {
        let kindAndDate = "\(Self.kindLabel(kind)) · \(createdAt.formatted(.dateTime.day().month(.abbreviated)))"
        return excerpt.map { "\($0) · \(kindAndDate)" } ?? kindAndDate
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
                                          items: media.sorted { $0.origin.mediaIndex < $1.origin.mediaIndex },
                                          excerpt: media.lazy.compactMap(\.origin.excerpt).first)
            }
            .sorted { ($0.createdAt, $0.id) > ($1.createdAt, $1.id) }
    }
}

/// **Chercher dans mes publications** (écran P4). La passerelle cherche dans TOUT le texte (`q`, regex `/i` de
/// Mongo : sans casse, sensible aux accents) ; ce qui est servi n'en porte que la première ligne (`excerpt`).
/// Sa réponse se montre donc telle quelle ; le filtre local ne sert que sous le doigt, en attendant la relecture,
/// et suit la même sémantique (sans casse, accents comptés) pour ne pas montrer ce que la passerelle retirera.
nonisolated enum MeeshySpaceSearch {
    /// Ce que la vue montre, et si l'absence de résultat peut se dire (la passerelle a répondu à cette recherche).
    struct Shown: Equatable, Sendable {
        let months: [MeeshySpaceMonth]
        let concluded: Bool
    }

    /// Le champ n'existe que s'il peut trouver quelque chose : une publication servie avec son texte.
    static func isOffered(_ months: [MeeshySpaceMonth]) -> Bool {
        months.contains { $0.sections.contains { $0.excerpt != nil } }
    }

    /// Pendant la relecture, ce que la passerelle a trouvé pour une recherche VOISINE (une lettre de plus ou de moins)
    /// reste : elle cherche dans tout le texte, l'extrait n'en montre que la première ligne, et filtrer sur lui faisait
    /// clignoter une publication trouvée plus bas. Une recherche sans rapport filtre sous le doigt.
    static func shown(_ months: [MeeshySpaceMonth], servedQuery: String, typed: String) -> Shown {
        let needle = normalized(typed)
        let served = normalized(servedQuery)
        guard needle != served else { return Shown(months: months, concluded: true) }
        guard !isNeighbour(needle, of: served) else { return Shown(months: months, concluded: false) }
        return Shown(months: filter(months, query: needle), concluded: false)
    }

    private static func isNeighbour(_ needle: String, of served: String) -> Bool {
        guard !served.isEmpty, !needle.isEmpty else { return false }
        return needle.range(of: served, options: .caseInsensitive) != nil || served.range(of: needle, options: .caseInsensitive) != nil
    }

    static func filter(_ months: [MeeshySpaceMonth], query: String) -> [MeeshySpaceMonth] {
        let needle = normalized(query)
        guard !needle.isEmpty else { return months }
        return months.compactMap { month in
            let kept = month.sections.filter { matches($0, needle: needle) }
            return kept.isEmpty ? nil : MeeshySpaceMonth(id: month.id, title: month.title, year: month.year, sections: kept)
        }
    }

    private static func normalized(_ query: String) -> String { query.trimmingCharacters(in: .whitespaces) }

    private static func matches(_ section: MeeshySpaceSection, needle: String) -> Bool {
        section.excerpt?.range(of: needle, options: [.caseInsensitive]) != nil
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

/// Un mois de scènes, sous son en-tête (« Nov. 2026 »).
nonisolated struct MeeshySpaceMonth: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let year: String
    let sections: [MeeshySpaceSection]
}

extension MeeshySpaceSections {
    /// Les scènes sous leur mois, le plus récent d'abord ; l'ordre des scènes est celui de `group`.
    nonisolated static func months(_ items: [KernelService.SceneMedia], calendar: Calendar = .current) -> [MeeshySpaceMonth] {
        let sections = group(items)
        let keys = sections.map { calendar.dateComponents([.year, .month], from: $0.createdAt) }
        var order: [DateComponents] = []
        keys.forEach { if !order.contains($0) { order.append($0) } }
        return order.map { key in
            let kept = zip(sections, keys).filter { $0.1 == key }.map(\.0)
            return MeeshySpaceMonth(id: String(format: "%04d-%02d", key.year ?? 0, key.month ?? 0),
                                    title: monthTitle(kept[0].createdAt), year: String(key.year ?? 0), sections: kept)
        }
    }

    /// « Nov. 2026 » : le mois abrégé de la langue de l'app, capitale en tête.
    nonisolated static func monthTitle(_ date: Date) -> String {
        let raw = date.formatted(.dateTime.month(.abbreviated).year())
        return raw.prefix(1).uppercased() + raw.dropFirst()
    }
}

/// La clé d'un média Meeshy joint : elle suit le fichier jusqu'à la zone, qui la numérote.
nonisolated enum SourcePieceKey: Equatable, Sendable {
    case scene(String)
    case attachment(String)

    var rawValue: String {
        switch self {
        case .scene(let id): return "scene.\(id)"
        case .attachment(let id): return "attachment.\(id)"
        }
    }
}

/// Ce que fait un toucher sur une tuile de l'onglet Meeshy.
nonisolated enum SourcesTileTap: Equatable, Sendable {
    case join, remove, busy

    /// Retirer passe avant tout : une tuile jointe se retire même pendant qu'une autre se télécharge.
    static func resolve(key: String, attached: [String], isBusy: Bool) -> SourcesTileTap {
        if attached.contains(key) { return .remove }
        return isBusy ? .busy : .join
    }

    /// Le rang de la tuile dans la zone, la loi du panneau d'ajout (K56).
    static func number(of key: String, attached: [String]) -> Int? {
        MeeshyAddPanelSelection(committed: attached).number(of: key)
    }
}
