import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// **Les onglets Stickers et Emoji du tiroir du (+)** (#22112, tranche de
/// #21962). On y choisit sans quitter le tiroir ; dans une conversation, le
/// sticker part comme un vrai message-sticker (Mee animé, pack, défi), comme
/// depuis la porte de la barre du haut ; les pages lourdes ne se construisent
/// qu'à leur première visite, pour que le (+) ouvre le tiroir sans gel.
@MainActor
final class ComposerDrawerStickerEmojiPagesTests: XCTestCase {

    // MARK: - Montage paresseux des pages (la loi de K56)

    private func isMounted(_ tab: ComposerDrawerTab, current: ComposerDrawerTab,
                           visited: Set<ComposerDrawerTab> = [], settled: Bool = false) -> Bool {
        MeeshyAddPanelRule.isMounted(tab, current: current, visited: visited, settled: settled,
                                     order: ComposerDrawerTab.allCases, defersMount: tab.panelTab.defersMount)
    }

    func test_isMounted_stickersPage_isNotBuiltWhenTheDrawerOpensOnRecents() {
        XCTAssertFalse(isMounted(.stickers, current: .recents))
    }

    func test_isMounted_emojiPage_isNotBuiltBeforeItsFirstVisit() {
        XCTAssertFalse(isMounted(.emoji, current: .stickers, visited: [.stickers]))
    }

    func test_isMounted_stickersPage_isBuiltOnceItIsTheCurrentTab() {
        XCTAssertTrue(isMounted(.stickers, current: .stickers))
    }

    func test_isMounted_stickersPage_staysBuiltAfterItsFirstVisit() {
        XCTAssertTrue(isMounted(.stickers, current: .kernel, visited: [.stickers]))
    }

    /// Un balayage depuis Récents sautait Stickers et tombait sur Emoji — la
    /// page se construisait PENDANT le défilement, ce qui relançait la
    /// pagination. La voisine se construit dès que le panneau est posé, avant
    /// tout balayage.
    func test_isMounted_theNeighbourPage_isBuiltOnceThePanelHasSettled() {
        XCTAssertFalse(isMounted(.stickers, current: .meeshy, settled: false),
                       "à l'ouverture, la feuille des stickers ne se construit pas")
        XCTAssertFalse(isMounted(.stickers, current: .recents, settled: true), "une page à trois crans attend")
        XCTAssertTrue(isMounted(.stickers, current: .meeshy, settled: true))
        XCTAssertTrue(isMounted(.emoji, current: .contact, settled: true))
    }

    func test_isMounted_lightPages_areAlwaysBuilt_soTheSwipeShowsThem() {
        for tab in [ComposerDrawerTab.recents, .gallery, .meeshy] {
            XCTAssertTrue(isMounted(tab, current: .emoji), "\(tab)")
        }
    }

    /// Le carnet, la carte (et sa demande de position), le coffre Meeshy et le
    /// sondage ne se construisent pas à l'ouverture du (+) (#22694) : à leur
    /// première visite, ou comme voisins d'un panneau posé.
    func test_isMounted_heavyPages_waitForTheirVisit_orToBeTheSettledNeighbour() {
        for tab in [ComposerDrawerTab.poll, .location, .contact, .kernel] {
            XCTAssertFalse(isMounted(tab, current: .recents, settled: true), "\(tab) à l'ouverture")
            XCTAssertTrue(isMounted(tab, current: tab), "\(tab) visité")
        }
    }

    // MARK: - Onglet Stickers : le tiroir reste ouvert, l'hôte reçoit le choix

    func test_stickerPage_choice_reachesTheHost_andNeverClosesTheDrawer() {
        var received: [String] = []
        var picked = 0
        var closed = 0
        let page = ComposerDrawerStickerPage(
            destination: StickerSheetDestination(diesCut: true) { choice in
                if case .emoji(let emoji) = choice { received.append(emoji) }
            },
            accentColor: "#6366F1",
            onPicked: { picked += 1 },
            onClose: { closed += 1 }
        )

        page.servedDestination.onChoice(.emoji("🎉"))

        XCTAssertEqual(received, ["🎉"])
        XCTAssertEqual(picked, 1, "Le choix donne son retour (haptique, interaction).")
        XCTAssertEqual(closed, 0, "Choisir un sticker ne referme pas le tiroir.")
    }

