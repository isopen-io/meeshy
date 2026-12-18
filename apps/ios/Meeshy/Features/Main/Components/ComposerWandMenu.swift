import Foundation
import MeeshySDK

/// **La baguette : un menu d'effets à sous-menus** (#24355, § E de
/// `docs/product/barre-de-saisie-une-ligne/README.md`).
///
/// Racine : Protection (Éphémère, Flou, Vue unique) ; Apparition › et En continu ›
/// ouvrent un sous-menu ; Récemment ici › ouvre les trois dernières combinaisons de la conversation ;
/// Tout effacer quand un effet est coché. Chaque ligne porte son icône (E2). Depuis #24546, c'est le
/// MENU SYSTÈME qui le rend, comme la langue : il porte lui-même le retour d'un sous-menu.
/// L'éphémère y est une bascule ; l'armer ouvre le rail de ses durées dans la bande (#24574).
nonisolated enum ComposerWandMenu {

    // MARK: - Une combinaison (E4, E6)

    /// Ce que la baguette arme : les effets du message et la durée de l'éphémère. Les bits de taille
    /// du texte n'en font jamais partie : ils sont un réglage de la frappe, pas un effet.
    struct Combo: Codable, Hashable, Sendable {
        let flags: UInt32
        let ephemeral: Int?

        init(flags: MessageEffectFlags, ephemeral: EphemeralChoice?) {
            var kept = flags.intersection(ComposerWandMenu.armable)
            kept.remove(.ephemeral)
            kept.remove(.ephemeralAfterRead)
            self.flags = kept.rawValue
            self.ephemeral = ephemeral?.storageValue
        }

        var effectFlags: MessageEffectFlags { MessageEffectFlags(rawValue: flags) }
        var ephemeralChoice: EphemeralChoice? { ephemeral.flatMap(EphemeralChoice.init(storageValue:)) }
        var isEmpty: Bool { flags == 0 && ephemeral == nil }

        /// Le compte que la baguette affiche (E5) : l'éphémère compte pour un.
        var count: Int { effectFlags.rawValue.nonzeroBitCount + (ephemeral == nil ? 0 : 1) }

        /// L'icône d'une combinaison : celle de son premier effet, dans l'ordre du menu (E2).
        var symbol: String {
            ComposerWandMenu.orderedEffects.first { contains($0) }?.symbol ?? ComposerWandMenu.wandSymbol
        }

        func contains(_ effect: Effect) -> Bool {
            switch effect {
            case .ephemeral: return ephemeral != nil
            case .flag(let flag, _): return effectFlags.contains(flag)
            }
        }
    }

    // MARK: - Les effets du menu

    enum Effect: Hashable, Sendable {
        case ephemeral
        case flag(MessageEffectFlags, symbol: String)

        var symbol: String {
            switch self {
            case .ephemeral: return MessageProtectionSymbols.ephemeral
            case .flag(_, let symbol): return symbol
            }
        }
    }

    static let wandSymbol = "wand.and.stars"
    /// Cocher Éphémère arme cette durée ; sa barre d'options la change (E3).
    static let defaultEphemeral: EphemeralChoice = .duration(.fifteenSeconds)

    static let protections: [Effect] = [
        .ephemeral,
        .flag(.blurred, symbol: MessageProtectionSymbols.blurred),
        .flag(.viewOnce, symbol: MessageProtectionSymbols.viewOnce),
    ]
    static let appearances: [Effect] = [
        .flag(.shake, symbol: "waveform"), .flag(.zoom, symbol: "arrow.up.left.and.arrow.down.right"),
        .flag(.explode, symbol: "rays"), .flag(.confetti, symbol: "party.popper"),
        .flag(.fireworks, symbol: "sparkles"), .flag(.waoo, symbol: "star.fill"),
    ]
    static let continuous: [Effect] = [
        .flag(.glow, symbol: "sun.max"), .flag(.pulse, symbol: "heart.fill"),
        .flag(.rainbow, symbol: "rainbow"), .flag(.sparkle, symbol: "sparkle"),
    ]
    static let orderedEffects = protections + appearances + continuous

    /// Ce qu'une combinaison peut porter.
    static let armable: MessageEffectFlags = MessageEffectFlags.lifecycleMask
        .union(.appearanceMask).union(.persistentMask)

    // MARK: - Ce que l'hôte offre

    struct Offer: Equatable, Sendable {
        var ephemeral = true
        var blur = true
        var viewOnce = true
        var appearance = true
        var continuous = true

        static let everything = Offer()

        func offers(_ effect: Effect) -> Bool {
            switch effect {
            case .ephemeral: return ephemeral
            case .flag(let flag, _):
                if flag == .blurred { return blur }
                if flag == .viewOnce { return viewOnce }
                if MessageEffectFlags.appearanceMask.contains(flag) { return appearance }
                return continuous
            }
        }

        var offersAnything: Bool { ephemeral || blur || viewOnce || appearance || continuous }
    }

    // MARK: - Les pages (E1)

    enum Page: Hashable, Sendable {
        case root
        case appearance
        case continuous
        case recent
    }

    enum Row: Hashable, Sendable {
        case header(Page)
        case toggle(Effect, checked: Bool)
        case submenu(Page, armed: Int)
        case recent(Combo)
        case clearAll
    }

    static func rows(page: Page, current: Combo, recents: [Combo], offer: Offer) -> [Row] {
        switch page {
        case .root: return rootRows(current: current, recents: recents, offer: offer)
        case .appearance: return toggles(appearances, current: current, offer: offer)
        case .continuous: return toggles(continuous, current: current, offer: offer)
        case .recent: return recents.filter { !$0.isEmpty }.prefix(recentLimit).map(Row.recent)
        }
    }

    private static func rootRows(current: Combo, recents: [Combo], offer: Offer) -> [Row] {
        let protectionRows = toggles(protections, current: current, offer: offer)
        let pages: [(Page, [Effect])] = [(.appearance, appearances), (.continuous, continuous)]
        let submenus = pages.compactMap { page, effects -> Row? in
            let offered = effects.filter(offer.offers)
            guard !offered.isEmpty else { return nil }
            return .submenu(page, armed: offered.filter(current.contains).count)
        }
        let recent: [Row] = recents.contains { !$0.isEmpty } ? [.submenu(.recent, armed: 0)] : []
        let clear: [Row] = current.isEmpty ? [] : [.clearAll]
        return (protectionRows.isEmpty ? [] : [.header(.root)] + protectionRows) + submenus + recent + clear
    }

    private static func toggles(_ effects: [Effect], current: Combo, offer: Offer) -> [Row] {
        effects.filter(offer.offers).map { .toggle($0, checked: current.contains($0)) }
    }

    // MARK: - Les options (E3)

    /// Le rail des durées de l'éphémère après une rangée du menu (#24574) : armer l'éphémère l'ouvre, comme
    /// avant le menu ; le désarmer ou tout effacer le ferme ; toute autre rangée le laisse comme il était.
    static func ephemeralRail(after row: Row, wasOpen: Bool) -> Bool {
        switch row {
        case .toggle(.ephemeral, let checked): return !checked
        case .clearAll: return false
        default: return wasOpen
        }
    }

    // MARK: - Basculer, appliquer

    /// Cocher un effet. Flou et vue unique s'excluent, comme dans la barre (`ComposerProtection.togglingVeil`).
    /// Cocher l'éphémère lui donne la durée par défaut ; ses options la changent.
    static func toggling(_ effect: Effect, in combo: Combo, defaultEphemeral: EphemeralChoice) -> Combo {
        switch effect {
        case .ephemeral:
            return Combo(flags: combo.effectFlags, ephemeral: combo.ephemeral == nil ? defaultEphemeral : nil)
        case .flag(let flag, _):
            var flags = combo.effectFlags
            if flags.contains(flag) {
                flags.remove(flag)
            } else {
                flags.insert(flag)
                if flag == .blurred { flags.remove(.viewOnce) }
                if flag == .viewOnce { flags.remove(.blurred) }
            }
            return Combo(flags: flags, ephemeral: combo.ephemeralChoice)
        }
    }

    /// Les drapeaux du message une fois la combinaison posée : la taille du texte est gardée.
    static func messageFlags(applying combo: Combo, over current: MessageEffectFlags) -> MessageEffectFlags {
        current.subtracting(armable).union(combo.effectFlags.subtracting([.blurred, .viewOnce]))
    }

    // MARK: - Les récents (E1, E6)

    static let recentLimit = 3

    /// La combinaison envoyée passe en tête ; une même combinaison n'apparaît qu'une fois.
    static func recording(_ combo: Combo, into recents: [Combo]) -> [Combo] {
        guard !combo.isEmpty else { return recents }
        return Array(([combo] + recents.filter { $0 != combo }).prefix(recentLimit))
    }
}

// MARK: - Les récents, gardés sur l'appareil, par conversation (E6)

nonisolated protocol ComposerWandRecentsStoring {
    func recents(scope: String) -> [ComposerWandMenu.Combo]
    func record(_ combo: ComposerWandMenu.Combo, scope: String)
}

nonisolated struct ComposerWandRecentsStore: ComposerWandRecentsStoring {
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) { self.defaults = defaults }

    static func key(scope: String) -> String { "composer.wand.recents.\(scope)" }

    func recents(scope: String) -> [ComposerWandMenu.Combo] {
        guard let data = defaults.data(forKey: Self.key(scope: scope)),
              let combos = try? JSONDecoder().decode([ComposerWandMenu.Combo].self, from: data) else { return [] }
        return combos
    }

    func record(_ combo: ComposerWandMenu.Combo, scope: String) {
        let next = ComposerWandMenu.recording(combo, into: recents(scope: scope))
        guard let data = try? JSONEncoder().encode(next) else { return }
        defaults.set(data, forKey: Self.key(scope: scope))
    }
}
