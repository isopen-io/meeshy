import MeeshySDK
import MeeshyUI
import SwiftUI

/// K2 (#22450, refait par #23820) — les puces du Kernel ouvert FILTRENT un seul
/// contenu : « Récents » (photos et vidéos), puis un type par dossier, puis
/// « Réglages », qui ouvre les réglages au lieu de filtrer (une action, jamais la
/// puce choisie). Aucune carte de dossier à ouvrir : le type est un filtre.
/// « Réglages » est ÉPINGLÉE hors du défilement : la seule porte des réglages
/// du Kernel reste à l'écran quelle que soit la largeur ou la taille du texte.
nonisolated enum KernelHomeChip: Hashable, Sendable {
    case recents
    /// Les chats protégés rangés ici (#26777).
    case chats
    case images
    case videos
    case documents
    case music
    /// Les messages gardés (#26055) : un dossier à part, sans code propre.
    case messages
    /// Les liens des publications gardées (#26059), dans le même dossier que les messages.
    case publications
    /// Les liens des communautés gardées (#26059).
    case communities
    case settings

    /// Ce qui défile : les puces qui filtrent.
    static let scrolling: [KernelHomeChip] = [.recents, .images, .videos, .documents, .music]
    /// « Conversations », « Publications » et « Communautés » ne sont là que si ce serveur sait en garder. Quand on choisit une pièce à
    /// envoyer, elles se lisent seulement. Elles suivent « Récents » : au bout de la rangée, elles resteraient hors de
    /// l'écran à l'ouverture.
    static func scrolling(servesMessages: Bool, showsChats: Bool = false) -> [KernelHomeChip] {
        var chips: [KernelHomeChip] = [.recents]
        if showsChats { chips.append(.chats) }
        if servesMessages { chips += [.messages, .publications, .communities] }
        return chips + scrolling.dropFirst()
    }
    /// Ce qui ne défile jamais : l'action.
    static let pinned: [KernelHomeChip] = [.settings]
    /// Le Kernel s'ouvre sur ses Récents.
    static let home: KernelHomeChip = .recents

    /// Où mène « Ouvrir » après une garde (#22948) : le dossier de ce qui vient d'être gardé, l'accueil quand il y en a plusieurs.
    static func holding(_ categories: [KernelCategory]) -> KernelHomeChip {
        guard let first = categories.first, categories.allSatisfy({ $0 == first }) else { return .home }
        return scrolling.first { $0.folder == first } ?? .home
    }

    static func holding(_ subject: KernelKeptParcel.Subject) -> KernelHomeChip {
        switch subject {
        case .message: .messages
        case .publication: .publications
        case .community: .communities
        }
    }

    /// Une puce qui change ce que l'accueil montre ; « Réglages » ouvre une feuille.
    var filters: Bool { self != .settings }

    /// Une puce de ce qui se garde entier ou par son lien : elle se lit à part.
    var isKept: Bool { [.messages, .publications, .communities].contains(self) }

    /// Ses lignes sont des chats, pas ce que le Kernel garde : la recherche ne les lit pas.
    var isReadApart: Bool { self == .chats }

    /// Le dossier qu'une puce de type montre ; Récents en montre plusieurs, Réglages aucun.
    var folder: KernelCategory? {
        switch self {
        case .images: return .image
        case .videos: return .video
        case .documents: return .document
        case .music: return .audio
        case .recents, .chats, .messages, .publications, .communities, .settings: return nil
        }
    }
}

/// Ce que l'accueil montre tant que rien n'y est touché. Chaque « Ouvrir » est une demande neuve : vers la même puce que la
/// précédente, il y ramène quand même.
nonisolated struct KernelHomeOpening: Equatable, Sendable {
    var chip = KernelHomeChip.home
    private var request = 0

    init(chip: KernelHomeChip = .home) { self.chip = chip }

    func asking(for chip: KernelHomeChip) -> KernelHomeOpening {
        var next = self
        next.chip = chip
        next.request += 1
        return next
    }
}

