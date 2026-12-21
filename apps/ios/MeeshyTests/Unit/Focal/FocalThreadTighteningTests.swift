import XCTest
import SwiftUI
import UIKit
@testable import Meeshy
import MeeshyUI

/// #24725 — le fil Focal resserré, l'icône « traduire » au révélé et la baguette
/// en face de l'auteur.
///
/// Les cotes et la loi de la baguette se prouvent par leurs valeurs. Le rendu
/// (révélé, menu système, réclamation de l'appui long) ne s'inspecte pas sans
/// monter la rangée : il se garde par la source, comme `FocalRowSourceGuardTests`.
@MainActor
final class FocalThreadTighteningTests: XCTestCase {

    // MARK: - Point 1 : le fil se resserre sans fondre ses groupes

    func test_groupTopPadding_tightened_staysAboveTheInnerPadding() {
        XCTAssertLessThanOrEqual(FocalMetrics.Row.groupTopPadding, 4)
        XCTAssertGreaterThan(FocalMetrics.Row.groupTopPadding, FocalMetrics.Row.paddingVertical,
                             "un groupe se distingue encore du suivant")
    }

    func test_daySeparatorOuterPadding_tightened_keepsSomeAir() {
        XCTAssertLessThanOrEqual(MessageDaySeparator.outerVerticalPadding, 2)
        XCTAssertGreaterThan(MessageDaySeparator.outerVerticalPadding, 0, "la pastille ne colle pas les messages")
    }

    /// La ligne des drapeaux se pose sur la hauteur de son DESSIN : la cible de
    /// 22 pt déborde dans les marges de la rangée, sans jamais en sortir.
    func test_flagLineTuck_whenApplied_keepsTheHitAreaInsideTheRow() {
        XCTAssertGreaterThan(FocalMetrics.Row.flagLineTuck, 0)
        XCTAssertLessThanOrEqual(FocalMetrics.Row.flagLineTuck, FocalMetrics.Row.paddingVertical)
    }

    // MARK: - Point 2 : l'icône « traduire » suit l'horloge des détails de réception

    func test_flagLine_translationDoor_isWrappedInTheSharedReveal() throws {
        let line = try normalized("Meeshy/Features/Focal/Row/FocalRow+Reactions.swift")
        XCTAssertTrue(line.contains("FocalRevealedDetail { FocalTranslationDoor("),
                      "l'icône paraît et s'efface avec l'heure et les coches — une seule horloge")
        XCTAssertTrue(line.contains("actions.onShowTranslationDetail"), "son toucher ouvre la vue Langue, comme la bande du focus")
        XCTAssertFalse(line.contains("ScrollTimePillLaw"), "aucune seconde horloge dans la rangée")
    }

    func test_translationDoor_sharesTheFocusStripGlyphAndLabel() throws {
        let door = try normalized("Meeshy/Features/Focal/Row/FocalAuthorWand.swift")
        let focus = try normalized("Meeshy/Features/Focal/Row/FocalFocusChrome.swift")
        XCTAssertTrue(door.contains("Image(systemName: Self.symbol)"))
        XCTAssertTrue(focus.contains("Image(systemName: \"\(FocalTranslationDoor.symbol)\")"), "même glyphe que la bande du message magnifié")
        XCTAssertTrue(door.contains("\"focal.focus.translation_detail\""), "même libellé VoiceOver")
    }

    // MARK: - Point 3 : la baguette n'offre que ce que le menu du message offre

    func test_entries_everythingOffered_returnsImagerReplyForwardInOrder() {
        let entries = FocalAuthorWand.entries(from: primaires(imager: true, reply: true, forward: true))
        XCTAssertEqual(entries.map(\.id), ["imagine", "reply", "forward"])
    }

    func test_entries_messageThatDoesNotImage_offersNeitherImagerNorComposer() {
        let entries = FocalAuthorWand.entries(from: primaires(imager: false, reply: true, forward: true))
        XCTAssertEqual(entries.map(\.id), ["reply", "forward"])
    }