    /// #23147 — la page du tiroir rebâtit la destination : elle garde ce que devient un sticker choisi PAR SA
    /// RÉFÉRENCE, sans quoi la scène ne recevrait jamais les packs installés.
    func test_stickerPage_forwardsTheReferencePick_andGivesItsFeedback() throws {
        var received: [StickerReferencePick] = []
        var picked = 0
        let destination = StickerSheetDestination(diesCut: false) { _ in }.receivingReferences { received.append($0) }
        let page = ComposerDrawerStickerPage(destination: destination, accentColor: "#6366F1",
                                             onPicked: { picked += 1 }, onClose: {})
        let pick = StickerReferencePick(reference: .emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🎉"))))

        page.servedDestination.onReference?(pick)

        XCTAssertEqual(received, [pick])
        XCTAssertEqual(picked, 1)
    }

    func test_sceneWiring_posesByReference_withTheScaleTheSheetRead() throws {
        var received: [StickerReferencePick] = []
        let wiring = ComposerAddPanelWiring.scene(pose: { choice in
            if case .reference(let pick) = choice { received.append(pick) }
        }, open: { _ in })
        let pick = StickerReferencePick(reference: .emoji(try XCTUnwrap(EmojiStickerRef(glyph: "🔥"))),
                                        sceneScale: StorySticker.referenceScale)

        wiring.stickers?.onReference?(pick)

        XCTAssertEqual(received, [pick])
        XCTAssertEqual(wiring.stickers?.diesCut, false)
    }

    func test_stickerPage_withoutReferenceHost_servesNone() {
        let page = ComposerDrawerStickerPage(destination: StickerSheetDestination(diesCut: true) { _ in },
                                             accentColor: "#6366F1", onPicked: {}, onClose: {})
        XCTAssertNil(page.servedDestination.onReference, "une conversation garde l'étagère par référence éteinte")
    }

    func test_stickerPage_keepsTheHostFlags_soTheShopLinkFollowsTheHost() {
        let page = ComposerDrawerStickerPage(
            destination: StickerSheetDestination(diesCut: true, leadsToVitrine: true) { _ in },
            accentColor: "#6366F1", onPicked: {}, onClose: {}
        )
        XCTAssertTrue(page.servedDestination.leadsToVitrine)
        XCTAssertTrue(page.servedDestination.diesCut)
    }

    func test_stickerPage_isEmbedded_soItImposesNoDetentOnTheHostSheet() {
        XCTAssertNil(ComposerDrawerStickerPage.presentation.detents,
                     "Monté dans le tiroir d'une feuille (commentaires), il ne pose pas ses crans.")
        XCTAssertEqual(StickerSheetPresentation.sheet.detents, [.medium, .large])
    }

    // MARK: - Conversation : le sticker du tiroir rejoint la zone (loi 4)

    func test_conversationDrawer_handsTheChoiceToTheHost() {
        var staged: [String] = []
        let drawer = ConversationStickerDestination.drawer(offersVisualMedia: true) { choice in
            if case .emoji(let emoji) = choice { staged.append(emoji) }
        }
        drawer?.onChoice(.emoji("🔥"))
        XCTAssertEqual(staged, ["🔥"])
    }

    /// **Retour porteur 27 (2026-12-08), qui remplace la recette du 2026-12-06** :
    /// toucher un sticker dans l'onglet Stickers l'ENVOIE aussitôt — plus de
    /// sélection puis Envoyer. Même chemin que la porte de la barre du haut.
    func test_theConversationDrawer_sendsTheStickerAtOnce() throws {
        let composer = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appRoot.appendingPathComponent("Features/Main/Views/ConversationView+Composer.swift"), encoding: .utf8))
        XCTAssertTrue(composer.contains("ConversationStickerDestination.drawer(offersVisualMedia: allowance.offersVisualMedia, conversationId: viewModel.conversationId, encryptionMode: liveConversation.map(\\.encryptionMode)) { sendStickerChoice($0) }"),
                      "Le tiroir de la conversation pose encore le sticker dans la zone au lieu de l'envoyer.")
        XCTAssertFalse(composer.contains("stageStickerChoice"))
    }

    /// Retour porteur 27 : choisir une position dans l'onglet Position l'ENVOIE.
    func test_theInlineLocationPage_sendsThePlaceAtOnce() throws {
        let layers = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appRoot.appendingPathComponent("Features/Main/Views/ConversationLayers/ConversationComposerLayers.swift"), encoding: .utf8))
        XCTAssertTrue(layers.contains("LocationPickerView(accentColor: accentColor, inline: true) { onLocationSend($0) }"),
                      "La position choisie en ligne doit partir aussitôt.")
        let composer = AppSourceGuard.stripComments(try String(
            contentsOf: Self.appRoot.appendingPathComponent("Features/Main/Views/ConversationView+Composer.swift"), encoding: .utf8))
        XCTAssertTrue(composer.contains("onLocationSend: { sendLocationNow($0) }"))
    }

    // MARK: - La zone garde les stickers jusqu'à l'envoi

    func test_aStagedSticker_countsOnThePlus() {
        var state = ConversationComposerState()
        state.pendingStickers = [PendingSticker(image: UIImage(), sticker: .emoji("🔥"))]
        XCTAssertEqual(state.zonePieceCount, 1)
    }

    func test_takePendingStickers_handsThemInOrder_andEmptiesTheZone() {
        var state = ConversationComposerState()
        let first = PendingSticker(image: UIImage(), sticker: .emoji("🔥"))
        let second = PendingSticker(image: UIImage(), sticker: .emoji("🎉"))
        state.pendingStickers = [first, second]

        let taken = state.takePendingStickers()

        XCTAssertEqual(taken.map(\.id), [first.id, second.id])
        XCTAssertTrue(state.pendingStickers.isEmpty)
        XCTAssertEqual(state.zonePieceCount, 0)
    }

    func test_conversationDrawer_leadsToTheShop_likeTheConversationSheet() {
        let drawer = ConversationStickerDestination.drawer(offersVisualMedia: true) { _ in }
        let sheet = ConversationStickerDestination.make { _ in }
        XCTAssertEqual(drawer?.leadsToVitrine, true)
        XCTAssertEqual(drawer?.leadsToVitrine, sheet.leadsToVitrine, "Même feature, même lien vers la boutique, quelle que soit la porte.")
        XCTAssertEqual(drawer?.diesCut, sheet.diesCut)
    }

    func test_conversationDrawer_isAbsent_whenVisualMediaIsNotOffered() {
        XCTAssertNil(ConversationStickerDestination.drawer(offersVisualMedia: false) { _ in },
                     "Invité ou conversation qui refuse l'image : pas d'onglet Stickers (loi 8).")
    }

    // MARK: - Commentaires : l'onglet suit la feuille des commentaires

    func test_commentsDrawer_stagesTheChoice_andMatchesTheCommentsSheet() {
        var staged: [String] = []
        let drawer = CommentStickerDestination.make { choice in
            if case .emoji(let emoji) = choice { staged.append(emoji) }
        }
        drawer.onChoice(.emoji("✨"))
        XCTAssertEqual(staged, ["✨"])
        XCTAssertFalse(drawer.leadsToVitrine, "La feuille des commentaires ne mène pas à la vitrine : l'onglet non plus.")
        XCTAssertTrue(drawer.diesCut)
    }

    // MARK: - Onglet Emoji : l'emoji entre dans les récents

    func test_emojiPage_pick_writesTheEmoji_andRecordsItInTheRecents() throws {
        let suite = "ComposerDrawerEmojiPageTests.\(UUID().uuidString)"
        let recents = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { recents.removePersistentDomain(forName: suite) }
        var written: [String] = []
        let page = ComposerDrawerEmojiPage(emojis: ["🙂"], onPick: { written.append($0) }, recents: recents)

        page.pick("🙂")

        XCTAssertEqual(written, ["🙂"])
        XCTAssertEqual(RecentEmojiStore.load(from: recents).first, "🙂",
                       "Comme le sticker-emoji, l'emoji de l'onglet rejoint la rangée rapide.")
    }

    // MARK: - Plus de panneau emoji de l'hôte (#22193)

    private static var appRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
    }

    private func appFiles(containing pattern: String) -> [String] {
        guard let walker = FileManager.default.enumerator(at: Self.appRoot, includingPropertiesForKeys: nil) else { return [] }
        return walker.compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .compactMap { url in
                guard let raw = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                return AppSourceGuard.stripComments(raw).contains(pattern) ? url.lastPathComponent : nil
            }
            .sorted()
    }

    /// L'onglet Emoji du tiroir est la seule grille d'une barre : la
    /// conversation et la story ne gardent ni panneau sous la barre, ni l'état
    /// qui l'ouvrait — il entrait encore dans la mise en page et dans la pause
    /// de la story alors que plus rien ne l'ouvrait.
    func test_hostEmojiPanels_areGone_theDrawerTabIsTheOnlyGrid() {
        XCTAssertEqual(appFiles(containing: "showTextEmojiPicker"), [])
        XCTAssertEqual(appFiles(containing: "closeComposerEmojiPanel"), [])
        XCTAssertEqual(appFiles(containing: "EmojiKeyboardPanel("), [],
                       "la feuille des emojis rapides est partie avec leur rangée (#22692) ; ses catégories sont devenues les puces du panneau (écran P5, #22112)")
        XCTAssertEqual(appFiles(containing: "EmojiGridPage("), ["ComposerDrawerPages.swift"],
                       "une seule grille d'emojis dans l'app : celle de l'onglet Emoji du panneau")
    }
}
