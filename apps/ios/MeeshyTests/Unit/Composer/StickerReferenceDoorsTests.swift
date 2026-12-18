import XCTest
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Les portes qui reçoivent un sticker PAR SA RÉFÉRENCE** (#23147, lot I-send) : la conversation (feuille du haut
/// et onglet du tiroir) seulement quand le serveur peut la lire, le commentaire d'un post quand son hôte sait
/// l'envoyer, et le Genmoji séparé de la phrase (#23156) qui part comme un `UserStickerRef` une fois la
/// bibliothèque du serveur l'a rangé — sinon chacun garde le chemin d'hier.
@MainActor
final class StickerReferenceDoorsTests: XCTestCase {

    private func pick() throws -> StickerReferencePick {
        StickerReferencePick(reference: .pack(try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "salut", alt: "👋"))))
    }

    private func userRef() throws -> UserStickerRef {
        try XCTUnwrap(UserStickerRef(id: String(repeating: "c3", count: 16), alt: "Chat qui danse"))
    }

    // MARK: - Conversation

    func test_conversationDrawer_inAPlainConversation_receivesReferences_asAChoice() throws {
        var received: [StickerReferencePick] = []
        let drawer = ConversationStickerDestination.drawer(offersVisualMedia: true, conversationId: "c1", encryptionMode: .some(nil)) { choice in
            if case .reference(let pick) = choice { received.append(pick) }
        }

        let onReference = try XCTUnwrap(drawer?.onReference, "une conversation en clair reçoit la référence")
        onReference(try pick())

        XCTAssertEqual(received, [try pick()], "la porte envoie la référence par `sendStickerChoice`")
    }

    func test_conversationDrawer_inAnEncryptedConversation_keepsYesterdaysSources() {
        let encrypted = ConversationStickerDestination.drawer(offersVisualMedia: true, conversationId: "c1", encryptionMode: .some("e2ee")) { _ in }
        let unknown = ConversationStickerDestination.drawer(offersVisualMedia: true) { _ in }

        XCTAssertNil(encrypted?.onReference, "aucune référence en clair vers une conversation chiffrée")
        XCTAssertNil(unknown?.onReference, "une conversation inconnue n'autorise rien")
    }

    func test_receivesReferences_followsTheServedMode_andTheDeviceMemory() {
        XCTAssertTrue(ConversationStickerDestination.receivesReferences(encryptionMode: .some(nil)))
        XCTAssertTrue(ConversationStickerDestination.receivesReferences(encryptionMode: .some("server")))
        XCTAssertFalse(ConversationStickerDestination.receivesReferences(encryptionMode: .some("e2ee")))
        XCTAssertFalse(ConversationStickerDestination.receivesReferences(encryptionMode: .some(nil), sealed: true),
                       "une conversation que cet appareil a VUE chiffrée reste chiffrée")
    }

    /// Le tiroir et la feuille tranchent par la MÊME loi : une conversation que cet appareil a vue chiffrée
    /// retire la référence au tiroir aussi.
    func test_conversationDrawer_seenEncryptedByThisDevice_refusesReferences() {
        let plain = ConversationStickerDestination.drawer(offersVisualMedia: true, conversationId: "c1", encryptionMode: .some(nil)) { _ in }

        XCTAssertNil(plain?.refusingReferences(sealed: true).onReference)
        XCTAssertNotNil(plain?.refusingReferences(sealed: false).onReference)
    }

    /// Un complément de pack choisi par sa référence se lit par l'identité qu'il porte dans la table d'hier.
    func test_completedTemplateId_ofAPackReference_isItsLegacyIdentity() throws {
        XCTAssertEqual(ConversationStickerCatalogue.completedTemplateId(of: try pick().reference), "pack.mee.salut")
        let user = StickerReference.user(try userRef())
        XCTAssertNil(ConversationStickerCatalogue.completedTemplateId(of: user), "un sticker de bibliothèque ne complète rien")
    }

    func test_conversationSheet_receivesReferencesOnlyWhenAsked() {
        XCTAssertNil(ConversationStickerDestination.make { _ in }.onReference)
        XCTAssertNotNil(ConversationStickerDestination.make(receivesReferences: true) { _ in }.onReference)
    }

    // MARK: - Commentaire

    /// UN chemin sur les trois surfaces (#23744) : une référence se POSE dans la zone, comme tout sticker, et part
    /// avec le texte du commentaire — jamais un envoi immédiat à part.
    func test_commentDestination_posesTheReferenceInTheZone_likeAnyChoice() throws {
        var chosen: [StickerReferencePick] = []
        let destination = CommentStickerDestination.make { choice in
            if case .reference(let pick) = choice { chosen.append(pick) }
        }

        try XCTUnwrap(destination.onReference, "les trois surfaces offrent les packs installés par référence")(try pick())

        XCTAssertEqual(chosen, [try pick()])
    }

    func test_aReferencePosedInTheZone_carriesItsDescriptor_andLeavesAloneWithTheText() throws {
        let reference = try pick().reference
        var staged = ComposerAttachment.image()
        staged.sticker = CommentStickerPiece.descriptor(for: .reference(try pick()))

        let plan = CommentStickerWire.plan(zone: [staged], carriesPlaceOrCitation: false)

        XCTAssertEqual(plan.sticker?.ref, reference)
        XCTAssertTrue(plan.pieces.isEmpty, "une référence voyage seule, sans son image")
    }

    func test_aReferencePosedInTheZone_hasAnImageToShow() async throws {
        let emoji = StickerReference.emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉")))

        let data = await CommentStickerPiece.imageData(for: .reference(StickerReferencePick(reference: emoji)))

        XCTAssertNotNil(data.flatMap(UIImage.init(data:)), "la zone montre la référence posée, jamais une case vide")
    }

    // MARK: - Genmoji séparé de la phrase

    private func libraryItem() -> StoryStickerLibraryItem {
        StoryStickerLibraryItem(id: "src-genmoji", thumbnail: UIImage())
    }

    func test_genmoji_registeredByTheServer_leavesAsAUserReference() async throws {
        var references: [StickerReferencePick] = []
        var choices = 0
        let destination = StickerSheetDestination(diesCut: true) { _ in choices += 1 }
            .receivingReferences { references.append($0) }
        let ref = try userRef()

        await KeyboardStickerDelivery.deliver(libraryItem(), to: destination) { ref }

        XCTAssertEqual(references.map(\.reference), [.user(ref)], "un message à part, de genre `user`")
        XCTAssertEqual(choices, 0, "aucune image ne part à côté")
    }

    func test_genmoji_notRegistered_leavesAsYesterdaysImage_once() async {
        var references = 0
        var libraryChoices = 0
        var registrations = 0
        let destination = StickerSheetDestination(diesCut: true) { choice in
            if case .library = choice { libraryChoices += 1 }
        }.receivingReferences { _ in references += 1 }

        await KeyboardStickerDelivery.deliver(libraryItem(), to: destination) {
            registrations += 1
            return nil
        }

        XCTAssertEqual(references, 0)
        XCTAssertEqual(libraryChoices, 1, "destination qui n'autorise pas le serveur (chiffrée) : le chemin d'hier")
        XCTAssertEqual(registrations, 1, "aucun second essai de rangement")
    }

    func test_genmoji_towardsADestinationWithoutReferences_keepsYesterdaysOrder() async throws {
        var events: [String] = []
        let destination = StickerSheetDestination(diesCut: false) { _ in events.append("image") }
        let ref = try userRef()

        await KeyboardStickerDelivery.deliver(libraryItem(), to: destination) {
            events.append("rangement")
            return ref
        }

        XCTAssertEqual(events, ["image", "rangement"])
    }
}