    func test_entries_nothingOffered_returnsEmpty() {
        XCTAssertTrue(FocalAuthorWand.entries(from: primaires(imager: false, reply: false, forward: false)).isEmpty,
                      "fonction fermée = absente : sans entrée, pas de baguette")
    }

    func test_entries_perform_callsTheSameCallbackAsTheMessageMenu() {
        var calls: [String] = []
        let actions = MessageEditMenuAction.primaires(
            messageId: "m1", peutEditer: false, editer: nil, selectionner: { _ in },
            composer: nil, imager: { calls.append("imager:\($0)") }, postIt: nil,
            repondre: { calls.append("reply:\($0)") }, transferer: { calls.append("forward:\($0)") }, plus: { _ in }
        )
        FocalAuthorWand.entries(from: actions).forEach { $0.perform() }
        XCTAssertEqual(calls, ["imager:m1", "reply:m1", "forward:m1"])
    }

    /// #24827 : la baguette lance « Picture it » d'un toucher. #24913 : Répondre
    /// et Transférer se posent à sa droite, icône puis légende, séparés d'un point
    /// central ; leur appui long ouvre le menu du BLOC, jamais celui du message.
    func test_wand_eachEntryIsAOneTapGlyph_thatClaimsTheLongPress() throws {
        let wand = try normalized("Meeshy/Features/Focal/Row/FocalAuthorWand.swift")
        XCTAssertFalse(wand.contains("showsMenuAsPrimaryAction"), "plus de menu : la baguette lance Picture it")
        XCTAssertTrue(wand.contains("ForEach(FocalAuthorWand.glyphs(of: actions)) { action in"), "la baguette, glyphe seul")
        XCTAssertTrue(wand.contains("Button(action: action.perform)"), "un toucher, une action")
        XCTAssertTrue(wand.contains("FocalBlockVerbButton(verb: entry.verb, action: entry.action"),
                      "Répondre et Transférer à droite de la baguette, avec leur légende")
        XCTAssertTrue(wand.contains("if index > 0 { separator"), "un point central entre Répondre et Transférer")
        XCTAssertTrue(wand.contains("MessageAvatarPressClaim(hasMenu: true, claimant: .wand)"),
                      "l'appui long sur un glyphe n'ouvre pas le menu du message")
        XCTAssertFalse(wand.contains("HapticFeedback"), "aucune haptique au simple toucher")
    }

    func test_wand_splitsTheWandGlyphFromTheLabelledVerbs() {
        let entries = FocalAuthorWand.entries(from: primaires(imager: true, reply: true, forward: true))
        XCTAssertEqual(FocalAuthorWand.glyphs(of: entries).map(\.id), ["imagine"])
        XCTAssertEqual(FocalAuthorWand.verbs(of: entries).map(\.verb), [.reply, .forward], "Répondre, puis Transférer")
    }

    func test_wand_drawsTheWandForPictureIt_andTheVerbSymbolsForTheOthers() {
        let entries = FocalAuthorWand.entries(from: primaires(imager: true, reply: true, forward: true))
        XCTAssertEqual(entries.map(FocalAuthorWand.symbol(of:)),
                       [ComposerWandMenu.wandSymbol, "arrowshape.turn.up.left", MessageActionVerb.forward.symbol])
    }

    func test_replyIsAnIcon_andOnlyForwardCarriesItsLegend() throws {
        XCTAssertFalse(FocalBlockVerb.reply.showsLegend, "Répondre : icône seule")
        XCTAssertTrue(FocalBlockVerb.forward.showsLegend, "Transférer garde sa légende")
        let button = try normalized("Meeshy/Features/Focal/Row/FocalBlockVerbButton.swift")
        XCTAssertTrue(button.contains("if verb.showsLegend { configuration.attributedTitle"), "la légende se pose selon le verbe")
    }

