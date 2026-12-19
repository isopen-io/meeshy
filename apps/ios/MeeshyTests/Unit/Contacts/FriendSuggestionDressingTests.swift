import XCTest
@testable import Meeshy
import MeeshySDK

/// Ce qu'une personne proposée donne à voir (#21354) : sa teinte, ses langues, son pays. Les noms attendus se
/// lisent dans une locale ÉPINGLÉE : le témoin ne dépend pas de la langue du poste.
@MainActor
final class FriendSuggestionDressingTests: XCTestCase {

    private let french = Locale(identifier: "fr_FR")

    private func dressing(
        name: String = "Alice",
        languages: [String] = [],
        countryCode: String? = nil,
        accentColor: String? = nil
    ) -> FriendSuggestionDressing {
        FriendSuggestionDressing(suggestion: FriendSuggestion(
            id: "u1", username: "alice", displayName: name,
            languages: languages, countryCode: countryCode, accentColor: accentColor
        ))
    }

    // MARK: - Teinte

    func test_accentColor_served_isUsedWithoutItsHash() {
        XCTAssertEqual(dressing(accentColor: "#2A9D8F").accentColor, "2A9D8F")
        XCTAssertEqual(dressing(accentColor: "2A9D8F").accentColor, "2A9D8F")
    }

    func test_accentColor_absent_fallsBackToTheColorOfTheName() {
        XCTAssertEqual(dressing(name: "Alice").accentColor, DynamicColorGenerator.colorForName("Alice"))
    }

    func test_accentColor_unreadable_fallsBackToTheColorOfTheName() {
        let expected = DynamicColorGenerator.colorForName("Alice")

        XCTAssertEqual(dressing(accentColor: "teal").accentColor, expected)
        XCTAssertEqual(dressing(accentColor: "#12").accentColor, expected)
        XCTAssertEqual(dressing(accentColor: "").accentColor, expected)
    }

    // MARK: - Langues

    func test_languages_twoOrFewer_areAllShownWithoutOverflow() {
        let sut = dressing(languages: ["fr", "pt"])

        XCTAssertEqual(sut.shownLanguages, ["FR", "PT"])
        XCTAssertEqual(sut.hiddenLanguageCount, 0)
        XCTAssertNil(sut.overflowLabel)
    }

    func test_languages_moreThanTwo_showsTwoAndCountsTheRest() {
        let sut = dressing(languages: ["fr", "pt", "en", "es"])

        XCTAssertEqual(sut.shownLanguages, ["FR", "PT"])
        XCTAssertEqual(sut.hiddenLanguageCount, 2)
        XCTAssertEqual(sut.overflowLabel, "+2")
    }

    func test_languages_duplicatesAndBlanks_areCountedOnce() {
        let sut = dressing(languages: ["fr", "FR", " ", "pt", ""])

        XCTAssertEqual(sut.shownLanguages, ["FR", "PT"])
        XCTAssertNil(sut.overflowLabel)
    }

    func test_languageNames_includeTheLanguagesTheOverflowHides() throws {
        let sut = dressing(languages: ["fr", "pt", "en"])
        let english = try XCTUnwrap(french.localizedString(forLanguageCode: "en"))

        XCTAssertEqual(sut.languageNames(locale: french).count, 3)
        XCTAssertEqual(sut.languageNames(locale: french).last, english)
    }

    // MARK: - Pays

    func test_country_served_showsItsFlagAndSaysItsLocalizedName() throws {
        let sut = dressing(countryCode: "pt")

        XCTAssertEqual(sut.countryCode, "PT")
        XCTAssertEqual(sut.flag, CountryFlag.emoji(for: "PT"))
        XCTAssertEqual(sut.countryName(locale: french), try XCTUnwrap(french.localizedString(forRegionCode: "PT")))
    }

    func test_country_absentOrUnreadable_showsNothing() {
        XCTAssertNil(dressing(countryCode: nil).flag)
        XCTAssertNil(dressing(countryCode: "").flag)
        XCTAssertNil(dressing(countryCode: "PRT").flag)
        XCTAssertNil(dressing(countryCode: "1A").countryName(locale: french))
    }

    func test_hasChips_isFalseOnlyWithoutLanguageNorCountry() {
        XCTAssertFalse(dressing().hasChips)
        XCTAssertTrue(dressing(languages: ["fr"]).hasChips)
        XCTAssertTrue(dressing(countryCode: "BR").hasChips)
    }

    // MARK: - VoiceOver

    func test_spokenSummary_saysNameReasonLanguagesAndCountryInOrder() throws {
        let sut = dressing(languages: ["pt"], countryCode: "BR")
        let language = try XCTUnwrap(french.localizedString(forLanguageCode: "pt"))
        let country = try XCTUnwrap(french.localizedString(forRegionCode: "BR"))

        XCTAssertEqual(
            sut.spokenSummary(name: "Alice", reason: "Raison", locale: french),
            "Alice, Raison, \(language), \(country)"
        )
    }

    func test_spokenSummary_withoutDressingNorReason_saysTheNameOnly() {
        XCTAssertEqual(dressing().spokenSummary(name: "Alice", reason: nil, locale: french), "Alice")
    }
}
