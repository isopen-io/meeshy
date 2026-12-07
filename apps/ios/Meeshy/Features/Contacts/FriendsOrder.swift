import Foundation
import MeeshySDK

// MARK: - Le classement de mes amis (vue Amis v3, L1–L5, #22739)
//
// MIROIR de `packages/shared/utils/friends-order.ts`, rejoué sur
// `packages/shared/design/friends/friends-order-vectors.json`. La première puce du rail, « Classer », ouvre sept tris :
//
// | tri | sa donnée | son sens naturel |
// |---|---|---|
// | `alphabet` (défaut) | le nom affiché | A → Z |
// | `streak` | les jours de flamme d'une série en cours | les plus longs d'abord |
// | `level` | le niveau | les plus hauts d'abord |
// | `rank` | le rang de Gloire, puis la division, puis la Gloire | les plus hauts d'abord |
// | `seniority` | la date de l'amitié | la plus ancienne d'abord |
// | `circle` | le cercle | le plus proche d'abord : Sang, Proche, Ami, Connaissance |
// | `activity` | la présence | en ligne d'abord, puis la dernière activité la plus récente |
//
// Un ami SANS la donnée du tri passe après les autres, dans les deux sens. Les égalités se départagent par le nom, dans
// l'ordre de la langue, accents et casse repliés ; deux homonymes gardent l'ordre servi. « Inverser l'ordre » retourne la
// comparaison de la donnée, pas le départage par le nom ; sous l'alphabet, le nom EST la donnée. Un tri dont la donnée
// n'est servie pour AUCUN ami ne paraît pas au menu. Rien n'est deviné : la loi ne lit que ce qu'on lui remet.

/// Un tri de la liste d'amis. La valeur brute est celle des vecteurs partagés, et celle gardée sur l'appareil.
nonisolated enum FriendsOrderKey: String, CaseIterable, Sendable {
    case alphabet
    case streak
    case level
    case rank
    case seniority
    case circle
    case activity
}

/// Le tri en vigueur : sa clé, et son sens.
nonisolated struct FriendsOrderChoice: Equatable, Sendable {
    var key: FriendsOrderKey
    var reversed: Bool

    /// L'alphabet, de A à Z.
    static let standard = FriendsOrderChoice(key: .alphabet, reversed: false)

    /// Le choix lu sur l'appareil : `nil` si la clé est absente ou inconnue ; un sens illisible vaut le sens naturel.
    static func stored(key: String?, reversed: Bool?) -> FriendsOrderChoice? {
        guard let key = key.flatMap(FriendsOrderKey.init(rawValue:)) else { return nil }
        return FriendsOrderChoice(key: key, reversed: reversed ?? false)
    }
}

/// Les en-têtes de la liste sous un tri : les lettres sous l'alphabet, les cercles sous le cercle, aucun ailleurs.
nonisolated enum FriendsOrderSections: String, Sendable {
    case letters
    case circles
    case flat = "none"
}

/// Ce que la loi lit d'un ami. Chaque donnée est optionnelle : absente, elle n'est pas servie.
nonisolated struct FriendsOrderFacts: Equatable, Sendable {
    /// Le nom AFFICHÉ sur la ligne : le nom personnel, sinon le nom de profil, sinon le pseudo.
    var name: String
    /// Les jours de la série en cours ; zéro ou absent : pas de série.
    var streakDays: Int?
    var level: Int?
    var rank: GloryRank?
    /// V (5) à I (1) ; `nil` pour le Mythe.
    var division: Int?
    var glory: Int?
    var friendsSince: Date?
    var circle: RelationLevel?
    /// L'ami est EN LIGNE : l'état que la ligne affiche, pas la colonne brute.
    var online: Bool
    var lastActiveAt: Date?

    init(
        name: String,
        streakDays: Int? = nil,
        level: Int? = nil,
        rank: GloryRank? = nil,
        division: Int? = nil,
        glory: Int? = nil,
        friendsSince: Date? = nil,
        circle: RelationLevel? = nil,
        online: Bool = false,
        lastActiveAt: Date? = nil
    ) {
        self.name = name
        self.streakDays = streakDays
        self.level = level
        self.rank = rank
        self.division = division
        self.glory = glory
        self.friendsSince = friendsSince
        self.circle = circle
        self.online = online
        self.lastActiveAt = lastActiveAt
    }
}

/// L'en-tête d'un groupe de la liste classée.
nonisolated enum FriendsOrderHeader: Hashable, Sendable {
    case letter(String)
    case circle(RelationLevel)

    /// La valeur des vecteurs partagés : la lettre (`A` … `Z`, `#`), ou la clé du cercle (`BLOOD` …).
    var wire: String {
        switch self {
        case .letter(let letter): return letter
        case .circle(let level): return level.rawValue
        }
    }
}

/// Un groupe de la liste classée : son en-tête (`nil` : pas d'en-tête) et ses lignes, dans l'ordre de la liste.
nonisolated struct FriendsOrderGroup<Friend> {
    let header: FriendsOrderHeader?
    let items: [Friend]
}

