import Combine
import XCTest
@testable import MeeshySDK

/// #26048 — les modèles d'un pack d'apparence NON embarqué se nomment par le fichier de noms que
/// le pack sert pour la langue du lecteur (`strings`), jamais par leur clé : « Clair de lune »,
/// pas « nous-deux-lune ». Le fichier est adressé par contenu, vérifié, gardé hors ligne ; un nom
/// embarqué n'est jamais remplacé.
final class ServedAppearanceNamesTests: XCTestCase {

    private typealias F = ServedAppearanceFixtures

    private static let slug = "nous-deux"

    private static func names(_ table: [String: String]) -> F.Contract {
        let data = (try? JSONSerialization.data(withJSONObject: table, options: [.sortedKeys])) ?? Data()
        return F.Contract(data: data, ref: F.ref(for: data))
    }

    private static var fr: F.Contract {
        names(["nous-deux-lune": "Clair de lune", "nous-deux-savane": "Savane"])
    }

    private static var en: F.Contract { names(["nous-deux-lune": "Moonlight"]) }

    private static func detail(strings: [String: F.Contract]) -> ShopPack {
        ShopPack(slug: slug, name: "Nous deux", origin: .official, installed: true,
                 contract: F.wallpaper.ref, strings: strings.mapValues(\.ref))
    }

    private static func network(_ files: [F.Contract]) -> [String: Data] {
        Dictionary(([F.wallpaper] + files).map { ($0.src, $0.data) }, uniquingKeysWith: { first, _ in first })
    }

    private func store(bytes: FakeContractBytes, details: FakePackDetails, defaults: UserDefaults = F.defaults(),
                       languages: [String]) -> ServedAppearanceStore {
        ServedAppearanceStore(bytes: bytes, detail: { try await details.fetch(domain: $0, slug: $1) },
                              defaults: defaults, languages: { languages })
    }

    private func details(strings: [String: F.Contract]) -> FakePackDetails {
        FakePackDetails(["wallpaper/\(Self.slug)": Self.detail(strings: strings)])
    }

    private func name(_ sut: ServedAppearanceStore, _ key: String, _ language: String) -> String? {
        sut.designName(domain: .wallpaper, slug: Self.slug, key: key, language: language)
    }

    // MARK: Le nom servi

    func test_designName_isNil_beforeTheNamesFileIsOnTheDevice() {
        let sut = store(bytes: FakeContractBytes(network: Self.network([Self.fr, Self.en])),
                        details: details(strings: ["fr": Self.fr, "en": Self.en]), languages: ["en"])

        XCTAssertNil(name(sut, "nous-deux-lune", "fr"))
    }

    func test_prepare_servesTheReadersLanguage_thenFrench() async {
        let sut = store(bytes: FakeContractBytes(network: Self.network([Self.fr, Self.en])),
                        details: details(strings: ["fr": Self.fr, "en": Self.en]), languages: ["en"])

        await sut.prepare(domain: .wallpaper, slug: Self.slug)

        XCTAssertEqual(name(sut, "nous-deux-lune", "fr"), "Clair de lune")
        XCTAssertEqual(name(sut, "nous-deux-lune", "en"), "Moonlight")
        XCTAssertEqual(name(sut, "nous-deux-lune", "en-GB"), "Moonlight")
        XCTAssertEqual(name(sut, "nous-deux-savane", "en"), "Savane", "un nom absent de la langue retombe sur le français")
        XCTAssertEqual(name(sut, "nous-deux-lune", "de"), "Clair de lune", "une langue que le pack ne sert pas lit le français")
        XCTAssertNil(name(sut, "nous-deux-inconnu", "fr"))
        XCTAssertNil(sut.designName(domain: .banner, slug: Self.slug, key: "nous-deux-lune", language: "fr"),
                     "les noms d'un pack de fonds ne nomment rien d'un autre domaine")
    }

