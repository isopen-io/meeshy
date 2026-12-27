import XCTest
@testable import Meeshy

/// #22908 — la rangée des réponses suggérées est MONTÉE au-dessus du composer, et toucher une puce n'envoie
/// rien : elle insère la réponse dans le champ. Une couche déclarée et jamais montée n'a aucun site où rougir,
/// d'où cette garde de source.
final class ConversationSuggestedRepliesMountingSourceGuardTests: XCTestCase {

    private func conversationSource() throws -> String {
        let source = try AppSourceGuard.unit(AppSourceGuard.conversationViewPath)
        XCTAssertFalse(source.isEmpty, "Source de l'écran de conversation introuvable")
        return AppSourceGuard.stripComments(source)
    }

    private func insertion(in source: String) -> String? {
        guard let start = source.range(of: "ConversationSuggestedRepliesLayer("),
              let open = source.range(of: "onInsert: {", range: start.upperBound..<source.endIndex),
              let close = source.range(of: "}", range: open.upperBound..<source.endIndex) else { return nil }
        return String(source[open.upperBound..<close.lowerBound])
    }

    func test_composerZone_mountsTheSuggestedRepliesRightOnTheComposer() throws {
        let source = try conversationSource()

        XCTAssertEqual(AppSourceGuard.occurrences(ofIdentifier: "ConversationSuggestedRepliesLayer", in: source), 1,
                       "La couche se monte une fois, sur la zone du composer.")
        XCTAssertTrue(source.contains("themedComposer.modifier(ConversationSuggestedRepliesLayer("),
                      "La rangée se pose directement au-dessus du composer, sous les autres bandeaux.")
    }

    func test_touchingASuggestion_insertsItAndNeverSends() throws {
        let source = try conversationSource()
        let insertion = try XCTUnwrap(insertion(in: source), "Le geste d'insertion de la couche est introuvable")

        XCTAssertTrue(insertion.contains("composerText.text = $0"), "La réponse touchée va dans le champ.")
        XCTAssertFalse(insertion.lowercased().contains("send"), "Toucher une suggestion n'envoie jamais rien.")
    }

    func test_suggestedReplies_areOffInPreviewAndForGuests() throws {
        let source = try conversationSource()
        let start = try XCTUnwrap(source.range(of: "ConversationSuggestedRepliesLayer("))
        let mount = String(source[start.lowerBound...].prefix(400))

        XCTAssertTrue(mount.contains("isEnabled: !previewMode && anonymousSession == nil"),
                      "Ni l'aperçu d'une conversation ni une session invitée ne rédigent de réponse.")
    }
}
