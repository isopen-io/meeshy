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
/// l'utilisateur a ajouté depuis le panneau, compté par type, et les
/// IDENTIFIANTS du carnet des dernières cartes parties — jamais un nom, un
/// numéro ni une adresse (#9225 / #9230) : le nom se relit du carnet à
/// l'affichage. Rangé par compte (`owner`), purgé à la déconnexion (`purgeAll`).
nonisolated struct ComposerRecentsUsage {
    static let contactCap = 12
    /// Au-delà de ce total, les compteurs sont divisés par deux : l'usage
    /// récent pèse plus que celui des premiers jours.
    static let decayCeiling = 60
    private static let prefix = "composer.recents."

    private let defaults: UserDefaults
    private let owner: String

    init(owner: String, defaults: UserDefaults = .standard) {
        self.owner = owner
        self.defaults = defaults
    }

    private var countsKey: String { "\(Self.prefix)usage.\(owner)" }
    private var contactsKey: String { "\(Self.prefix)contacts.\(owner)" }

    var counts: [ComposerRecentsSector: Int] {
        let raw = defaults.dictionary(forKey: countsKey) as? [String: Int] ?? [:]
        return raw.reduce(into: [:]) { counts, entry in
            if let sector = ComposerRecentsSector(rawValue: entry.key) { counts[sector] = entry.value }
        }
    }

    func record(_ sector: ComposerRecentsSector) {
        var raw = defaults.dictionary(forKey: countsKey) as? [String: Int] ?? [:]
        raw[sector.rawValue, default: 0] += 1
        let decayed = raw.values.reduce(0, +) > Self.decayCeiling ? raw.mapValues { $0 / 2 } : raw
        defaults.set(decayed, forKey: countsKey)
    }

    /// Les identifiants du carnet des contacts partagés, du plus récent au plus ancien.
    var contactIds: [String] {
        defaults.stringArray(forKey: contactsKey) ?? []
    }

    func record(contactId: String) {
        let kept = [contactId] + contactIds.filter { $0 != contactId }
        defaults.set(Array(kept.prefix(Self.contactCap)), forKey: contactsKey)
        record(.contacts)
    }

    /// Une fiche que le carnet ne connaît plus quitte les récents.
    func forget(contactIds gone: Set<String>) {
        guard !gone.isEmpty else { return }
        defaults.set(contactIds.filter { !gone.contains($0) }, forKey: contactsKey)
    }

    /// La déconnexion efface les récents de TOUS les comptes de l'appareil.
    static func purgeAll(in defaults: UserDefaults = .standard) {
        defaults.dictionaryRepresentation().keys
            .filter { $0.hasPrefix(prefix) }
            .forEach { defaults.removeObject(forKey: $0) }
    }
}

/// **Ce que Récents lit à l'ouverture du panneau, et garde jusqu'à sa
/// fermeture** : l'ordre des sections ne bouge pas sous le doigt pendant qu'on
/// choisit, et rien n'est relu de `UserDefaults` à chaque rendu.
nonisolated struct ComposerRecentsSnapshot: Equatable, Sendable {
    var usage: [ComposerRecentsSector: Int] = [:]
    var contactIds: [String] = []
    /// L'accès au carnet : sans lui, pas de section Contacts.
    var contactsGranted = false
    /// Les emojis récents de l'onglet Emoji (#22112) : la grille « Récents » ne
    /// se réordonne pas sous le doigt tant que le panneau reste ouvert.
    var emojis: [String] = []

    init(usage: [ComposerRecentsSector: Int] = [:], contactIds: [String] = [], contactsGranted: Bool = false,
         emojis: [String] = []) {
        self.usage = usage
        self.contactIds = contactIds
        self.contactsGranted = contactsGranted
        self.emojis = emojis
    }

    init(reading usage: ComposerRecentsUsage?, contactsGranted: Bool, emojis: [String] = []) {
        self.init(usage: usage?.counts ?? [:], contactIds: contactsGranted ? usage?.contactIds ?? [] : [],
                  contactsGranted: contactsGranted, emojis: emojis)
    }
}