    func test_designName_isNil_whenThePackServesNoNames_orTheFileIsUnreachable() async {
        let silent = store(bytes: FakeContractBytes(network: Self.network([])), details: details(strings: [:]), languages: ["fr"])
        await silent.prepare(domain: .wallpaper, slug: Self.slug)
        XCTAssertNil(name(silent, "nous-deux-lune", "fr"))

        let unreachable = store(bytes: FakeContractBytes(network: Self.network([])),
                                details: details(strings: ["fr": Self.fr]), languages: ["fr"])
        await unreachable.prepare(domain: .wallpaper, slug: Self.slug)
        XCTAssertNil(name(unreachable, "nous-deux-lune", "fr"))
        XCTAssertNotNil(unreachable.contract(domain: .wallpaper, slug: Self.slug), "le contrat arrive sans ses noms")
    }

    func test_names_refuseBytesThatDoNotCarryTheAnnouncedDigest() async {
        var network = Self.network([])
        network[Self.fr.src] = Self.en.data
        let bytes = FakeContractBytes(network: network)
        let sut = store(bytes: bytes, details: details(strings: ["fr": Self.fr]), languages: ["fr"])

        await sut.prepare(domain: .wallpaper, slug: Self.slug)

        XCTAssertNil(name(sut, "nous-deux-lune", "fr"))
        XCTAssertNil(bytes.stored[Self.fr.src], "un octet altéré ne s'écrit pas")
    }

    // MARK: Hors ligne

    func test_namesSeenOnce_areReadSynchronouslyByAFreshStoreOffline() async {
        let defaults = F.defaults()
        let bytes = FakeContractBytes(network: Self.network([Self.fr]))
        let online = details(strings: ["fr": Self.fr])
        await store(bytes: bytes, details: online, defaults: defaults, languages: ["fr"]).prepare(domain: .wallpaper, slug: Self.slug)

        bytes.goOffline()
        online.goOffline()
        let fetchesBefore = bytes.fetches
        let relaunched = store(bytes: bytes, details: online, defaults: defaults, languages: ["fr"])

        XCTAssertEqual(name(relaunched, "nous-deux-lune", "fr"), "Clair de lune")
        XCTAssertEqual(bytes.fetches, fetchesBefore, "lu sur le disque, sans réseau")
    }

    func test_aLanguageNotYetOnTheDevice_isFetchedAtFirstLookup_thenAnnounced() async {
        let sut = store(bytes: FakeContractBytes(network: Self.network([Self.fr, Self.en])),
                        details: details(strings: ["fr": Self.fr, "en": Self.en]), languages: ["fr"])
        await sut.prepare(domain: .wallpaper, slug: Self.slug)
        let announced = expectation(description: "noms anglais arrivés")
        let subscription = sut.changes.sink { announced.fulfill() }

        XCTAssertEqual(name(sut, "nous-deux-lune", "en"), "Clair de lune", "le français sert en attendant, jamais la clé")
        await fulfillment(of: [announced], timeout: 1)
        subscription.cancel()

        XCTAssertEqual(name(sut, "nous-deux-lune", "en"), "Moonlight")
    }

    // MARK: Le libellé d'un sélecteur

    func test_designLabel_embeddedName_thenServedName_thenKey() async throws {
        let catalog = AppearanceCatalog.shared
        let embeddedKey = try XCTUnwrap(catalog.wallpaperPacks.first { $0.slug == "heritages" }?.designs.first?.key)
        let embeddedName = try XCTUnwrap(catalog.designName(embeddedKey, language: "fr"))
        let served = Self.names(["nous-deux-lune": "Clair de lune", embeddedKey: "Nom servi"])
        let sut = store(bytes: FakeContractBytes(network: Self.network([served])),
                        details: details(strings: ["fr": served]), languages: ["fr"])
        await sut.prepare(domain: .wallpaper, slug: Self.slug)

        XCTAssertEqual(sut.designLabel(embeddedKey, pack: Self.slug, domain: .wallpaper, language: "fr", catalog: catalog),
                       embeddedName, "un nom servi ne remplace jamais un nom embarqué")
        XCTAssertEqual(sut.designLabel("nous-deux-lune", pack: Self.slug, domain: .wallpaper, language: "fr", catalog: catalog),
                       "Clair de lune")
        XCTAssertEqual(sut.designLabel("nous-deux-inconnu", pack: Self.slug, domain: .wallpaper, language: "fr", catalog: catalog),
                       "nous-deux-inconnu")
    }
}