nonisolated extension FriendsOrderGroup: Equatable where Friend: Equatable {}

nonisolated enum FriendsOrder {
    /// Les cercles d'un ami, du plus proche au moins proche : l'ordre du tri et de ses en-têtes.
    static let circles: [RelationLevel] = [.blood, .close, .friend, .acquaintance]

    /// Le rangement des noms : la casse et les accents repliés, les chiffres lus comme des nombres.
    private static let nameOptions: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive, .widthInsensitive, .numeric]

    // MARK: La donnée d'un tri

    /// L'ami porte-t-il la donnée de ce tri ? Sans elle il passe après les autres. Sous l'alphabet, la donnée est un nom
    /// qui commence par une lettre latine : ce qui se range sous « # » passe en dernier, comme dans l'index.
    static func hasDatum(_ facts: FriendsOrderFacts, for key: FriendsOrderKey) -> Bool {
        switch key {
        case .alphabet: return AlphabetIndex.letter(of: facts.name) != AlphabetIndex.other
        case .streak: return (facts.streakDays ?? 0) > 0
        case .level: return (facts.level ?? 0) >= 1
        case .rank: return facts.rank != nil
        case .seniority: return facts.friendsSince != nil
        case .circle: return circleIndex(facts.circle) != nil
        case .activity: return facts.online || facts.lastActiveAt != nil
        }
    }

    // MARK: Le classement

    /// Mes amis, classés. Le tri est stable : deux amis que rien ne départage gardent l'ordre servi.
    static func ordered<Friend>(
        _ friends: [Friend],
        by choice: FriendsOrderChoice,
        locale: Locale = .current,
        facts: (Friend) -> FriendsOrderFacts
    ) -> [Friend] {
        let direction = choice.reversed ? -1 : 1
        let entries = friends.enumerated().map { offset, friend -> FriendsOrderEntry<Friend> in
            let read = facts(friend)
            return FriendsOrderEntry(friend: friend, served: offset, facts: read, has: hasDatum(read, for: choice.key))
        }
        return entries
            .sorted { comparison($0, $1, key: choice.key, direction: direction, locale: locale) < 0 }
            .map(\.friend)
    }

    private static func comparison<Friend>(
        _ lhs: FriendsOrderEntry<Friend>,
        _ rhs: FriendsOrderEntry<Friend>,
        key: FriendsOrderKey,
        direction: Int,
        locale: Locale
    ) -> Int {
        if lhs.has != rhs.has { return lhs.has ? -1 : 1 }
        let byName = names(lhs.facts.name, rhs.facts.name, locale: locale)
        guard lhs.has else { return byName != 0 ? byName : lhs.served - rhs.served }
        let byDatum = datum(lhs.facts, rhs.facts, key: key, direction: direction, locale: locale)
        if byDatum != 0 { return byDatum }
        if key != .alphabet, byName != 0 { return byName }
        return lhs.served - rhs.served
    }

    /// La comparaison de la donnée du tri, dans son sens naturel (`direction` 1) ou retournée (-1), entre deux amis qui
    /// la portent tous les deux. Zéro : égalité, le nom départage.
    private static func datum(
        _ lhs: FriendsOrderFacts,
        _ rhs: FriendsOrderFacts,
        key: FriendsOrderKey,
        direction: Int,
        locale: Locale
    ) -> Int {
        switch key {
        case .alphabet:
            let letters = order(AlphabetIndex.letter(of: lhs.name), AlphabetIndex.letter(of: rhs.name))
            return direction * (letters != 0 ? letters : names(lhs.name, rhs.name, locale: locale))
        case .streak:
            return direction * order(rhs.streakDays ?? 0, lhs.streakDays ?? 0)
        case .level:
            return direction * order(rhs.level ?? 0, lhs.level ?? 0)
        case .rank:
            return rank(lhs, rhs, direction: direction)
        case .seniority:
            return direction * order(lhs.friendsSince ?? .distantFuture, rhs.friendsSince ?? .distantFuture)
        case .circle:
            return direction * order(circleIndex(lhs.circle) ?? circles.count, circleIndex(rhs.circle) ?? circles.count)
        case .activity:
            let classes = direction * order(lhs.online ? 0 : 1, rhs.online ? 0 : 1)
            if classes != 0 || lhs.online { return classes }
            return direction * order(rhs.lastActiveAt ?? .distantPast, lhs.lastActiveAt ?? .distantPast)
        }
    }

    /// Le rang le plus haut d'abord ; à rang égal la division la plus haute (I avant V, le Mythe n'en a pas) ; à division
    /// égale la Gloire la plus haute. Un ami dont la Gloire n'est pas servie passe après, dans les deux sens.
    private static func rank(_ lhs: FriendsOrderFacts, _ rhs: FriendsOrderFacts, direction: Int) -> Int {
        let ranks = direction * order(rhs.rank?.index ?? -1, lhs.rank?.index ?? -1)
        if ranks != 0 { return ranks }
        let divisions = direction * order(lhs.division ?? 0, rhs.division ?? 0)
        if divisions != 0 { return divisions }
        switch (lhs.glory, rhs.glory) {
        case let (left?, right?): return direction * order(right, left)
        case (nil, nil): return 0
        case (_?, nil): return -1
        case (nil, _?): return 1
        }
    }

    private static func circleIndex(_ level: RelationLevel?) -> Int? {
        level.flatMap(circles.firstIndex(of:))
    }

    private static func names(_ lhs: String, _ rhs: String, locale: Locale) -> Int {
        lhs.compare(rhs, options: nameOptions, range: nil, locale: locale).rawValue
    }

    private static func order<Value: Comparable>(_ lhs: Value, _ rhs: Value) -> Int {
        lhs < rhs ? -1 : (lhs > rhs ? 1 : 0)
    }

    // MARK: Le menu

    /// Les tris du menu, dans son ordre : l'alphabet toujours, les autres dès qu'UN ami porte leur donnée.
    static func available<Friend>(_ friends: [Friend], facts: (Friend) -> FriendsOrderFacts) -> [FriendsOrderKey] {
        let read = friends.map(facts)
        return FriendsOrderKey.allCases.filter { key in
            key == .alphabet || read.contains { hasDatum($0, for: key) }
        }
    }

    /// Le tri en vigueur : le choix gardé sur l'appareil si son tri paraît au menu, sinon l'alphabet de A à Z.
    static func resolve(stored: FriendsOrderChoice?, available: [FriendsOrderKey]) -> FriendsOrderChoice {
        guard let stored, available.contains(stored.key) else { return .standard }
        return stored
    }

    // MARK: Les en-têtes

    static func sections(for key: FriendsOrderKey) -> FriendsOrderSections {
        switch key {
        case .alphabet: return .letters
        case .circle: return .circles
        case .streak, .level, .rank, .seniority, .activity: return .flat
        }
    }

    /// La liste DÉJÀ classée, découpée en groupes sous leurs en-têtes : la lettre sous l'alphabet, le cercle sous le
    /// cercle, un seul groupe sans en-tête ailleurs. Un groupe est une suite de lignes voisines : l'ordre remis est gardé.
    static func groups<Friend>(
        _ ordered: [Friend],
        key: FriendsOrderKey,
        facts: (Friend) -> FriendsOrderFacts
    ) -> [FriendsOrderGroup<Friend>] {
        let shape = Self.sections(for: key)
        var runs: [(header: FriendsOrderHeader?, items: [Friend])] = []
        for friend in ordered {
            let next = Self.header(of: facts(friend), sections: shape)
            if let last = runs.indices.last, runs[last].header == next {
                runs[last].items.append(friend)
            } else {
                runs.append((header: next, items: [friend]))
            }
        }
        return runs.map { FriendsOrderGroup(header: $0.header, items: $0.items) }
    }

    private static func header(of facts: FriendsOrderFacts, sections: FriendsOrderSections) -> FriendsOrderHeader? {
        switch sections {
        case .letters: return .letter(AlphabetIndex.letter(of: facts.name))
        case .circles: return facts.circle.flatMap { circleIndex($0) == nil ? nil : .circle($0) }
        case .flat: return nil
        }
    }
}

