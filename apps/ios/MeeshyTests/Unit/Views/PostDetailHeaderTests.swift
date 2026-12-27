import XCTest
@testable import Meeshy

/// L'en-tête du détail d'un post porte l'auteur (#24315) : entre (x) et (⋯),
/// « Auteur · durée ». Le bloc auteur a quitté la page, et le média prend sa
/// hauteur. La marque de traduction, elle, est au pied du texte (#26425) :
/// `PostTextFootTests` en tient l'anatomie.
final class PostDetailHeaderTests: XCTestCase {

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

    func test_textZone_mountsNoAuthorBlock_noPoints_noTranslatedFromLines() throws {
        let zone = try source("Meeshy/Features/Main/Views/PostDetailView+TextZone.swift")
        XCTAssertFalse(zone.contains("context: .postAuthor"), "l'avatar de l'auteur quitte le détail")
        XCTAssertFalse(zone.contains("PostDateWithPoints("), "le gain d'étincelles quitte le détail")
        XCTAssertFalse(zone.contains("PostDetailTranslationLines("), "« Traduit du … · Voir l'original » ne revient pas : la marque est le verbe du kit")
        XCTAssertFalse(zone.contains("authorReachLine"), "la portée quitte le détail")
    }

    func test_header_mountsTheIdentityBetweenCloseAndMore_andNoRevealedAuthor() throws {
        let header = try source("Meeshy/Features/Main/Views/PostDetailView+Header.swift")
        XCTAssertTrue(header.contains("PostDetailHeaderIdentity("), "l'auteur monte dans l'en-tête")
        XCTAssertFalse(header.contains("centerReveal:"), "plus de pastille révélée au défilement")
        XCTAssertFalse(header.contains("MeeshyAvatar("), "l'en-tête ne porte aucun avatar")
    }

    func test_identity_wiresTheAuthorLineToItsActions_andHasNoLanguageLine() throws {
        let identity = AppSourceGuard.stripComments(try source("Meeshy/Features/Main/Components/PostDetailHeaderIdentity.swift"))
        XCTAssertTrue(identity.contains("onAuthor"), "le nom ouvre le profil")
        XCTAssertTrue(identity.contains("onAge"), "la durée ouvre le profil sur la publication")
        XCTAssertFalse(identity.contains("LanguageFlagChip("), "la marque de traduction est la seule (#26315)")
        XCTAssertFalse(identity.contains("languageLine"), "l'en-tête n'a plus de ligne de langue : la marque est sous le texte (#26425)")
        let header = AppSourceGuard.stripComments(try source("Meeshy/Features/Main/Views/PostDetailView+Header.swift"))
        XCTAssertFalse(header.contains("SocialTranslationMark("), "la marque a quitté l'en-tête pour le pied du texte (#26425)")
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
