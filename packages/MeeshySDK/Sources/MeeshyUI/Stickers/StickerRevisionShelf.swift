import SwiftUI
import MeeshySDK

// MARK: - Les packs installés que l'hôte sert à la feuille (#23147)

/// **Ce que l'app injecte pour que la feuille se nourrisse des packs INSTALLÉS** : l'étagère des versions
/// installées (`StickerInstalledShelf`), le prisme du lecteur et les libellés que `StickerRefView` dit, et ce que
/// fait un sticker choisi — l'hôte le reçoit PAR SA RÉFÉRENCE, avec l'échelle de pose (`StickerReferencePick`).
///
/// Injectée, elle REMPLACE ce que la feuille lisait du catalogue intégré et du catalogue d'hier (Mee, catalogue
/// Meeshy, packs de tiers) : un pack retiré quitte l'étagère, et rien ne se range deux fois. Sans injection, la
/// feuille garde ses sources d'hier (loi 4) : l'hôte ne la sert que là où il sait envoyer une référence.
public struct StickerRevisionShelf {
    public let shelf: StickerInstalledShelf
    public let prism: [String]
    public let labels: StickerRefLabels
    public let onPick: (StickerReferencePick) -> Void

    public init(shelf: StickerInstalledShelf, prism: [String], labels: StickerRefLabels,
                onPick: @escaping (StickerReferencePick) -> Void) {
        self.shelf = shelf
        self.prism = prism
        self.labels = labels
        self.onPick = onPick
    }

    /// Les cases de l'étagère, dans son ordre : Mee et Meo, puis les autres packs, puis les gabarits.
    public var items: [StickerShelfItem] {
        (shelf.meeshyCharacterPacks + shelf.otherPacks + (shelf.templates.map { [$0] } ?? []))
            .flatMap(\.items).map(StickerShelfItem.packRef)
    }

    /// Un favori ou un récent par référence se dessine-t-il ici ? Sans cible (pack retiré), il est ignoré.
    public func draws(_ identity: String) -> Bool {
        shelf.item(identity: identity) != nil
    }

    /// Les favoris ou les récents tels que cette étagère les dessine : une entrée héritée traduite (#23142) prend
    /// la place de sa référence quand l'étagère la dessine.
    public func resolving(_ entries: [StickerUsageEntry], _ usage: StickerUsageStore) -> [StickerUsageEntry] {
        usage.resolvingRefs(entries, draws: draws)
    }

    /// Les humeurs présentes, dans l'ordre de la loi.
    public var moodOrder: [String] { shelf.index.moods }

    /// Le libellé d'une humeur dans la langue du lecteur.
    public func moodTitle(_ mood: String) -> String? {
        prism.lazy.compactMap { shelf.index.document(for: $0)?.moods[mood]?.label }.first
    }

    /// Les cases que la requête appelle par le sens (`StickerShelfItem.id`).
    public func hits(for query: String) -> Set<String> {
        Set(shelf.hits(for: query).compactMap { shelf.item(identity: $0) }.map { StickerShelfItem.packRef($0).id })
    }
}

/// **Un sticker choisi par sa référence, et l'échelle à laquelle une scène le pose (#23147)** — décidée par la
/// feuille, le seul site qui connaît l'item : un gabarit ou un item à zones garde l'échelle de référence, le reste
/// se pose en grand. Une conversation n'en lit que la référence.
nonisolated public struct StickerReferencePick: Equatable, Sendable {
    public let reference: StickerReference
    public let sceneScale: Double

    public init(reference: StickerReference, sceneScale: Double = StorySticker.posedScale) {
        self.reference = reference
        self.sceneScale = sceneScale
    }

    /// Le choix d'un item de l'étagère : son échelle se lit sur l'item.
    public init(item: StickerInstalledShelfItem, reference: StickerReference) {
        self.init(reference: reference,
                  sceneScale: item.posesAtReferenceScale ? StorySticker.referenceScale : StorySticker.posedScale)
    }
}

public struct StickerRevisionShelfKey: EnvironmentKey {
    public static let defaultValue: StickerRevisionShelf? = nil
}

extension EnvironmentValues {
    public var stickerRevisionShelf: StickerRevisionShelf? {
        get { self[StickerRevisionShelfKey.self] }
        set { self[StickerRevisionShelfKey.self] = newValue }
    }
}

extension View {
    public func stickerRevisionShelfProvided(_ shelf: StickerRevisionShelf?) -> some View {
        environment(\.stickerRevisionShelf, shelf)
    }
}
