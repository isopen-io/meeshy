import XCTest
import SwiftUI
import Contacts
@testable import Meeshy

/// **Les pages en ligne du panneau d'ajout se comparent par ce qu'elles MONTRENT** (#24328).
///
/// Posées dans l'environnement par l'hôte à chaque passe, elles invalidaient la barre
/// entière : leurs fermetures neuves rendaient la valeur toujours « changée ». Deux
/// valeurs de même identité sont égales, et leurs fermetures passent par un relais
/// qui sert toujours le dernier constructeur — une page bâtie plus tôt n'en sert
/// jamais un périmé.
@MainActor
final class ComposerDrawerInlinePagesIdentityTests: XCTestCase {

    func test_place_sameAccent_isEqual() {
        XCTAssertEqual(ComposerDrawerInlinePages.place(accentColor: "#6366F1") { _ in },
                       ComposerDrawerInlinePages.place(accentColor: "#6366F1") { _ in })
    }

    func test_place_otherAccent_isNotEqual() {
        XCTAssertNotEqual(ComposerDrawerInlinePages.place(accentColor: "#6366F1") { _ in },
                          ComposerDrawerInlinePages.place(accentColor: "#F87171") { _ in })
    }

    func test_init_withoutIdentity_equalsOnlyItself() {
        let first = ComposerDrawerInlinePages(page: { _ in nil })
        let second = ComposerDrawerInlinePages(page: { _ in nil })

        XCTAssertEqual(first, first)
        XCTAssertNotEqual(first, second)
    }

    func test_sameIdentity_otherServedTabs_isNotEqual() {
        let identity = ComposerDrawerInlinePages.Identity(parts: ["conversation"])

        XCTAssertNotEqual(ComposerDrawerInlinePages(page: { _ in nil }, served: [.poll], identity: identity),
                          ComposerDrawerInlinePages(page: { _ in nil }, served: [.poll, .location], identity: identity))
    }

    func test_relay_pagesBuiltEarlier_serveTheLatestBuilder() {
        let relay = ComposerDrawerPagesRelay()
        relay.page = { _ in nil }
        let pages = relay.pages(served: [.poll], identity: .init(parts: ["a"]))

        relay.page = { _ in AnyView(EmptyView()) }

        XCTAssertNotNil(pages.page(.poll))
    }

    func test_relay_onContact_reachesTheLatestHandler() {
        let relay = ComposerDrawerPagesRelay()
        var received: [String] = []
        relay.onContact = { _ in received.append("ancien") }
        let pages = relay.pages(served: [.contact], identity: .init(parts: ["a"]))

        relay.onContact = { _ in received.append("dernier") }
        pages.onContact?(CNContact())

        XCTAssertEqual(received, ["dernier"])
    }

    func test_conversationIdentity_sameInputs_isEqual() {
        XCTAssertEqual(conversationIdentity(), conversationIdentity())
    }

    func test_conversationIdentity_changesWithWhatThePagesShow() {
        let base = conversationIdentity()

        XCTAssertNotEqual(base, conversationIdentity(accentColor: "#F87171"))
        XCTAssertNotEqual(base, conversationIdentity(conversationId: "6a7e174f2e7b3ee22ff57000"))
        XCTAssertNotEqual(base, conversationIdentity(spaceActions: [.takePhoto]))
        XCTAssertNotEqual(base, conversationIdentity(offersLinks: false))
        XCTAssertNotEqual(base, conversationIdentity(offersLiveShare: false))
        XCTAssertNotEqual(base, conversationIdentity(pollLanguage: "en"))
        XCTAssertNotEqual(base, conversationIdentity(attachedSourcePieces: ["scene:1"]))
    }

    /// Une tuile jointe porte son NUMÉRO : deux ordres de la zone sont deux pages différentes.
    func test_conversationIdentity_attachedPieceOrder_matters() {
        XCTAssertNotEqual(conversationIdentity(attachedSourcePieces: ["scene:1", "scene:2"]),
                          conversationIdentity(attachedSourcePieces: ["scene:2", "scene:1"]))
    }

    func test_conversationIdentity_spaceActionOrder_doesNotMatter() {
        XCTAssertEqual(conversationIdentity(spaceActions: [.takePhoto, .recordAudio]),
                       conversationIdentity(spaceActions: [.recordAudio, .takePhoto]))
    }

    private func conversationIdentity(
        accentColor: String = "#6366F1",
        conversationId: String = "6a7e174f2e7b3ee22ff5763d",
        spaceActions: Set<MeeshySpaceAction> = [.takePhoto, .recordAudio, .createStory],
        offersLinks: Bool = true,
        offersLiveShare: Bool = true,
        pollLanguage: String = "fr",
        attachedSourcePieces: [String] = []
    ) -> ComposerDrawerInlinePages.Identity {
        .conversation(accentColor: accentColor, conversationId: conversationId, spaceActions: spaceActions,
                      offersLinks: offersLinks, offersLiveShare: offersLiveShare, pollLanguage: pollLanguage,
                      attachedSourcePieces: attachedSourcePieces)
    }
}