    func test_wand_sitsAfterTheVerbs_separatedByAMiddleDot() throws {
        let wand = try normalized("Meeshy/Features/Focal/Row/FocalAuthorWand.swift")
        let verbs = try XCTUnwrap(wand.range(of: "FocalBlockVerbButton(verb: entry.verb")).lowerBound
        let glyph = try XCTUnwrap(wand.range(of: "FocalAuthorWandGlyph(action: action")).lowerBound
        XCTAssertLessThan(verbs, glyph, "la baguette est à droite de Transférer")
        XCTAssertTrue(wand.contains("if !FocalAuthorWand.verbs(of: actions).isEmpty { separator }"),
                      "un point central entre la légende de Transférer et la baguette")
    }

    // MARK: - La baguette paraît au défilement

    func test_wand_isWrappedInTheSharedReveal() throws {
        let wand = try normalized("Meeshy/Features/Focal/Row/FocalAuthorWand.swift")
        XCTAssertTrue(wand.contains("FocalRevealedDetail(isHeld: isMenuOpen) {"),
                      "même fenêtre que l'heure, les coches et l'icône traduire ; un menu ouvert la retient")
        XCTAssertFalse(wand.contains("ScrollTimePillLaw"), "aucune seconde horloge")
    }

    func test_isShown_revealedOrHeld_showsTheDetail() {
        XCTAssertTrue(FocalRevealedDetail<EmptyView>.isShown(revealed: true, held: false))
        XCTAssertTrue(FocalRevealedDetail<EmptyView>.isShown(revealed: false, held: true),
                      "la fenêtre se referme, un détail retenu reste sous le doigt")
        XCTAssertFalse(FocalRevealedDetail<EmptyView>.isShown(revealed: false, held: false), "au repos, rien")
    }

    // MARK: - Chaque entrée appelle le MÊME chemin que le menu du message

    func test_entries_fromTheThreadCallbacks_callCreateImagineSwipeReplyAndSwipeForward() {
        var calls: [String] = []
        let callbacks = recordingCallbacks(offer: MessageRowOffer(canReply: true, canForward: true)) { calls.append($0) }
        let message = Message(id: "m1", conversationId: "c", senderId: "u-awa", content: "Bonjour",
                              createdAt: Date(), senderName: "Awa", senderUsername: "awa")
        let entries = FocalAuthorWand.entries(for: message, callbacks: callbacks)
        XCTAssertEqual(entries.map(\.id), ["imagine", "reply", "forward"])
        entries.forEach { $0.perform() }
        XCTAssertEqual(calls, ["create.imagine:m1", "swipeReply:m1", "swipeForward:m1"])
    }

    func test_entries_offerRefusesReplyAndForward_offersNeither() {
        let message = Message(id: "m1", conversationId: "c", senderId: "u-awa", content: "Bonjour",
                              createdAt: Date(), senderName: "Awa", senderUsername: "awa")
        let entries = FocalAuthorWand.entries(for: message, callbacks: recordingCallbacks(offer: .closed) { _ in })
        XCTAssertEqual(entries.map(\.id), ["imagine"], "la loi refuse : l'entrée n'existe pas, jamais un bouton inerte")
    }

    /// Imager du menu de message (`onExportImage(false)`) et Imager de la baguette
    /// (`create(.imagine)`) aboutissent à la MÊME closure `export(message, false)`.
    func test_create_imagine_callsTheSameExportAsTheMessageMenuImager() {
        var exported: [(String, Bool)] = []
        let actions = ConversationMessageActions(
            reply: { _ in }, beginSelection: { _ in }, deleteMedia: { _ in }, requestDelete: { _ in },
            beginEdit: { _ in }, export: { exported.append(($0.id, $1)) }, compose: { _ in }, postIt: { _ in }
        )
        let message = Message(id: "m1", conversationId: "c", senderId: "u-awa", content: "Bonjour",
                              createdAt: Date(), senderName: "Awa", senderUsername: "awa")
        actions.create(.imagine, message)
        XCTAssertEqual(exported.map(\.0), ["m1"])
        XCTAssertEqual(exported.map(\.1), [false], "la carte Imager, pas l'export rapide")
    }

