import XCTest
import SwiftUI
import MeeshySDK
@testable import Meeshy

/// #7599 — le fil dit chaque état UNE fois, à UN endroit.
///
/// Trois répétitions relevées dans l'inventaire du 2026-09-23 :
/// 1. un envoi ÉCHOUÉ se disait deux fois — coche rouge `!` dans le pied ET
///    bande de renvoi à côté (bulle et rangée plate) ;
/// 2. la traduction se disait deux fois dans le pied d'une bulle : l'icône 🌐
///    ET les drapeaux. Un verbe dit l'une OU l'autre version (#26314) ;
/// 3. un texte à VUE UNIQUE restait lisible en peau bulle (le flou ne lisait
///    que `isBlurred`), et ses drapeaux de langue paraissaient en clair en
///    rangée plate.
@MainActor
final class MessageStateSaidOnceTests: XCTestCase {

    private func makeFooter(
        deliveryStatus: MeeshyMessage.DeliveryStatus = .sent,
        retryBandShown: Bool = false
    ) -> BubbleFooterModel {
        BubbleFooterModel.make(
            timeString: "09:41",
            deliveryStatus: deliveryStatus,
            isMe: true,
            isOnline: true,
            sender: nil,
            retryBandShown: retryBandShown
        )
    }

    // MARK: - Échec d'envoi : la bande le dit, la coche se tait

    func test_failed_withRetryBand_footerDropsItsFailureGlyph() {
        XCTAssertNil(makeFooter(deliveryStatus: .failed, retryBandShown: true).delivery)
    }

    /// Sans bande (émoji, média), la coche reste le seul endroit qui le dit.
    func test_failed_withoutRetryBand_footerKeepsItsFailureGlyph() {
        XCTAssertEqual(makeFooter(deliveryStatus: .failed).delivery, .failed)
    }

    func test_retryBand_neverHidesAnyOtherDeliveryState() {
        for status: MeeshyMessage.DeliveryStatus in [.sending, .sent, .delivered, .read] {
            XCTAssertEqual(makeFooter(deliveryStatus: status, retryBandShown: true).delivery, status)
        }
    }

    func test_glyphStatus_isTheOneRule_sharedByTheFlatRow() {
        XCTAssertNil(BubbleFooterModel.glyphStatus(.failed, retryBandShown: true))
        XCTAssertEqual(BubbleFooterModel.glyphStatus(.failed, retryBandShown: false), .failed)
        XCTAssertEqual(BubbleFooterModel.glyphStatus(.read, retryBandShown: true), .read)
        XCTAssertNil(BubbleFooterModel.glyphStatus(nil, retryBandShown: false))
    }

    // MARK: - Vue unique : voilée en bulle, sans drapeau en rangée plate

