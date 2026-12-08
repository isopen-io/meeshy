import Foundation

/// **Une section de Récents** (écran P1 de `panneau-d-ajout-vue-finale.md`,
/// #22446) : un type de ce qui se partage. L'ordre des cas est celui de la
/// planche ; l'usage de l'utilisateur le réordonne (`ordered`). Seuls les
/// types que la barre sait AJOUTER ont un cas (loi 3) — conversations, amis,
/// scènes, réels, sons et fichiers attendent leur chemin d'envoi.
nonisolated enum ComposerRecentsSector: String, CaseIterable, Sendable {
    case images
    case contacts
    case stickers

    /// L'onglet qui porte le type entier : c'est lui qu'ouvre la tuile « Tout ».
    var typeTab: ComposerDrawerTab {
        switch self {
        case .images: return .gallery
        case .contacts: return .contact
        case .stickers: return .stickers
        }
    }

    /// Les plus servis d'abord ; à égalité, l'ordre de la planche.
    static func ordered(_ sectors: [ComposerRecentsSector], usage: [ComposerRecentsSector: Int]) -> [ComposerRecentsSector] {
        let rank = { (sector: ComposerRecentsSector) in allCases.firstIndex(of: sector) ?? 0 }
        return sectors.sorted { lhs, rhs in
            let (l, r) = (usage[lhs] ?? 0, usage[rhs] ?? 0)
            return l == r ? rank(lhs) < rank(rhs) : l > r
        }
    }

    var label: String {
        switch self {
        case .images: return String(localized: "composer.recents.sector.images", defaultValue: "Images", bundle: .main)
        case .contacts: return String(localized: "composer.recents.sector.contacts", defaultValue: "Contacts", bundle: .main)
        case .stickers: return String(localized: "composer.recents.sector.stickers", defaultValue: "Stickers", bundle: .main)
        }
    }

    /// Le libellé de la tuile « Tout », accordé au type (« Toutes » les images).
    var allLabel: String {
        switch self {
        case .images: return String(localized: "composer.recents.all.feminine", defaultValue: "Toutes", bundle: .main)
        case .contacts, .stickers: return String(localized: "composer.recents.all.masculine", defaultValue: "Tous", bundle: .main)
        }
    }

    static var allChipLabel: String {
        String(localized: "composer.recents.filter.all", defaultValue: "Tout", bundle: .main)
    }

    static var rowLabel: String {
        String(localized: "composer.recents.filter.label", defaultValue: "Filtres des récents", bundle: .main)
    }

    /// L'identifiant de la puce « Tout » de la rangée de filtres.
    static let allChipId = "all"
}

/// **L'usage qui range les sections, et les contacts partagés** : ce que
/// l'utilisateur a ajouté depuis le panneau, compté par type, et les dernières
/// cartes de contact parties. Lu de façon synchrone : Récents s'affiche
/// rangé d'emblée, sans attente ni squelette (loi 7).
nonisolated struct ComposerRecentsUsage {
    static let contactCap = 12
    private static let countsKey = "composer.recents.usage"
    private static let contactsKey = "composer.recents.contacts"

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var counts: [ComposerRecentsSector: Int] {
        let raw = defaults.dictionary(forKey: Self.countsKey) as? [String: Int] ?? [:]
        return raw.reduce(into: [:]) { counts, entry in
            if let sector = ComposerRecentsSector(rawValue: entry.key) { counts[sector] = entry.value }
        }
    }

    func record(_ sector: ComposerRecentsSector) {
        var raw = defaults.dictionary(forKey: Self.countsKey) as? [String: Int] ?? [:]
        raw[sector.rawValue, default: 0] += 1
        defaults.set(raw, forKey: Self.countsKey)
    }

    /// Les contacts partagés, du plus récent au plus ancien.
    var contacts: [ComposerContactRow] {
        let raw = defaults.array(forKey: Self.contactsKey) as? [[String: String]] ?? []
        return raw.compactMap { entry in
            guard let id = entry["id"], let name = entry["name"], !name.isEmpty else { return nil }
            return ComposerContactRow(id: id, name: name, detail: entry["detail"])
        }
    }

    func record(contact: ComposerContactRow) {
        let kept = [contact] + contacts.filter { $0.id != contact.id }
        let raw = kept.prefix(Self.contactCap).map { row in
            ["id": row.id, "name": row.name, "detail": row.detail].compactMapValues { $0 }
        }
        defaults.set(Array(raw), forKey: Self.contactsKey)
        record(.contacts)
    }
}
