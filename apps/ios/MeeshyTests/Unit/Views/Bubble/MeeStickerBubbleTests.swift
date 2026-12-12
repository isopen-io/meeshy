import XCTest
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Un sticker Mee ou Meo reçu dans une conversation** (#9053).
///
/// Le message porte `templateId: "mee.<id>"`, son emoji de repli et le PNG que
/// l'expéditeur a joint — le contrat du web. La bulle doit jouer le FILM que
/// ce binaire embarque ; un Mee publié par un web plus récent, que le binaire
/// ne connaît pas, retombe sur le PNG comme tout gabarit inconnu.
///
/// **Un sticker vivant reçu se redessine** (#23432) : la bulle peint l'horloge
/// avec ce que l'auteur a saisi, et l'heure y bat, au lieu du PNG figé de l'expéditeur.
@MainActor
final class MeeStickerBubbleTests: XCTestCase {

    private var known: MeeSticker {
        get throws { try XCTUnwrap(MeeStickerCatalog.all.first) }
    }

    private func makePicture() -> BubbleContent.Sticker.Picture {
        BubbleContent.Sticker.Picture(
            attachmentId: "a1", fileUrl: "https://cdn.example/mee.png",
            thumbnailUrl: nil, thumbHash: nil, thumbnailColor: "4ECDC4"
        )
    }

    private func makeSticker(templateId: String, emoji: String = "👋",
                             slots: [String: String] = [:]) -> BubbleContent.Sticker {
        BubbleContent.Sticker(templateId: templateId, slots: slots, animation: nil,
                              emoji: emoji, picture: makePicture())
    }

    func test_renderSource_knownMee_playsTheFilm() throws {
        let mee = try known
        let source = BubbleSticker.RenderSource.resolve(sticker: makeSticker(templateId: mee.templateId)) { _ in false }
        XCTAssertEqual(source, .mee(id: mee.id))
    }

    /// **Un Instant reçu se rejoue** (#9069) : son film, et le texte saisi
    /// redessiné en natif — jamais le seul PNG de l'expéditeur.
    func test_renderSource_knownInstant_playsTheFilmUnderItsText() {
        let source = BubbleSticker.RenderSource.resolve(sticker: makeSticker(templateId: "mee.instant-plage")) { _ in false }
        XCTAssertEqual(source, .meeInstant(id: "instant-plage"))
    }

    func test_renderSource_meeFromANewerWeb_fallsBackToThePicture() {
        let source = BubbleSticker.RenderSource.resolve(sticker: makeSticker(templateId: "mee.pas-encore-filme")) { _ in false }
        XCTAssertEqual(source, .picture(makePicture()))
    }

    func test_accessibilityLabel_saysTheStickerTitle() throws {
        let mee = try known
        XCTAssertEqual(BubbleSticker.accessibilityLabel(for: makeSticker(templateId: mee.templateId)), mee.title)
    }

    func test_altText_isTheStickerTitle() throws {
        let mee = try known
        XCTAssertEqual(StickerAltText.describe(mee.messageSticker), mee.title)
    }

    /// **Un Mee s'épingle depuis sa bulle** (#9067) : la feuille le relit
    /// désormais depuis ses favoris, donc l'entrée de menu existe — et elle
    /// désigne le MEE, jamais le gabarit `mee.<id>` ni l'emoji de repli.
    func test_favoriteEntry_ofAMee_pinsTheMee() throws {
        let sticker = try known
        XCTAssertEqual(MessageStickerFavorite.entry(for: sticker.messageSticker), .mee(sticker))
    }

    // MARK: Les dessins d'Instants, et le direct (#23432)

    func test_renderSource_knownVivant_redrawsIt() {
        for vivant in StickerVivant.allCases {
            let source = BubbleSticker.RenderSource.resolve(sticker: makeSticker(templateId: vivant.templateId)) { _ in false }
            XCTAssertEqual(source, .vivant(id: vivant.id))
        }
    }

    func test_renderSource_liveClockWithItsTimeZone_stillRedrawsIt() {
        let sticker = makeSticker(templateId: StickerVivant.horloge.templateId,
                                  slots: ["lieu": "Paris", StickerLive.slot: "heure", StickerLive.timeZoneSlot: "Europe/Paris"])
        XCTAssertEqual(BubbleSticker.RenderSource.resolve(sticker: sticker) { _ in true }, .vivant(id: "horloge"))
    }

    func test_renderSource_vivantFromANewerClient_fallsBackToThePicture() {
        let source = BubbleSticker.RenderSource.resolve(sticker: makeSticker(templateId: "vivant.pas-encore-dessine")) { _ in false }
        XCTAssertEqual(source, .picture(makePicture()))
    }

    func test_sentVivant_carriesItsTemplateAndWhatItWrites() throws {
        let slots = StickerVivant.horloge.slots(shown: [.heure: "07:00", .lieu: "Brest", .texte: "Debout"],
                                                live: true, timeZoneID: "Europe/Paris")
        let pending = try XCTUnwrap(ConversationStickerPayload.vivant(.horloge, slots: slots))
        XCTAssertEqual(pending.sticker?.templateId, "vivant.horloge")
        XCTAssertEqual(pending.sticker?.slots, ["heure": "07:00", "lieu": "Brest", "texte": "Debout",
                                                StickerLive.slot: "heure", StickerLive.timeZoneSlot: "Europe/Paris"])
    }

    func test_meeInstantSticker_live_carriesTheMarkerAndTheTypedHour() throws {
        let moment = try XCTUnwrap(MeeInstantCatalog.all.first { $0.slots.contains(.time) })
        let live = StickerLive(datum: .heure, timeZoneID: "Asia/Tokyo")
        let sticker = moment.messageSticker(slots: [.time: "18:42"], live: live)
        XCTAssertEqual(sticker.slots[MeeSlot.time.rawValue], "18:42")
        XCTAssertEqual(sticker.slots[StickerLive.slot], "heure")
        XCTAssertEqual(sticker.slots[StickerLive.timeZoneSlot], "Asia/Tokyo")
        XCTAssertEqual(StickerLive.of(sticker.slots), live)
        XCTAssertEqual(MeeSlot.slots(of: sticker.slots), [.time: "18:42"], "un lecteur qui ne connaît pas le direct garde l'heure saisie")
    }

    func test_meeInstantSticker_still_carriesNoMarker() throws {
        let moment = try XCTUnwrap(MeeInstantCatalog.all.first { $0.slots.contains(.time) })
        XCTAssertNil(moment.messageSticker(slots: [.time: "18:42"]).slots[StickerLive.slot])
        let message = try XCTUnwrap(MeeInstantCatalog.all.first { !$0.slots.contains(.time) })
        XCTAssertNil(message.messageSticker(slots: [:], live: StickerLive(datum: .heure)).slots[StickerLive.slot],
                     "un Instant qui n'écrit pas l'heure ne peut pas partir en direct")
    }
}
