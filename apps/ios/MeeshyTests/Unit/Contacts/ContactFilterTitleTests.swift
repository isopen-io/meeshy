import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// « Mes amis » (V2 de la planche des vues complexes) : le rail local de filtres (`ContactFilter` : Tous, En
/// ligne, Hors ligne, Répertoire, Filleuls) a laissé la place à trois sections d'une même liste — « Sur Meeshy »,
/// « Carnet sur Meeshy », « À inviter » — et au rail de sections du kit. Filleuls passe par « Plus d'options ».
@MainActor
final class MyFriendsSectionsTests: XCTestCase {

    // MARK: - Factory

    private func friend(_ id: String, name: String? = nil) -> FriendRequestUser {
        FriendRequestUser(id: id, username: id, displayName: name)
    }

    private func contact(_ id: String, name: String, onMeeshy userId: String? = nil, phone: String? = nil) -> DirectoryContact {
        DirectoryContact(
            id: id,
            contactKey: id,
            displayName: name,
            phoneNumbers: phone.map { [$0] } ?? [],
            isOnMeeshy: userId != nil,
            matchedUser: userId.map { MatchedContactUser(id: $0, username: $0) }
        )
    }

    // MARK: - Les sections

    func test_sections_suiventLOrdreDeLaPlanche() {
        XCTAssertEqual(MyFriendsSection.allCases, [.onMeeshy, .phonebookOnMeeshy, .toInvite])
    }

    func test_resolve_repartitLesAmisEtLeCarnet_dansLesTroisSections() {
        let sections = MyFriendsSections.resolve(
            friends: [friend("alice")],
            phonebook: [contact("c1", name: "Bob", onMeeshy: "bob"), contact("c2", name: "Chloé", phone: "+336")],
            query: ""
        )

        XCTAssertEqual(sections.friends.map(\.id), ["alice"])
        XCTAssertEqual(sections.phonebookOnMeeshy.map(\.id), ["c1"])
        XCTAssertEqual(sections.toInvite.map(\.id), ["c2"])
        XCTAssertEqual(sections.filled, [.onMeeshy, .phonebookOnMeeshy, .toInvite])
        XCTAssertEqual(sections.count(of: .onMeeshy), 1)
    }

    func test_unContactDuCarnetDejaAmi_neParaitQuUneFois() {
        let sections = MyFriendsSections.resolve(
            friends: [friend("alice")],
            phonebook: [contact("c1", name: "Alice", onMeeshy: "alice")],
            query: ""
        )

        XCTAssertEqual(sections.friends.map(\.id), ["alice"])
        XCTAssertTrue(sections.phonebookOnMeeshy.isEmpty)
        XCTAssertEqual(sections.filled, [.onMeeshy])
    }

    func test_uneSectionVide_nApparaitPasDansLesPuces() {
        let sections = MyFriendsSections.resolve(friends: [friend("alice")], phonebook: [contact("c2", name: "Chloé")], query: "")

        XCTAssertEqual(sections.filled, [.onMeeshy, .toInvite])
        XCTAssertFalse(MeeshySectionRail(filled: sections.filled, requested: .all).showsRail, "moins de trois sections : pas de rail")
    }

    // MARK: - La recherche

    func test_recherche_aDeuxCaracteres_porteSurToutesLesSections() {
        let sections = MyFriendsSections.resolve(
            friends: [friend("alice"), friend("bob")],
            phonebook: [contact("c1", name: "Alicia", onMeeshy: "alicia"), contact("c2", name: "Zoé")],
            query: " al "
        )

        XCTAssertTrue(MyFriendsSections.isSearching(" al "))
        XCTAssertEqual(sections.friends.map(\.id), ["alice"])
        XCTAssertEqual(sections.phonebookOnMeeshy.map(\.id), ["c1"])
        XCTAssertTrue(sections.toInvite.isEmpty)
    }

    func test_unSeulCaractere_nestPasUneRecherche() {
        let sections = MyFriendsSections.resolve(friends: [friend("alice"), friend("bob")], phonebook: [], query: "a")

        XCTAssertFalse(MyFriendsSections.isSearching("a"))
        XCTAssertEqual(sections.friends.count, 2)
    }

    func test_pendantLaRecherche_leRailSort_etLaPuceRevientApres() {
        let filled: [MyFriendsSection] = [.onMeeshy, .phonebookOnMeeshy, .toInvite]
        let searching = MeeshySectionRail(filled: filled, requested: .section(.toInvite), isSearching: true)
        XCTAssertFalse(searching.showsRail)

        let kept = MeeshySectionRail<MyFriendsSection>.kept(requested: .section(.toInvite), filled: [.onMeeshy], isSearching: true)
        XCTAssertEqual(MeeshySectionRail(filled: filled, requested: kept).selection, .section(.toInvite))
    }

    // MARK: - Les mots

    func test_lesTitresDesSections_sontDistinctsEtNonVides() {
        let titles = MyFriendsSection.allCases.map(\.title)
        XCTAssertTrue(titles.allSatisfy { !$0.isEmpty })
        XCTAssertEqual(Set(titles).count, titles.count)
    }

    func test_leCatalogue_porteLesSectionsEtLeRail_enFrancais() throws {
        let french = try Self.frenchCatalogValues()
        XCTAssertEqual(french["contacts.section.on-meeshy"], "Sur Meeshy")
        XCTAssertEqual(french["contacts.section.phonebook-on-meeshy"], "Carnet sur Meeshy")
        XCTAssertEqual(french["contacts.section.to-invite"], "À inviter")
        XCTAssertEqual(french["sections.rail.all"], "Tout")
        XCTAssertEqual(french["contacts.list.filter.affiliates"], "Filleuls", "Filleuls reste, dans le menu « Plus d'options »")
        XCTAssertNil(french["contacts.list.filter.online"], "le filtre En ligne a disparu")
        XCTAssertNil(french["contacts.list.filter.offline"], "le filtre Hors ligne a disparu")
    }

    // MARK: - Catalogue

    private struct CatalogUnreadable: Error, CustomStringConvertible {
        let description: String
    }

    /// Valeurs françaises du catalogue de l'app, lues sur l'arbre source : la langue du simulateur
    /// ne décide pas du résultat.
    private static func frenchCatalogValues() throws -> [String: String] {
        let repoRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Contacts
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()   // repo root

        let catalog = repoRoot.appendingPathComponent("apps/ios/Meeshy/Localizable.xcstrings")
        guard FileManager.default.fileExists(atPath: catalog.path) else {
            throw XCTSkip("Catalogue introuvable depuis \(repoRoot.path) — arbre source indisponible")
        }

        let data = try Data(contentsOf: catalog)
        guard let root = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              let strings = root["strings"] as? [String: Any] else {
            throw CatalogUnreadable(description: "Catalogue illisible : \(catalog.path)")
        }

        var values: [String: String] = [:]
        for (key, entry) in strings {
            guard let entry = entry as? [String: Any],
                  let localizations = entry["localizations"] as? [String: Any],
                  let french = localizations["fr"] as? [String: Any],
                  let unit = french["stringUnit"] as? [String: Any],
                  let value = unit["value"] as? String else { continue }
            values[key] = value
        }
        return values
    }
}