    /// L'hôte du fil branche les trois rappels de la cellule sur les gestes que le
    /// menu du message appelle : `messageActions.reply`, `beginSelection`, `create`.
    func test_conversationHost_routesTheWandCallbacksToTheMessageMenuActions() throws {
        let layer = try normalized("Meeshy/Features/Main/Views/ConversationView+MessageListLayer.swift")
        XCTAssertTrue(layer.contains("onSwipeReply: { swipeReply($0) }"))
        XCTAssertTrue(layer.contains("onSwipeForward: { swipeForward($0) }"))
        XCTAssertTrue(layer.contains("messageActions.reply(viewModel.messages[index])"), "Répondre arme la citation du menu")
        XCTAssertTrue(layer.contains("messageActions.beginSelection(msg.id)"), "Transférer ouvre le même transfert")
        XCTAssertTrue(layer.contains("messageActions.create(creation, msg)"), "Imager suit la création du menu")
        let overlay = try normalized("Meeshy/Features/Main/Views/ConversationView+OverlayMenu.swift")
        XCTAssertTrue(overlay.contains("onReply: { actions.reply(msg) }"), "le menu du message cite par la même closure")
        XCTAssertTrue(overlay.contains("onExportImage: { quick in actions.export(msg, quick) }"))
        let sheets = try normalized("Meeshy/Features/Main/Views/ConversationView+MessageSheets.swift")
        XCTAssertTrue(sheets.contains("onForward: { actions.forward([msg]) }"), "« Envoyer » du menu, même geste : la feuille d'envoi (#25346)")
        XCTAssertTrue(sheets.contains("case .imagine: export(message, false)"))
    }

    func test_pressClaim_wandSilencesTheRowMenu() {
        let claimedAt = Date(timeIntervalSince1970: 5_000)
        MessagePressClaim.claim(.wand, at: claimedAt.addingTimeInterval(MessagePressClaim.pieceMinimumDuration))
        XCTAssertEqual(MessagePressClaim.claimedBy, .wand)
        XCTAssertTrue(MessagePressClaim.isClaimed(at: claimedAt.addingTimeInterval(MessagePressClaim.rowMinimumDuration)))
    }

    func test_header_mountsTheWandOnlyWhenItHasEntries() throws {
        let header = try normalized("Meeshy/Features/Focal/Row/FocalIdentityHeader.swift")
        XCTAssertTrue(header.contains("if !wandActions.isEmpty {"))
        XCTAssertTrue(header.contains("FocalAuthorWandMenu("))
    }

    func test_threadHost_feedsTheWandFromTheMessageMenuResolver() throws {
        let rows = try normalized("Meeshy/Features/Main/Views/MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains(".withWand(of: message, callbacks: callbacks, offered: isFirstInGroup)"),
                      "les actions de la rangée portent la baguette, en tête de groupe, sur les rappels de la cellule")
        let wand = try normalized("Meeshy/Features/Focal/Row/FocalAuthorWand.swift")
        XCTAssertTrue(wand.contains("withWand(offered ? FocalAuthorWand.entries(for: message, callbacks: callbacks) : [])"),
                      "la baguette n'est offerte qu'en tête de groupe")
        XCTAssertTrue(wand.contains("entries(from: MessageEditMenuAction.primaires(of: message, callbacks: callbacks, offer: offer))"),
                      "la baguette lit la loi du menu du message, jamais une règle locale")
    }

    // MARK: - Cartes d'appel : l'heure sur la ligne de détail, le lien collé