/// Un ami dans le tri : sa place servie, ce que la loi lit de lui, et s'il porte la donnée du tri.
nonisolated private struct FriendsOrderEntry<Friend> {
    let friend: Friend
    let served: Int
    let facts: FriendsOrderFacts
    let has: Bool
}

// MARK: - Le choix gardé sur l'appareil (L4)

/// Où se garde le tri choisi : les préférences de l'appareil. Une entrée illisible vaut « rien de gardé ».
protocol FriendsOrderStoring: AnyObject {
    func stored() -> FriendsOrderChoice?
    func save(_ choice: FriendsOrderChoice)
}

final class FriendsOrderDefaultsStore: FriendsOrderStoring {
    static let shared = FriendsOrderDefaultsStore()
    static let keyKey = "friends:order:key"
    static let reversedKey = "friends:order:reversed"

    private let defaults: UserDefaults

    nonisolated deinit {}

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func stored() -> FriendsOrderChoice? {
        FriendsOrderChoice.stored(
            key: defaults.string(forKey: Self.keyKey),
            reversed: defaults.object(forKey: Self.reversedKey) as? Bool
        )
    }

    func save(_ choice: FriendsOrderChoice) {
        defaults.set(choice.key.rawValue, forKey: Self.keyKey)
        defaults.set(choice.reversed, forKey: Self.reversedKey)
    }
}

/// Le garde des témoins et des écrans sans câblage : il vit le temps de son propriétaire.
final class FriendsOrderMemoryStore: FriendsOrderStoring {
    private var choice: FriendsOrderChoice?

    nonisolated deinit {}

    init(_ choice: FriendsOrderChoice? = nil) {
        self.choice = choice
    }

    func stored() -> FriendsOrderChoice? { choice }

    func save(_ choice: FriendsOrderChoice) { self.choice = choice }
}
