import Foundation
import MeeshySDK

// MARK: - L'index alphabétique d'une liste de personnes (vue Amis v2, C1–C5, #22468)
//
// La liste se range par lettre, dans l'ordre de la langue, accents repliés (« Émile » sous E) ; ce qui ne commence pas
// par une lettre latine se range sous « # », en dernier. Le rail, à droite, porte A…Z puis « # » : une lettre sans entrée
// reste touchable et mène à la suivante qui en a. Tout se décide ici, sans vue.

/// Un groupe de la liste : sa lettre, et ses entrées dans l'ordre de la langue.
nonisolated struct AlphabetGroup<Item> {
    let letter: String
    let items: [Item]
}

nonisolated extension AlphabetGroup: Equatable where Item: Equatable {}

nonisolated enum AlphabetIndex {
    /// La lettre de ce qui ne commence pas par une lettre latine.
    static let other = "#"

    /// Les lettres du rail, dans l'ordre : A…Z, puis « # ».
    static let letters: [String] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".map(String.init) + [other]

    /// Le seuil du rail : en deçà, la liste tient à peu près sur un écran d'iPhone (une ligne d'ami fait 64 à 76 pt,
    /// une ligne du carnet 60 pt) et ne défile pas assez pour qu'un index serve. Le rail ne se pose pas.
    static let minimumEntries = 12

    /// La clé de rangement : la casse et les accents repliés, les chiffres lus comme des nombres.
    private static let comparison: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive, .widthInsensitive, .numeric]

    /// La lettre d'un nom : sa première lettre sans accent ni casse (« Émile » → E, « Ça » → C) ; « # » pour un chiffre,
    /// un signe, un emoji, une écriture non latine ou un nom vide.
    static func letter(of name: String) -> String {
        let posix = Locale(identifier: "en_US_POSIX")
        guard let first = name.trimmingCharacters(in: .whitespacesAndNewlines).first else { return other }
        let folded = String(first)
            .folding(options: [.diacriticInsensitive, .caseInsensitive, .widthInsensitive], locale: posix)
            .uppercased(with: posix)
        guard let head = folded.first.map(String.init), letters.dropLast().contains(head) else { return other }
        return head
    }

    /// Les groupes de la liste, dans l'ordre du rail ; un groupe vide n'existe pas. Dans un groupe, l'ordre de la
    /// langue, accents repliés ; deux noms égaux gardent l'ordre servi.
    static func groups<Item>(_ items: [Item], locale: Locale = .current, name: (Item) -> String) -> [AlphabetGroup<Item>] {
        let keyed = items.enumerated().map { (offset: $0.offset, item: $0.element, name: name($0.element)) }
        let sorted = keyed.sorted { lhs, rhs in
            let order = lhs.name.compare(rhs.name, options: comparison, range: nil, locale: locale)
            return order == .orderedSame ? lhs.offset < rhs.offset : order == .orderedAscending
        }
        var buckets: [String: [Item]] = [:]
        for entry in sorted {
            buckets[letter(of: entry.name), default: []].append(entry.item)
        }
        return letters.compactMap { letter in buckets[letter].map { AlphabetGroup(letter: letter, items: $0) } }
    }

    /// Les lettres qui ont des entrées, dans l'ordre du rail.
    static func filled<Item>(_ groups: [AlphabetGroup<Item>]) -> [String] {
        groups.map(\.letter)
    }

    /// Le rail se pose : pas pendant une recherche, ni sur une liste trop courte pour défiler.
    static func showsRail(entries: Int, isSearching: Bool) -> Bool {
        !isSearching && entries >= minimumEntries
    }

    /// Où mène une lettre du rail : elle-même si elle a des entrées, sinon la suivante qui en a ; après la dernière
    /// lettre remplie, la dernière qui en a. `nil` : la liste est vide.
    static func target(for letter: String, among filled: [String]) -> String? {
        let present = Set(filled)
        guard !present.isEmpty, let start = letters.firstIndex(of: letter) else { return nil }
        if let next = letters[start...].first(where: present.contains) { return next }
        return letters[..<start].last(where: present.contains)
    }

    /// La lettre sous le doigt, sur un rail de `height` points ; au-delà de ses bords, la première ou la dernière.
    static func letter(atY y: Double, height: Double) -> String {
        guard height > 0 else { return letters[0] }
        let index = Int((y / height * Double(letters.count)).rounded(.down))
        return letters[min(max(index, 0), letters.count - 1)]
    }

    /// Le centre vertical d'une lettre sur un rail de `height` points.
    static func center(of letter: String, height: Double) -> Double {
        let index = letters.firstIndex(of: letter) ?? 0
        return (Double(index) + 0.5) * height / Double(letters.count)
    }

    /// VoiceOver monte ou descend d'une lettre remplie à la suivante ; sans lettre courante, la première (ou la
    /// dernière en descendant). `nil` : la liste est vide.
    static func step(from current: String?, by offset: Int, among filled: [String]) -> String? {
        let present = Set(filled)
        let ordered = letters.filter(present.contains)
        guard let first = ordered.first, let last = ordered.last else { return nil }
        guard let current, let index = ordered.firstIndex(of: current) else { return offset >= 0 ? first : last }
        return ordered[min(max(index + offset, 0), ordered.count - 1)]
    }

    /// L'identifiant de défilement d'une lettre, propre à une liste (`scope`) : deux listes d'un même écran ne se
    /// confondent pas.
    static func anchor(_ letter: String, in scope: String) -> String {
        "\(scope).letter.\(letter)"
    }
}

// MARK: - Le carnet rangé par lettre (E2)

/// Le carnet de la vue Amis rangé par lettre : « Sur Meeshy » puis « À inviter », chacun sous ses en-têtes de lettre,
/// sous UN seul rail. Une lettre mène au premier des deux groupes, dans l'ordre de la liste, qui l'a.
nonisolated struct PhonebookLetters {
    static let onMeeshyScope = "phonebook.on-meeshy"
    static let toInviteScope = "phonebook.to-invite"

    let onMeeshy: [AlphabetGroup<DirectoryContact>]
    let toInvite: [AlphabetGroup<DirectoryContact>]

    init(_ contacts: [DirectoryContact], locale: Locale = .current) {
        onMeeshy = AlphabetIndex.groups(contacts.filter(\.isOnMeeshy), locale: locale) { $0.resolvedName }
        toInvite = AlphabetIndex.groups(contacts.filter { !$0.isOnMeeshy }, locale: locale) { $0.resolvedName }
    }

    /// Le nombre d'entrées des deux groupes : c'est lui que le seuil du rail mesure.
    var count: Int {
        (onMeeshy + toInvite).reduce(0) { $0 + $1.items.count }
    }

    /// Les deux groupes sont là : chacun porte alors son titre de section.
    var hasBoth: Bool { !onMeeshy.isEmpty && !toInvite.isEmpty }

    /// Les lettres du rail : celles d'au moins un des deux groupes, dans l'ordre du rail.
    var filled: [String] {
        let present = Set(AlphabetIndex.filled(onMeeshy) + AlphabetIndex.filled(toInvite))
        return AlphabetIndex.letters.filter(present.contains)
    }

    /// L'ancre où mène une lettre remplie : dans « Sur Meeshy » si elle y est, sinon dans « À inviter ».
    func anchor(for letter: String) -> String? {
        if onMeeshy.contains(where: { $0.letter == letter }) { return AlphabetIndex.anchor(letter, in: Self.onMeeshyScope) }
        if toInvite.contains(where: { $0.letter == letter }) { return AlphabetIndex.anchor(letter, in: Self.toInviteScope) }
        return nil
    }
}