    private func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()  // Bubble
            .deletingLastPathComponent()  // Views
            .deletingLastPathComponent()  // Unit
            .deletingLastPathComponent()  // MeeshyTests
            .deletingLastPathComponent()  // ios
            .appendingPathComponent("Meeshy/Features/Main")
        return try AppSourceGuard.text(at: root.appendingPathComponent(relative))
    }

    func test_bubbleBlur_isGatedOnTheVeil_notOnTheBlurFlagAlone() throws {
        let src = try source("Views/Bubble/BubbleStandardLayout.swift")
        XCTAssertTrue(src.contains("BlurRevealModifier(isBlurrable: content.requiresVeil"))
        XCTAssertFalse(src.contains("BlurRevealModifier(isBlurrable: content.isBlurred"))
    }

    func test_flatRowFlags_hideOnEveryVeiledMessage() throws {
        let src = try source("../Focal/Row/FocalRow.swift")
        XCTAssertFalse(src.contains("!content.isBlurred"))
        XCTAssertFalse(src.contains("isBlurred: content.isBlurred,"))
    }

    func test_flatRowMeta_usesTheSharedFailureRule() throws {
        let src = try source("../Focal/Row/FocalRow.swift")
        XCTAssertTrue(src.contains("BubbleFooterModel.glyphStatus(content.meta.deliveryStatus, retryBandShown: isFailedOutgoing)"))
    }

    // MARK: - #7620 — le pied de bulle en Bulles, jusqu'au pixel

    private func footerWidth(
        _ model: BubbleFooterModel,
        actions: BubbleFooterActions,
        style: BubbleFooterStyle = .row
    ) -> CGFloat {
        let footer = BubbleFooter(model: model, actions: actions, style: style, isDark: false)
        let host = UIHostingController(rootView: footer.fixedSize())
        return host.sizeThatFits(in: CGSize(width: 1000, height: 1000)).width
    }

    private func receivedFooter(
        translation: TranslationAction = .none,
        edit: BubbleEditMark? = nil
    ) -> BubbleFooterModel {
        BubbleFooterModel.make(
            timeString: "16:44",
            deliveryStatus: .sent,
            isMe: false,
            isOnline: true,
            sender: nil,
            translation: translation,
            edit: edit
        )
    }

    /// Le modèle porte l'action, la vue la rend : sans action, rien ne paraît.
    func test_rowFooter_translationAction_isRenderedOnlyWhenThereIsOne() {
        let actions = BubbleFooterActions(onToggleTranslation: { _ in })
        let offered = footerWidth(receivedFooter(translation: .translate(language: "fr", state: .ready)), actions: actions)
        let plain = footerWidth(receivedFooter(), actions: actions)
        XCTAssertGreaterThan(offered, plain)
    }

    func test_editMarkResolve_editedAtOrSaving_returnsTheMark() {
        XCTAssertNil(BubbleEditMark.resolve(editedAt: nil, isSaving: false))
        XCTAssertEqual(BubbleEditMark.resolve(editedAt: Date(), isSaving: false), .edited)
        XCTAssertEqual(BubbleEditMark.resolve(editedAt: nil, isSaving: true), .saving)
    }

    /// #11375 — un modérateur de plateforme modifie le message d'un autre à
    /// visage découvert : la marque le dit, et l'enregistrement en cours garde
    /// la priorité (c'est l'éditeur qui regarde sa propre édition partir).
    func test_editMarkResolve_byModerator_returnsTheModeratorMark() {
        XCTAssertEqual(BubbleEditMark.resolve(editedAt: Date(), isSaving: false, byModerator: true), .editedByModerator)
        XCTAssertEqual(BubbleEditMark.resolve(editedAt: Date(), isSaving: true, byModerator: true), .saving)
        XCTAssertNil(BubbleEditMark.resolve(editedAt: nil, isSaving: false, byModerator: true))
    }

    /// Le libellé du modérateur n'est pas celui de l'auteur — à l'œil comme à l'oreille.
    func test_editMarkSpokenLabel_byModerator_differsFromTheAuthorsLabel() {
        let byModerator = BubbleEditMark.spokenLabel(byModerator: true)
        let byAuthor = BubbleEditMark.spokenLabel(byModerator: false)
        XCTAssertFalse(byModerator.isEmpty)
        XCTAssertNotEqual(byModerator, byAuthor)
    }

    /// Le pied d'un message modifié par un modérateur porte les MOTS : plus large que le crayon seul.
    func test_rowFooter_editedByModerator_isWiderThanThePencilAlone() {
        let byModerator = footerWidth(receivedFooter(edit: .editedByModerator), actions: .none)
        let pencil = footerWidth(receivedFooter(edit: .edited), actions: .none)
        XCTAssertGreaterThan(byModerator, pencil)
    }

    /// Le crayon vit DANS le pied : un pied « modifié » est plus large que le
    /// même pied sans l'état, en rangée comme en compact (émoji seul).
    func test_rowFooter_editedMessage_rendersPencilInFooter() {
        let edited = footerWidth(receivedFooter(edit: .edited), actions: .none)
        let plain = footerWidth(receivedFooter(), actions: .none)
        XCTAssertGreaterThan(edited, plain)
    }

    func test_compactFooter_editedMessage_rendersPencilInFooter() {
        let edited = footerWidth(receivedFooter(edit: .edited), actions: .none, style: .compact)
        let plain = footerWidth(receivedFooter(), actions: .none, style: .compact)
        XCTAssertGreaterThan(edited, plain)
    }

    /// Posé en tête de bulle, le crayon tombait dans le coin arrondi que le
    /// `clipShape` rogne. Le pied est son seul site.
    func test_bubbleLayout_editedMark_isNotMountedAboveTheBody() throws {
        let src = try source("Views/Bubble/BubbleStandardLayout.swift")
        XCTAssertFalse(src.contains("editedIndicator"))
        XCTAssertTrue(src.contains("BubbleEditMark.resolve("))
    }

    /// Le bouton de réaction du dernier message reçu se posait sur l'heure :
    /// son disque commence SOUS la ligne de méta (8 pt de marge basse du
    /// pied), et le strip tient dans la réserve basse de la cellule (31 pt).
    func test_reactionStripRestingOffset_lastReceivedBubble_clearsTheFooterMetaLine() {
        let offset = BubbleReactionsOverlay.restingOffset
        XCTAssertGreaterThanOrEqual(
            BubbleReactionsOverlay.chipTop(offset: offset),
            -BubbleReactionsOverlay.footerBottomInset
        )
        XCTAssertLessThanOrEqual(BubbleReactionsOverlay.hitBottom(offset: offset), 31)
    }

    func test_bubbleLayout_reactionStrip_usesTheRestingOffset() throws {
        let src = try source("Views/Bubble/BubbleStandardLayout.swift")
        XCTAssertTrue(src.contains(".offset(y: BubbleReactionsOverlay.restingOffset)"))
    }
}
