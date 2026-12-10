import XCTest
import Combine
@testable import MeeshyUI
@testable import MeeshySDK

/// **Le magasin des favoris et des récents.**
@MainActor
final class StickerUsageStoreTests: XCTestCase {

    /// Un domaine JETABLE par test. Lire `.standard` écrirait dans les
    /// préférences de l'app hôte et rendrait deux suites dépendantes de leur
    /// ordre — le piège que la grappe des tests nomme « domaine de l'app hôte ».
    private func makeSUT() -> StickerUsageStore {
        let domaine = "test.\(UUID().uuidString)"
        return StickerUsageStore(defaults: UserDefaults(suiteName: domaine)!)
    }

    func test_poser_metLaDecorationEnTeteDesRecents() {
        let sut = makeSUT()
        sut.noteUse(.emoji("🎬"))
        sut.noteUse(.emoji("🔥"))
        XCTAssertEqual(sut.recents.map(\.value), ["🔥", "🎬"])
    }

    /// **Reposer ne DUPLIQUE pas, ça REMONTE.** Sans cette règle, la liste se
    /// remplirait du même sticker et perdrait exactement ce qu'elle donne : la
    /// variété de ce qu'on a fait.
    func test_reposerUneDecoration_laRemonteSansLaDupliquer() {
        let sut = makeSUT()
        sut.noteUse(.emoji("🎬"))
        sut.noteUse(.emoji("🔥"))
        sut.noteUse(.emoji("🎬"))
        XCTAssertEqual(sut.recents.map(\.value), ["🎬", "🔥"])
    }

    /// **Les récents sont BORNÉS.** Au-delà, retrouver quelque chose y coûte
    /// autant que dans le catalogue : la liste cesse d'être un raccourci.
    /// Cinquante depuis le 2026-09-05 (directive porteur). Le témoin ne cite
    /// PAS le nombre : il interroge la constante, donc il survit au prochain
    /// arbitrage sans mentir entre-temps. Ce qu'il garde est la BORNE, pas sa
    /// valeur.
    func test_lesRecents_sontBornes() {
        let sut = makeSUT()
        for i in 0...(StickerUsageStore.recentsLimit + 10) {
            sut.noteUse(.emoji("e\(i)"))
        }
        XCTAssertEqual(sut.recents.count, StickerUsageStore.recentsLimit)
        XCTAssertEqual(sut.recents.first?.value, "e\(StickerUsageStore.recentsLimit + 10)",
                       "la plus récente reste en tête")
    }

    /// **Les FAVORIS ne le sont pas**, et c'est une distinction, pas un oubli :
    /// ils sont posés à la main, donc déjà bornés par l'intention de l'auteur.
    /// En refuser un serait refuser une intention explicite.
    func test_lesFavoris_neSontPasBornes() {
        let sut = makeSUT()
        for i in 0...(StickerUsageStore.recentsLimit + 5) {
            sut.toggleFavorite(.emoji("f\(i)"))
        }
        XCTAssertGreaterThan(sut.favorites.count, StickerUsageStore.recentsLimit)
    }

    func test_epinglerPuisDepingler_rendLaListeAuMemeEtat() {
        let sut = makeSUT()
        XCTAssertFalse(sut.isFavorite(.emoji("⭐️")))
        sut.toggleFavorite(.emoji("⭐️"))
        XCTAssertTrue(sut.isFavorite(.emoji("⭐️")))
        sut.toggleFavorite(.emoji("⭐️"))
        XCTAssertFalse(sut.isFavorite(.emoji("⭐️")))
        XCTAssertEqual(sut.favorites, [])
    }

    /// **Le nouvel épinglé passe en TÊTE.** Le chercher en bas d'une liste
    /// qu'on vient d'allonger serait le contraire d'un raccourci.
    func test_unNouvelEpingle_passeEnTete() {
        let sut = makeSUT()
        sut.toggleFavorite(.emoji("🎬"))
        sut.toggleFavorite(.emoji("🔥"))
        XCTAssertEqual(sut.favorites.map(\.value), ["🔥", "🎬"])
    }

    /// **Ce qui est retenu SURVIT à la fermeture.** Le témoin monte un SECOND
    /// magasin sur le même domaine : c'est la seule façon d'éprouver la
    /// persistance sans se fier à l'instance qui vient d'écrire.
    func test_lesFavoris_survivent_aUneNouvelleInstance() {
        let domaine = "test.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: domaine)!
        let premier = StickerUsageStore(defaults: defaults)
        premier.toggleFavorite(.emoji("⭐️"))
        premier.noteUse(.emoji("🎬"))

        let second = StickerUsageStore(defaults: defaults)
        XCTAssertEqual(second.favorites.map(\.value), ["⭐️"])
        XCTAssertEqual(second.recents.map(\.value), ["🎬"])
    }

    /// Récents et favoris appartiennent au COMPTE : sous des clés globales, le
    /// compte suivant voyait les cinquante derniers stickers du précédent.
    func test_recentsAndFavorites_arePerAccount() {
        let defaults = UserDefaults(suiteName: "test.\(UUID().uuidString)")!
        let accounts = PassthroughSubject<String?, Never>()
        let sut = StickerUsageStore(defaults: defaults, accountChanges: accounts.eraseToAnyPublisher())
        accounts.send("A")
        sut.noteUse(.emoji("🎬"))
        sut.toggleFavorite(.emoji("⭐️"))

        accounts.send("B")
        XCTAssertTrue(sut.recents.isEmpty)
        XCTAssertTrue(sut.favorites.isEmpty)

        accounts.send("A")
        XCTAssertEqual(sut.recents.map(\.value), ["🎬"])
        XCTAssertEqual(sut.favorites.map(\.value), ["⭐️"])
    }

    /// Les listes d'avant le correctif (clés globales) reviennent au premier
    /// compte, et à lui seul.
    func test_legacyGlobalLists_goToTheFirstAccountOnly() {
        let defaults = UserDefaults(suiteName: "test.\(UUID().uuidString)")!
        let legacy = StickerUsageStore(defaults: defaults, accountChanges: Just(nil).eraseToAnyPublisher())
        legacy.noteUse(.emoji("🎬"))

        let accounts = PassthroughSubject<String?, Never>()
        let sut = StickerUsageStore(defaults: defaults, accountChanges: accounts.eraseToAnyPublisher())
        accounts.send("A")
        XCTAssertEqual(sut.recents.map(\.value), ["🎬"])
        accounts.send("B")
        XCTAssertTrue(sut.recents.isEmpty)
    }

    /// **Des préférences corrompues coûtent des favoris, jamais un écran.**
    /// Une lecture qui échoue rend `[]` — la feuille s'ouvre vide plutôt que
    /// de ne pas s'ouvrir.
    func test_desPreferencesIllisibles_rendentUneListeVide() {
        let domaine = "test.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: domaine)!
        defaults.set(Data([0x00, 0x01, 0x02]), forKey: "meeshy.sticker.favorites")
        XCTAssertEqual(StickerUsageStore(defaults: defaults).favorites, [])
    }
}
