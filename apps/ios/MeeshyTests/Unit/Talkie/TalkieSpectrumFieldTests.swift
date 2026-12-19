import XCTest
@testable import Meeshy

/// Le champ spectral du talkie (#24075) : il ne se montre que pendant MA voix vers la personne, son voile suit le
/// niveau réel, et il occupe le bloc entier — sans fond ni enveloppe sur le profil.
@MainActor
final class TalkieSpectrumFieldTests: XCTestCase {

    private func key(_ userId: String, _ direction: TalkieVoiceDirection) -> TalkieVoiceKey {
        TalkieVoiceKey(userId: userId, direction: direction)
    }

    func test_shows_onlyForThatPersonInThatDirection() {
        let voices: Set<TalkieVoiceKey> = [key("awa", .outgoing), key("lina", .incoming)]

        XCTAssertTrue(TalkieSpectrumFieldLaw.shows(userId: "awa", direction: .outgoing, voices: voices))
        XCTAssertFalse(TalkieSpectrumFieldLaw.shows(userId: "awa", direction: .incoming, voices: voices))
        XCTAssertFalse(TalkieSpectrumFieldLaw.shows(userId: "lina", direction: .outgoing, voices: voices))
        XCTAssertFalse(TalkieSpectrumFieldLaw.shows(userId: "awa", direction: .outgoing, voices: []))
    }

    func test_veil_followsTheLevel_betweenItsBounds() {
        XCTAssertEqual(TalkieSpectrumFieldLaw.veilOpacity(level: 0), TalkieSpectrumFieldLaw.veilAtSilence)
        XCTAssertEqual(TalkieSpectrumFieldLaw.veilOpacity(level: 1), TalkieSpectrumFieldLaw.veilAtFullVoice, accuracy: 1e-9)
        XCTAssertGreaterThan(TalkieSpectrumFieldLaw.veilOpacity(level: 0.6), TalkieSpectrumFieldLaw.veilOpacity(level: 0.2))
    }

    func test_veil_outOfRangeOrUnreadableLevel_staysBounded() {
        XCTAssertEqual(TalkieSpectrumFieldLaw.veilOpacity(level: 4), TalkieSpectrumFieldLaw.veilAtFullVoice, accuracy: 1e-9)
        XCTAssertEqual(TalkieSpectrumFieldLaw.veilOpacity(level: -1), TalkieSpectrumFieldLaw.veilAtSilence)
        XCTAssertEqual(TalkieSpectrumFieldLaw.veilOpacity(level: .nan), TalkieSpectrumFieldLaw.veilAtSilence)
    }

    func test_stage_theFieldReadsTheRealBandsOfMyVoice() {
        let stage = TalkieVoiceStage()
        let now = TalkieVoiceStage.hostNow()
        stage.begin(userId: "awa", direction: .outgoing, at: Date())
        (0..<24).forEach { _ in
            stage.push(userId: "awa", direction: .outgoing,
                       bands: [Float](repeating: 0.8, count: TalkieBubbleLaw.bandCount), at: now - 1)
        }

        let level = TalkieBubbleLaw.meanLevel(bands: stage.bands(for: "awa", direction: .outgoing, now: now))

        XCTAssertGreaterThan(level, 0.5, "le champ dessine ce que le micro a mesuré")
        XCTAssertGreaterThan(TalkieSpectrumFieldLaw.veilOpacity(level: level), TalkieSpectrumFieldLaw.veilAtSilence)
    }

    // MARK: - Où le champ se pose (gardes de source)

    func test_profileBlock_hasNeitherGlassNorEnvelope_andCarriesTheField() throws {
        let row = AppSourceGuard.stripComments(try source("Meeshy/Features/Talkie/ProfileTalkieRow.swift"))

        XCTAssertFalse(row.contains(".meeshyGlass("), "le bloc n'a plus de fond")
        XCTAssertFalse(row.contains(".padding(MeeshySpacing.lg)"), "ni sa grosse enveloppe")
        XCTAssertTrue(row.contains("TalkieSpectrumField(userId: userId, tint: tint)"))
    }

    func test_mapCard_carriesTheFieldBehindItsWholeContent() throws {
        let cards = AppSourceGuard.stripComments(try source("Meeshy/Features/UnifiedMap/UnifiedMapPersonCardRow.swift"))

        XCTAssertTrue(cards.contains(".background { spectrum(card) }"))
        XCTAssertTrue(cards.contains("TalkieSpectrumField(userId: card.id"))
    }

    func test_field_drawsInItsOwnCanvas_andStandsStillUnderReducedMotion() throws {
        let field = AppSourceGuard.stripComments(try source("Meeshy/Features/Talkie/TalkieSpectrumField.swift"))

        XCTAssertTrue(field.contains("TimelineView(.animation)"))
        XCTAssertTrue(field.contains("Canvas {"))
        XCTAssertTrue(field.contains("TalkieSpectrumFieldLaw.reducedLevel"))
        XCTAssertTrue(field.contains(".allowsHitTesting(false)"))
        XCTAssertFalse(field.contains("@Published"), "aucun échantillon ne se publie")
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