/// Récents (#23820) : TOUTES les photos et vidéos des dossiers lisibles qui
/// héritent du code du Kernel, du plus récent au plus ancien, servies par pages
/// au défilement. Un dossier à code propre n'y montre rien : il se lit depuis sa
/// puce, où sa minute se compte (K3).
nonisolated enum KernelFeed {
    /// Ce que Récents montre.
    static let recentKinds: [KernelCategory] = [.image, .video]
    /// Les tuiles ajoutées à chaque fois que la dernière paraît.
    static let pageSize = 60

    static func recentFolders(readable: (KernelCategory) -> Bool,
                              mode: (KernelCategory) -> KernelCategoryMode) -> [KernelCategory] {
        recentKinds.filter { readable($0) && mode($0) == .inherited }
    }

    static func merged<Item>(_ lists: [[Item]], createdAt: (Item) -> Date) -> [Item] {
        lists.flatMap { $0 }.sorted { createdAt($0) > createdAt($1) }
    }

    /// La fenêtre affichée, une page plus loin : jamais au-delà du contenu.
    static func extended(_ shown: Int, total: Int) -> Int {
        min(max(total, 0), shown + pageSize)
    }

    /// Un dossier à relire : jamais lu, ou son compte servi a changé (ajout, retrait, autre appareil).
    /// Un compte inconnu ne relance rien.
    static func needsListing(listed: Int?, served: Int?) -> Bool {
        guard let listed else { return true }
        guard let served else { return false }
        return listed != served
    }
}

/// La sélection multiple (#23821) : un appui long l'ouvre en cochant la vignette
/// tenue, un toucher coche ou décoche, « Annuler » la referme. L'ordre des
/// coches est l'ordre d'envoi, et le numéro de chaque pastille (#22931).
nonisolated struct KernelSelection: Equatable, Sendable {
    private(set) var ids: [String] = []
    private(set) var isActive = false
    /// Combien le panneau en prend encore (`composerPanelSelectionCap`) ; `nil` sans plafond, pour gérer.
    var cap: Int?

    /// `false` quand l'élément n'entre pas : le panneau n'a plus de place.
    @discardableResult
    mutating func begin(with id: String) -> Bool {
        guard isActive || cap != 0 else { return false }
        isActive = true
        return ids.contains(id) || toggle(id)
    }

    /// `false` quand rien ne change : hors sélection, ou plafond atteint. La loi est celle du panneau (K56).
    @discardableResult
    mutating func toggle(_ id: String) -> Bool {
        guard isActive, let next = panel.toggled(id).selection else { return false }
        ids = next.picked
        return true
    }

    /// Le rang de l'élément dans l'ordre des coches ; `nil` s'il n'est pas coché.
    func number(of id: String) -> Int? { panel.number(of: id) }

    private var panel: MeeshyAddPanelSelection<String> { MeeshyAddPanelSelection(picked: ids, cap: cap) }

    mutating func end() {
        isActive = false
        ids = []
    }

    /// Ce qu'une action n'a pas pu faire reste coché ; une sélection commencée entre-temps ne bouge pas.
    mutating func resume(with left: [String]) {
        guard !isActive, !left.isEmpty else { return }
        isActive = true
        ids = left
    }

    func contains(_ id: String) -> Bool { ids.contains(id) }

    /// Les éléments cochés encore présents, dans l'ordre des coches.
    func picked<Entry>(from entries: [Entry], id: (Entry) -> String) -> [Entry] {
        ids.compactMap { wanted in entries.first { id($0) == wanted } }
    }
}

/// Supprimer un lot (#23821) : rend ce qui reste, dans l'ordre ; `lastError` dit pourquoi. Quitter le Kernel arrête tout.
enum KernelBatchDeletion {
    @MainActor static func run(_ picked: [KernelEntry], in model: KernelVaultModel) async -> [KernelEntry] {
        let startedAt = model.epoch
        var left: [KernelEntry] = []
        for entry in picked {
            guard model.epoch == startedAt else { left.append(entry); continue }
            if await !model.deletes(entry) { left.append(entry) }
        }
        return left
    }
}

/// Toucher un élément (#23117, #23821) : gérer ouvre la visionneuse ; choisir
/// montre l'élément avant de l'envoyer ; en sélection, un toucher coche.
nonisolated enum KernelEntryTouch: Equatable, Sendable {
    case view
    case previewToSend
    case toggle

    static func resolve(picking: Bool, selecting: Bool = false) -> KernelEntryTouch {
        if selecting { return .toggle }
        return picking ? .previewToSend : .view
    }
}
