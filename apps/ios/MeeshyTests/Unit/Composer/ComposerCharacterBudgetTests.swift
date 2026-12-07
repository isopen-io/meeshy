import XCTest
@testable import Meeshy

/// **Loi 13 de la barre de saisie** (#22490) : le compteur n'apparaît qu'à 50
/// caractères de la limite et compte ce qui reste ; dépasser la limite ne
/// bloque jamais la frappe, seul l'envoi se désactive.
final class ComposerCharacterBudgetTests: XCTestCase {

    private func text(_ length: Int) -> String { String(repeating: "a", count: length) }

    func test_resolve_plusDe50Restants_compteurCache() {
        XCTAssertEqual(ComposerCharacterBudget.resolve(text: text(1949), limit: 2000), .hidden)
        XCTAssertFalse(ComposerCharacterBudget.resolve(text: text(1949), limit: 2000).isVisible)
    }

    func test_resolve_exactement50Restants_compteurVisible() {
        XCTAssertEqual(ComposerCharacterBudget.resolve(text: text(1950), limit: 2000), .remaining(50))
    }

    func test_resolve_47Restants_afficheCeQuiReste() {
        let budget = ComposerCharacterBudget.resolve(text: text(1953), limit: 2000)
        XCTAssertEqual(budget.label, "47")
        XCTAssertFalse(budget.blocksSend)
    }

    func test_resolve_aLaLimite_zeroRestant_envoiPermis() {
        let budget = ComposerCharacterBudget.resolve(text: text(2000), limit: 2000)
        XCTAssertEqual(budget, .remaining(0))
        XCTAssertFalse(budget.blocksSend)
    }

    func test_resolve_auDelaDeLaLimite_negatifEtEnvoiDesactive() {
        let budget = ComposerCharacterBudget.resolve(text: text(2012), limit: 2000)
        XCTAssertEqual(budget, .exceeded(by: 12))
        XCTAssertEqual(budget.label, "\u{2212}12", "Le signe moins typographique, jamais le trait d'union.")
        XCTAssertTrue(budget.blocksSend)
    }

    /// Le serveur mesure `content.length` en JavaScript : un emoji y vaut 2.
    func test_resolve_mesureEnUnitesUTF16CommeLeServeur() {
        let emojis = String(repeating: "😀", count: 1001)
        XCTAssertEqual(ComposerCharacterBudget.resolve(text: emojis, limit: 2000), .exceeded(by: 2))
    }

    func test_spoken_porteLeNombre_etRienQuandCache() {
        let locale = Locale(identifier: "fr")
        XCTAssertNil(ComposerCharacterBudget.hidden.spoken(locale: locale))
        XCTAssertTrue(ComposerCharacterBudget.remaining(47).spoken(locale: locale)?.contains("47") == true)
        XCTAssertTrue(ComposerCharacterBudget.exceeded(by: 12).spoken(locale: locale)?.contains("12") == true)
    }

    /// La frappe n'est plus tronquée : aucun `prefix(maxLen)` ne doit revenir
    /// dans le champ de la barre.
    func test_laBarreNeTronquePlusLaFrappe() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Recording.swift")
        XCTAssertFalse(source.contains("prefix(maxLen)"),
                       "Dépasser la limite ne bloque jamais la frappe (loi 13) : rien n'est tronqué.")
    }

    func test_handleSend_refuseUnTexteQuiDepasse() throws {
        let source = try Self.source("Meeshy/Features/Main/Components/UniversalComposerBar+Send.swift")
        XCTAssertTrue(source.contains("guard !characterBudget.blocksSend else"),
                      "Le retour clavier, l'emoji et le bouton passent tous par handleSend : c'est là que l'envoi se refuse.")
    }

    private static func source(_ relative: String) throws -> String {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: iosRoot.appendingPathComponent(relative), encoding: .utf8)
    }
}
