import XCTest
@testable import MeeshySDK

/// #26646 — ce qu'une connexion du socket doit relire, et quand. La loi seule, sans réseau ni socket :
/// `ConversationCatchUpFreshnessTests` la joue à travers le pont.
final class ConversationCatchUpCoverageTests: XCTestCase {

    private let start = Date(timeIntervalSince1970: 1_798_000_000)

    private func at(_ seconds: TimeInterval) -> Date { start.addingTimeInterval(seconds) }

    /// Un socket ouvert à 0 s, catégories et préférences lues à 1 s.
    private func makeReadCoverage() -> ConversationCatchUpCoverage {
        var coverage = ConversationCatchUpCoverage()
        coverage.listen(from: at(0))
        coverage.answered(.categories, askedAt: at(1))
        coverage.answered(.servedPreferences, askedAt: at(1))
        return coverage
    }

    // MARK: - La fenêtre

    /// La même fenêtre que les réglages, eux aussi relus à la reconnexion : deux valeurs divergeraient en silence.
    @MainActor
    func test_window_isTheOneOfTheOtherReconnectionReads() {
        XCTAssertEqual(ConversationCatchUpCoverage.window, UserPreferencesManager.unannouncedFreshness)
    }

    // MARK: - Ce qui se lit tout de suite

    func test_reading_neverRead_isNow() {
        var coverage = ConversationCatchUpCoverage()
        coverage.listen(from: at(0))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(1)), .now)
        XCTAssertEqual(coverage.reading(of: .servedPreferences, at: at(1)), .now)
    }

    func test_reading_afterALongCut_isNow() {
        var coverage = makeReadCoverage()
        coverage.cut(at: at(60))
        coverage.listen(from: at(360))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(360)), .now)
    }

    /// Une horloge reculée ne dit plus l'âge de la coupure : elle ne fait pas passer la donnée pour à jour.
    func test_reading_whenTheClockWentBack_isNow() {
        var coverage = makeReadCoverage()
        coverage.cut(at: at(60))
        coverage.listen(from: at(30))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(30)), .now)
    }

    /// Une connexion sans coupure vue (transport remplacé sans signal) : la durée du trou est inconnue.
    func test_reading_afterAConnectionWhoseCutWasNotSeen_isNow() {
        var coverage = makeReadCoverage()
        coverage.listen(from: at(10))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(10)), .now)
    }

    // MARK: - Ce qui attend, et jusqu'à quand

    func test_reading_whileTheSocketNeverDropped_isNone() {
        XCTAssertEqual(makeReadCoverage().reading(of: .categories, at: at(86_400)), .none)
    }

    func test_reading_afterAShortCut_waitsForTheWindowOpenedByTheCut() {
        var coverage = makeReadCoverage()
        coverage.cut(at: at(60))
        coverage.listen(from: at(70))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(70)), .later(at(360)))
        XCTAssertEqual(coverage.reading(of: .categories, at: at(360)), .now)
    }

    /// Des coupures qui se suivent ne repoussent pas l'échéance : ce que la première a fait manquer attend cinq minutes au
    /// plus, jamais cinq minutes après la dernière.
    func test_reading_afterSeveralShortCuts_keepsTheFirstDeadline() {
        var coverage = makeReadCoverage()
        for second in stride(from: 60.0, to: 360.0, by: 60.0) {
            coverage.cut(at: at(second))
            coverage.listen(from: at(second + 10))
            XCTAssertEqual(coverage.reading(of: .categories, at: at(second + 10)), .later(at(360)))
        }
    }

    /// Coupé, rien ne se lit : la connexion suivante décide.
    func test_reading_whileCut_isNone() {
        var coverage = makeReadCoverage()
        coverage.cut(at: at(60))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(3_600)), .none)
    }

    // MARK: - Ce qu'une réponse vaut

    /// Une lecture partie puis coupée n'est sûre que jusqu'à son départ.
    func test_answered_afterTheSocketDropped_isGoodOnlyUntilItsRequest() {
        var coverage = ConversationCatchUpCoverage()
        coverage.listen(from: at(0))
        coverage.cut(at: at(5))
        coverage.answered(.categories, askedAt: at(1))
        coverage.listen(from: at(20))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(20)), .later(at(301)))
    }

    func test_answered_afterADropAndAReturn_isGoodOnlyUntilItsRequest() {
        var coverage = ConversationCatchUpCoverage()
        coverage.listen(from: at(0))
        coverage.cut(at: at(5))
        coverage.listen(from: at(8))
        coverage.answered(.categories, askedAt: at(1))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(8)), .later(at(301)))
    }

    /// La réponse de l'une ne vaut rien pour l'autre.
    func test_answered_isCountedPerRead() {
        var coverage = ConversationCatchUpCoverage()
        coverage.listen(from: at(0))
        coverage.answered(.servedPreferences, askedAt: at(1))
        coverage.cut(at: at(60))
        coverage.listen(from: at(70))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(70)), .now, "jamais lues : la connexion les lit")
        XCTAssertEqual(coverage.reading(of: .servedPreferences, at: at(70)), .later(at(360)))
    }

    // MARK: - L'annonce

    func test_announce_afterAShortCut_makesTheReadDueNow() {
        var coverage = makeReadCoverage()
        coverage.cut(at: at(60))
        coverage.listen(from: at(70))

        XCTAssertTrue(coverage.announce(.categories))

        XCTAssertEqual(coverage.reading(of: .categories, at: at(71)), .now)
        XCTAssertEqual(coverage.reading(of: .servedPreferences, at: at(71)), .later(at(360)),
                       "une annonce de catégories ne dit rien des préférences")
        XCTAssertFalse(coverage.announce(.categories), "une seconde annonce ne demande pas une seconde lecture")
    }

    /// L'annonce porte sa charge : sans coupure à rattraper, elle suffit.
    func test_announce_whileTheSocketNeverDropped_asksForNothing() {
        var coverage = makeReadCoverage()

        XCTAssertFalse(coverage.announce(.categories))
        XCTAssertEqual(coverage.reading(of: .categories, at: at(2)), .none)
    }
}
