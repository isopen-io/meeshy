import XCTest
@testable import Meeshy

/// L'en-tête du détail d'un post porte l'auteur et la langue (#24315) : entre
/// (x) et (⋯), « Auteur · durée » puis les drapeaux des AUTRES langues
/// disponibles et le glyphe des traductions. Le bloc auteur et la marque
/// « Traduit du … · Voir l'original » quittent la page, et le média prend leur
/// hauteur.
final class PostDetailHeaderTests: XCTestCase {

    // MARK: - Les drapeaux de l'en-tête

    func test_resolve_translationServed_offersTheOriginalFirst_thenThePrism_thenTheRest() {
        let languages = PostDetailHeaderLanguages.resolve(
            served: "en", originalLanguage: "fr",
            translatedLanguages: ["de", "en", "es"], prism: ["en", "es"])
        XCTAssertEqual(languages.switchable, ["fr", "es", "de"])
    }

    func test_resolve_neverOffersTheLanguageBeingRead() {
        let languages = PostDetailHeaderLanguages.resolve(
            served: "fr", originalLanguage: "fr",
            translatedLanguages: ["en"], prism: ["fr", "en"])
        XCTAssertEqual(languages.switchable, ["en"])
    }

    func test_resolve_afterSwitching_offersTheLanguagePreviouslyRead() {
        let before = PostDetailHeaderLanguages.resolve(
            served: "en", originalLanguage: "fr", translatedLanguages: ["en", "es"], prism: ["en"])
        let after = PostDetailHeaderLanguages.resolve(
            served: "es", originalLanguage: "fr", translatedLanguages: ["en", "es"], prism: ["en"])
        XCTAssertFalse(before.switchable.contains("en"))
        XCTAssertTrue(after.switchable.contains("en"), "le drapeau de la langue quittée revient pour y revenir")
    }

    func test_resolve_aPrismLanguageBelowTheFirstRank_comesBeforeTheRest() {
        let languages = PostDetailHeaderLanguages.resolve(
            served: "fr", originalLanguage: "ja",
            translatedLanguages: ["ar", "de", "fr", "pt"], prism: ["fr", "it", "pt"])
        XCTAssertEqual(languages.switchable, ["ja", "pt", "ar", "de"])
    }

    func test_resolve_mixedCaseCodes_areNormalized_andDeduplicated() {
        let languages = PostDetailHeaderLanguages.resolve(
            served: "EN", originalLanguage: "FR", translatedLanguages: ["En", "fr", "ES"], prism: ["es"])
        XCTAssertEqual(languages.switchable, ["fr", "es"])
    }

    func test_resolve_unknownOriginal_offersOnlyTheTranslations() {
        let languages = PostDetailHeaderLanguages.resolve(
            served: "fr", originalLanguage: nil, translatedLanguages: ["en", "fr"], prism: ["fr"])
        XCTAssertEqual(languages.switchable, ["en"])
    }

    func test_visibleFlags_beyondTheLimit_returnsTheOverflowCount() {
        let languages = PostDetailHeaderLanguages(switchable: ["fr", "es", "de", "it", "pt"])
        let visible = languages.visibleFlags(limit: 3)
        XCTAssertEqual(visible.codes, ["fr", "es", "de"])
        XCTAssertEqual(visible.overflow, 2)
    }

    func test_visibleFlags_withinTheLimit_hasNoOverflow() {
        let visible = PostDetailHeaderLanguages(switchable: ["fr"]).visibleFlags(limit: 3)
        XCTAssertEqual(visible.codes, ["fr"])
        XCTAssertEqual(visible.overflow, 0)
    }

    // MARK: - La durée courte

    func test_age_sixDaysAgo_inFrench_isOneShortUnit() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let label = PostDetailHeaderAge.label(since: now.addingTimeInterval(-6 * 86_400 - 3_600),
                                              now: now, locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(label.filter(\.isNumber), "6")
        XCTAssertTrue(label.contains("j"), label)
        XCTAssertLessThanOrEqual(label.count, 5, label)
    }

    func test_age_underAMinute_saysOneMinute_neverZero() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let label = PostDetailHeaderAge.label(since: now.addingTimeInterval(-5), now: now,
                                              locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(label.filter(\.isNumber), "1")
    }

    func test_age_aFutureDate_isClampedToOneMinute() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let label = PostDetailHeaderAge.label(since: now.addingTimeInterval(120), now: now,
                                              locale: Locale(identifier: "fr_FR"))
        XCTAssertEqual(label.filter(\.isNumber), "1")
    }

    // MARK: - Gardes de source

    func test_textZone_mountsNoAuthorBlock_noPoints_noTranslationMark() throws {
        let zone = try source("Meeshy/Features/Main/Views/PostDetailView+TextZone.swift")
        XCTAssertFalse(zone.contains("context: .postAuthor"), "l'avatar de l'auteur quitte le détail")
        XCTAssertFalse(zone.contains("PostDateWithPoints("), "le gain d'étincelles quitte le détail")
        XCTAssertFalse(zone.contains("PostDetailTranslationLines("), "« Traduit du … · Voir l'original » quitte le détail")
        XCTAssertFalse(zone.contains("authorReachLine"), "la portée quitte le détail")
    }

    func test_header_mountsTheIdentityBetweenCloseAndMore_andNoRevealedAuthor() throws {
        let header = try source("Meeshy/Features/Main/Views/PostDetailView+Header.swift")
        XCTAssertTrue(header.contains("PostDetailHeaderIdentity("), "l'auteur et la langue montent dans l'en-tête")
        XCTAssertFalse(header.contains("centerReveal:"), "plus de pastille révélée au défilement")
        XCTAssertFalse(header.contains("MeeshyAvatar("), "l'en-tête ne porte aucun avatar")
    }

    func test_identity_wiresBothLinesToTheirActions() throws {
        let identity = try source("Meeshy/Features/Main/Components/PostDetailHeaderIdentity.swift")
        XCTAssertTrue(identity.contains("onAuthor"), "le nom ouvre le profil")
        XCTAssertTrue(identity.contains("onAge"), "la durée ouvre le profil sur la publication")
        XCTAssertTrue(identity.contains("LanguageFlagChip("), "les drapeaux sont le contrôle unique du dépôt")
        XCTAssertTrue(identity.contains("TranslationsBadge("), "le glyphe ouvre le panneau des traductions")
    }

    private func source(_ path: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(path), encoding: .utf8)
    }
}
