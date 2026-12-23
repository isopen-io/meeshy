import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #25978, #25979 — le texte d'un refus de connexion qui aide vient du
/// catalogue, et le verrou dit à partir de quand réessayer dans la langue de
/// l'interface. Les attendus se lisent dans le catalogue de la langue courante
/// (jamais une phrase en dur) ; seule l'heure formatée est épinglée, par sa
/// locale et son fuseau.
@MainActor
final class LoginRefusalTextTests: XCTestCase {

    private let paris = TimeZone(identifier: "Europe/Paris")!
    private let french = Locale(identifier: "fr")
    /// 2026-12-22 10:00 à Paris.
    private let now = Date(timeIntervalSince1970: 1_797_930_000)
    /// 2026-12-22 15:30 à Paris.
    private let laterToday = Date(timeIntervalSince1970: 1_797_949_800)

    private func lockedText(until: Date?) -> String {
        LoginRefusalText.message(for: .locked(until: until), now: now, locale: french, timeZone: paris)
    }

    func test_lockedUntilLaterToday_saysTheTimeInTheInterfaceLanguage() {
        let text = lockedText(until: laterToday)
        XCTAssertTrue(text.contains("15:30"), "l'heure de reprise, au format français : \(text)")
        XCTAssertNotEqual(text, lockedText(until: nil))
    }

    func test_lockedUntilAnotherDay_saysTheDateToo() {
        let tomorrow = laterToday.addingTimeInterval(86_400)
        let sameDay = LoginRefusalText.retryInstant(laterToday, now: now, locale: french, timeZone: paris)
        let nextDay = LoginRefusalText.retryInstant(tomorrow, now: now, locale: french, timeZone: paris)
        XCTAssertEqual(sameDay, "15:30")
        XCTAssertTrue(nextDay.contains("15:30"))
        XCTAssertTrue(nextDay.contains("23"), "le jour de reprise paraît : \(nextDay)")
    }

    func test_lockedWithoutDate_keepsTheHelpText() {
        XCTAssertFalse(lockedText(until: nil).isEmpty)
        XCTAssertFalse(lockedText(until: nil).contains("%@"))
    }

    func test_lockedUntilAlreadyPast_keepsTheHelpText() {
        XCTAssertEqual(lockedText(until: now.addingTimeInterval(-60)), lockedText(until: nil))
    }

    func test_passwordNotSet_hasItsOwnText() {
        let text = LoginRefusalText.message(for: .passwordNotSet, now: now, locale: french, timeZone: paris)
        XCTAssertFalse(text.isEmpty)
        XCTAssertNotEqual(text, lockedText(until: nil))
        XCTAssertFalse(text.contains("lien magique"), "jamais la phrase brute de la passerelle")
    }

    func test_catalog_carriesBothTexts_inTheSevenLanguages() throws {
        let catalog = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings")
        try assertSevenLanguages(catalogURL: catalog)
    }

    private func assertSevenLanguages(catalogURL: URL) throws {
        let json = try JSONSerialization.jsonObject(with: Data(contentsOf: catalogURL)) as? [String: Any]
        let strings = try XCTUnwrap(json?["strings"] as? [String: Any])
        for key in ["auth.login.error.lockedUntil", "auth.login.error.passwordNotSet", "auth.forgotPassword.error.locked"] {
            let entry = try XCTUnwrap(strings[key] as? [String: Any], key)
            let localizations = try XCTUnwrap(entry["localizations"] as? [String: Any], key)
            XCTAssertEqual(Set(localizations.keys), ["fr", "en", "es", "de", "it", "pt-BR", "ar"], key)
        }
    }
}