    func test_timeLine_withADetailLine_ridesTheDetailLine() {
        XCTAssertEqual(CallNoticeCardLayout.timeLine(hasDetailLine: true), .detail, "« 00:40 · 3 MB  06:26 »")
    }

    func test_timeLine_missedCallWithoutDetail_ridesTheTitle() {
        XCTAssertEqual(CallNoticeCardLayout.timeLine(hasDetailLine: false), .title,
                       "« Appel vidéo manqué  06:26 » : la carte tient sur une ligne")
    }

    func test_callCardSpacing_isTighterThanBefore() {
        XCTAssertLessThan(CallNoticeCardLayout.journalGap, 6)
        XCTAssertLessThan(CallNoticeCardLayout.rowVerticalPadding, 4)
        XCTAssertLessThan(CallNoticeCardLayout.cardVerticalPadding, 8)
        XCTAssertGreaterThan(CallNoticeCardLayout.cardVerticalPadding, 0)
    }

    func test_callCard_noTimeLineOfItsOwn_andKeeps44pt() throws {
        let card = try normalized("Meeshy/Features/Main/Views/Bubble/BubbleCallNoticeView.swift")
        XCTAssertTrue(card.contains("line(carriesTime: timeLine == .title) {"))
        XCTAssertTrue(card.contains("line(carriesTime: true) { metricsRow }"))
        XCTAssertTrue(card.contains("line(carriesTime: true) { liveRow(subtitle: liveSubtitle) }"))
        XCTAssertTrue(card.contains(".frame(minHeight: 44)"), "la carte reste une cible de 44 pt")
    }

    func test_journalToggle_hitAreaOverflows_withoutPushingTheRow() throws {
        let toggle = try normalized("Meeshy/Features/Main/Views/Bubble/BubbleCallJournalUnderCard.swift")
        XCTAssertTrue(toggle.contains(".meeshyTapTarget() .padding(.vertical, -MeeshyTapTarget.inset(forVisualSide: Self.toggleVisualHeight))"),
                      "44 pt de toucher, 16 pt dessinés : le lien se pose contre sa carte")
        XCTAssertEqual(MeeshyTapTarget.inset(forVisualSide: BubbleCallJournalUnderCard.toggleVisualHeight) * 2
                       + BubbleCallJournalUnderCard.toggleVisualHeight, 44)
    }

    // MARK: - Outils

    private func recordingCallbacks(offer: MessageRowOffer, _ record: @escaping (String) -> Void) -> MessageCellCallbacks {
        MessageCellCallbacks(
            storyReply: nil, viewSenderStory: nil,
            swipeReply: { record("swipeReply:\($0)") }, swipeForward: { record("swipeForward:\($0)") },
            toggleReaction: nil, attachmentReaction: nil, toggleSelection: nil,
            edit: { record("edit:\($0)") }, select: { record("select:\($0)") },
            create: { creation, id in record("create.\(creation):\(id)") },
            moreSheet: { record("more:\($0)") }, rowOffer: { _ in offer }, openReactPicker: nil, showInfo: nil,
            showReadStatus: nil, retry: nil, showReactions: nil, showTranslation: nil, tapLocation: nil,
            shareFile: nil, callBack: nil, callDetail: nil, greetArrivals: nil, mediaTap: nil,
            consumeViewOnce: nil, requestTranslation: nil
        )
    }

    private func primaires(imager: Bool, reply: Bool, forward: Bool) -> [MessageEditMenuAction] {
        MessageEditMenuAction.primaires(
            messageId: "m1", peutEditer: true, editer: { _ in }, selectionner: { _ in },
            composer: imager ? { _ in } : nil, imager: imager ? { _ in } : nil, postIt: { _ in },
            repondre: reply ? { _ in } : nil, transferer: forward ? { _ in } : nil, plus: { _ in }
        )
    }

    private func normalized(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativePath)
        let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
        return source.split(whereSeparator: \.isWhitespace).joined(separator: " ")
    }
}
