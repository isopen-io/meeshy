import Foundation
import MeeshySDK

/// LE NOM D'UNE PERSONNE SUR LA CARTE (#24115) : celui que je lui ai donné dans mon carnet d'adresses, sinon son nom
/// affiché, sinon son pseudo. L'annuaire des cercles sert déjà les deux derniers, dans cet ordre (`CirclePerson`) ;
/// le carnet, lui, n'est lu que dans son cache chiffré sur l'appareil, jamais demandé au réseau pour la carte.
nonisolated enum UnifiedMapConfiguredNames {
    static let phonebookKey = "phonebook:all"

    /// Le nom de carnet de chaque contact inscrit : la première fiche gagne, une fiche sans nom ne nomme personne.
    static func byUser(_ contacts: [DirectoryContact]) -> [String: String] {
        contacts.reduce(into: [String: String]()) { names, contact in
            guard let userId = contact.matchedUser?.id, names[userId] == nil,
                  let name = contact.displayName?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty
            else { return }
            names[userId] = name
        }
    }

    /// Le carnet tel que l'appareil l'a gardé, même ancien : un nom donné ne périme pas. Rien s'il n'a jamais été lu.
    static func cached() async -> [String: String] {
        await CacheCoordinator.shared.phonebook.loadIgnoringExpiry(for: phonebookKey).map { byUser($0.items) } ?? [:]
    }
}

/// L'annuaire des cercles renommé des noms que JE donne : le rail, les épingles, les fiches et « qui me voit » disent
/// la même personne du même mot. Seul le nom change ; un nom donné à quelqu'un que l'annuaire ne sert pas ne fait
/// apparaître personne.
nonisolated struct UnifiedMapConfiguredPeople: CirclePeopleResolving {
    let base: CirclePeopleResolving
    let configured: @Sendable @concurrent () async -> [String: String]

    func people(for ids: [String]) async -> [String: CirclePerson] {
        async let served = base.people(for: ids)
        let names = await configured()
        return await served.mapValues { person in
            guard let name = names[person.id] else { return person }
            return CirclePerson(id: person.id, name: name, username: person.username, avatarURL: person.avatarURL,
                                ring: person.ring)
        }
    }
}

extension UnifiedMapConfiguredPeople {
    /// L'annuaire de production, renommé du carnet en cache.
    static var live: UnifiedMapConfiguredPeople {
        UnifiedMapConfiguredPeople(base: CirclePeopleDirectory.shared, configured: { await UnifiedMapConfiguredNames.cached() })
    }
}
