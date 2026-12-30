import XCTest
import SwiftUI
import GRDB
import MeeshyUI
import MeeshySDK
@testable import Meeshy

/// Les suites de l'audit des appuis longs (2026-10-20) côté iOS :
/// « Copier » copie le texte AFFICHÉ (#11233), une action se nomme d'UNE table
/// (#11234), et la Rivière ouvre le menu unifié (#11224). « Supprimer pour
/// moi » partout (#11221) : l'ordre réseau ⇄ base est tenu par
/// `ConversationCommandHandlerTests`, la projection du fil et la sélection ici.
@MainActor
final class MessageMenuFollowupsTests: XCTestCase {

    // MARK: - Fabriques

    private func message(_ content: String = "Bonjour", originalLanguage: String = "fr") -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "u2", content: content, originalLanguage: originalLanguage)
    }

    private func translation(_ language: String, _ text: String) -> MessageTranslation {
        MessageTranslation(
            id: "t-\(language)", messageId: "m1", sourceLanguage: "fr", targetLanguage: language,
            translatedContent: text, translationModel: "nllb", confidenceScore: nil
        )
    }

    private var translations: [MessageTranslation] {
        [translation("en", "Hello"), translation("es", "Hola")]
    }

    private func source(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/\(path)")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    // MARK: - #11233 — « Copier » copie ce que la bulle AFFICHE

    func test_displayedText_withoutFlag_isThePreferredTranslation() {
        let text = BubbleContent.displayedText(
            of: message(), translations: translations,
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: nil
        )
        XCTAssertEqual(text, "Hello")
    }

    func test_displayedText_flagSwitchedToAnotherLanguage_isThatTranslation() {
        let text = BubbleContent.displayedText(
            of: message(), translations: translations,
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: "es"
        )
        XCTAssertEqual(text, "Hola", "le drapeau a basculé en espagnol : la bulle lit « Hola », Copier aussi")
    }

    func test_displayedText_flagSwitchedBackToTheOriginal_isTheOriginal() {
        let text = BubbleContent.displayedText(
            of: message(), translations: translations,
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: "fr"
        )
        XCTAssertEqual(text, "Bonjour", "la bulle montre l'original : jamais la traduction préférée")
    }

    func test_displayedText_withoutAnyTranslation_isTheOriginal() {
        let text = BubbleContent.displayedText(
            of: message(), translations: [], preferredTranslation: nil, activeDisplayLangCode: nil
        )
        XCTAssertEqual(text, "Bonjour")
    }

    // MARK: - #22908 — le texte affiché dit sa langue, d'une seule descente

    func test_displayedVersion_flagSwitchedToAnotherLanguage_isThatTranslationInThatLanguage() {
        let version = BubbleContent.displayedVersion(
            of: message(), translations: translations,
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: "es"
        )
        XCTAssertEqual(version.text, "Hola")
        XCTAssertEqual(version.language, "es")
    }

    func test_displayedVersion_flagSwitchedBackToTheOriginal_isTheOriginalInItsLanguage() {
        let version = BubbleContent.displayedVersion(
            of: message(), translations: translations,
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: "fr"
        )
        XCTAssertEqual(version.text, "Bonjour")
        XCTAssertEqual(version.language, "fr")
    }

    func test_displayedVersion_activeLanguageWithoutTranslation_isTheOriginalInItsLanguage() {
        let version = BubbleContent.displayedVersion(
            of: message(), translations: [],
            preferredTranslation: translation("en", "Hello"), activeDisplayLangCode: "de"
        )
        XCTAssertEqual(version.text, "Hello", "la traduction préférée reste ce que la bulle lit quand le drapeau vise une langue non servie")
        XCTAssertEqual(version.language, "en")
    }

    func test_displayedText_isTheTextOfTheDisplayedVersion() {
        let arguments = (translations, translation("en", "Hello"))
        for flag in [nil, "fr", "en", "es", "de"] {
            XCTAssertEqual(
                BubbleContent.displayedText(of: message(), translations: arguments.0,
                                            preferredTranslation: arguments.1, activeDisplayLangCode: flag),
                BubbleContent.displayedVersion(of: message(), translations: arguments.0,
                                               preferredTranslation: arguments.1, activeDisplayLangCode: flag).text,
                "drapeau \(flag ?? "aucun")"
            )
        }
    }

    func test_copySites_readTheDisplayedText_neverThePreferredTranslationAlone() throws {
        let sites = [
            "Features/Main/Views/ConversationView+OverlayMenu.swift",
            "Features/Main/Views/ConversationView+MessageSheets.swift",
        ]
        // #21691 — la rangée d'actions de la barre de réaction rapide, jamais
        // rendue, a quitté `ConversationView+MessageRow.swift` : la barre ne
        // copie plus rien, elle ne garde que ses emojis.
        let row = try source("Features/Main/Views/ConversationView+MessageRow.swift")
        XCTAssertFalse(row.contains("?.translatedContent ?? msg.content, of: msg"))
        XCTAssertFalse(row.contains("QuickReactionActionsRow"))
        for path in sites {
            let code = try source(path)
            XCTAssertFalse(
                code.contains("?.translatedContent ?? msg.content, of: msg"),
                "`\(path)` copie la traduction préférée, pas le texte affiché (#11233)"
            )
            XCTAssertTrue(code.contains("MessageExitTransport.copyFromMenu("), "`\(path)` doit copier par le site unique")
        }
        // #23150 — le site unique du menu copie un sticker en image, et le texte AFFICHÉ sinon.
        let transport = try source("Features/Main/Services/MessageExitTransport.swift")
        XCTAssertTrue(transport.contains("if copyDisplayed(message, in: viewModel) { done() }"),
                      "« Copier » du menu doit copier le texte affiché quand le message n'est pas un sticker")
    }

    // MARK: - #11234 — une action, UN libellé, UN symbole

    private func doubleTap(peutEditer: Bool = true) -> [MessageEditMenuAction] {
        MessageEditMenuAction.primaires(
            messageId: "m1", peutEditer: peutEditer, editer: { _ in }, selectionner: { _ in },
            composer: { _ in }, imager: nil, repondre: { _ in }, transferer: { _ in }, plus: { _ in }
        )
    }

    func test_edit_isNamedAlikeInTheThreeMenus() {
        let edit = doubleTap().first { $0.id == "edit" }
        XCTAssertEqual(PrimaryAction.edit.verb, .edit)
        XCTAssertEqual(MoreItem.edit.verb, .edit)
        XCTAssertEqual(edit?.title, MessageActionVerb.edit.label, "« Éditer » au double toucher, « Modifier » ailleurs : un acte, un mot")
        XCTAssertEqual(edit?.systemImage, MessageActionVerb.edit.symbol)
    }

    func test_doubleTap_everyEntryReadsTheTable() {
        let expected: [String: MessageActionVerb] = [
            "edit": .edit, "select": .select, "compose": .compose,
            "reply": .reply, "forward": .forward, "more": .more,
        ]
        for action in doubleTap() {
            guard let verb = expected[action.id] else { continue }
            XCTAssertEqual(action.title, verb.label, "« \(action.id) » ne lit pas la table")
            XCTAssertEqual(action.systemImage, verb.symbol, "« \(action.id) » ne lit pas la table")
        }
    }

    func test_theSameActOnTwoTargets_isOneVerb() {
        XCTAssertEqual(PrimaryAction.replyToPiece.verb, PrimaryAction.reply.verb)
        XCTAssertEqual(MoreItem.reply.verb, PrimaryAction.reply.verb)
        XCTAssertEqual(PrimaryAction.forwardPiece.verb, MoreItem.forward.verb)
        XCTAssertEqual(MoreItem.language.verb, PrimaryAction.translate.verb)
        XCTAssertEqual(MoreItem.imager.verb, PrimaryAction.exportImage.verb)
        XCTAssertEqual(MoreItem.copy.verb, PrimaryAction.copy.verb)
    }

    func test_everyVerb_hasALabelAndASymbol() {
        for verb in MessageActionVerb.allCases {
            XCTAssertFalse(verb.label.isEmpty, "\(verb) sans libellé")
            XCTAssertFalse(verb.symbol.isEmpty, "\(verb) sans symbole")
        }
    }

    func test_menus_neverSpellAnActionThemselves() throws {
        let menus = [
            "Features/Main/Components/MessageActionsMenu.swift",
            "Features/Main/Views/NativeMessageEditMenu.swift",
        ]
        for path in menus {
            XCTAssertFalse(try source(path).contains("String(localized:"), "`\(path)` nomme une action hors de la table (#11234)")
        }
        let sheet = try source("Features/Main/Components/MessageMoreSheet.swift")
        XCTAssertFalse(sheet.contains("func labelText(_ item: MoreItem)"), "« Plus… » garde sa propre table de libellés")
        XCTAssertFalse(sheet.contains("func symbol(_ item: MoreItem)"), "« Plus… » garde sa propre table de symboles")
        for key in ["\"media.save.title\"", "\"message-detail.tab.forward\"", "\"action.delete_media\""] {
            XCTAssertFalse(sheet.contains(key), "la boîte « Ce média » de « Plus… » nomme \(key) hors de la table")
        }
    }

    /// #21691 — la rangée d'actions de la barre rapide, jamais rendue, a
    /// quitté le fil : la barre ne garde que ses emojis, et ne nomme donc
    /// aucune action, ni hors de la table (#11234) ni depuis elle. Les quatre
    /// actions restent au menu d'appui long, au glissé et à VoiceOver.
    func test_quickBar_namesNoActionOfItsOwn() throws {
        let row = try source("Features/Main/Views/ConversationView+MessageRow.swift")
        for key in ["\"action.reply\"", "\"action.copy\"", "\"action.forward\"", "\"action.delete\""] {
            XCTAssertFalse(row.contains(key), "la barre rapide nomme \(key) hors de la table (#11234)")
        }
        for verb in ["reply", "copy", "forward", "delete"] {
            XCTAssertFalse(row.contains("MessageActionVerb.\(verb).filledSymbol"), "la barre rapide ne redouble pas « \(verb) »")
        }
        XCTAssertEqual(MessageActionVerb.forward.filledSymbol, "\(MessageActionVerb.forward.symbol).fill")
    }

    // MARK: - #11224 — la Rivière ouvre le menu unifié

    func test_river_hasNoMenuOfItsOwn() throws {
        let bubble = try source("Features/River/View/RiverBubbleView.swift")
        XCTAssertFalse(bubble.contains(".contextMenu"), "la Rivière ne compose plus son propre menu à trois actions")
        XCTAssertTrue(bubble.contains("MessagePressClaim.rowMinimumDuration"), "l'appui long d'une bulle dure ce que dure celui d'une rangée")
        XCTAssertTrue(bubble.contains("onLongPress(content.bubble.messageId)"), "l'appui long rend la main à l'hôte")
    }

    func test_river_longPressReachesTheSinglePresentation() throws {
        let layer = try source("Features/Main/Views/ConversationView+ReaderLayers.swift")
        XCTAssertTrue(layer.contains("onLongPress:"), "la couche Rivière branche l'appui long")
        XCTAssertTrue(layer.contains("presentMenu(msg, pressed)"), "la couche Rivière présente le menu par l'hôte, avec la bulle pressée")
        XCTAssertTrue(layer.contains("overlayState.longPressEnabled"), "mêmes gardes que la liste")
        let host = try source("Features/Main/Views/ConversationView.swift")
        let gestures = try source("Features/Main/Views/ConversationView+MessageGestures.swift")
        XCTAssertTrue(host.contains("presentMenu: { longPressDispatcher.handle($0, cellFrame: $1.windowFrame, pieceId: nil, riverFace: $1.face) }")
                        && gestures.contains("presentMenu: { presentLongPressMenu(for: $0, cellFrame: $1, pieceId: $2, riverFace: $3) }"),
                      "la Rivière ouvre le menu par `presentLongPressMenu`, le point d'entrée unique, à la place de la bulle (#12630), via l'aiguillage de l'appui long (#25117)")
    }

    func test_river_isReadableWithoutTheLongPress_byVoiceOver() throws {
        let bubble = try source("Features/River/View/RiverBubbleView.swift")
        XCTAssertTrue(bubble.contains("\"a11y.message.actions.long_press\""),
                      "VoiceOver ouvre le menu de la bulle par une action nommée, comme la rangée du Fil")
    }

    /// #11233 dans la Rivière : elle affiche ce que « Copier » copie — le
    /// drapeau basculé compris —, jamais la seule traduction préférée.
    func test_river_showsWhatCopyCopies() throws {
        let layer = try source("Features/Main/Views/ConversationView+ReaderLayers.swift")
        XCTAssertFalse(layer.contains("preferredTranslation(for: message.id)?.translatedContent ?? message.content"),
                       "la Rivière lit la seule traduction préférée : Copier copierait autre chose")
        XCTAssertTrue(layer.contains("MessageExitTransport.displayedText(message, in: viewModel)"))
        let transport = try source("Features/Main/Services/MessageExitTransport.swift")
        XCTAssertTrue(transport.contains("copy(displayedText(message, in: viewModel), of: message)"),
                      "Copier et la Rivière lisent le même site")
    }

    // MARK: - #11224 — « Sélectionner » ne s'ouvre jamais derrière la Rivière

    func test_selection_landsInTheScript_fromAReaderWithoutSelection() {
        XCTAssertEqual(ConversationSelectionHost.landing(from: .river), .script, "la Rivière n'a ni coche ni toucher de sélection")
        XCTAssertEqual(ConversationSelectionHost.landing(from: .summary), .script)
        XCTAssertNil(ConversationSelectionHost.landing(from: .script))
        XCTAssertNil(ConversationSelectionHost.landing(from: .focal))
        XCTAssertNil(ConversationSelectionHost.landing(from: .bubbles))
    }

    func test_beginSelection_switchesToTheScript_andLandsOnTheMessage() throws {
        let selection = try source("Features/Main/Views/ConversationView+Selection.swift")
        XCTAssertTrue(selection.contains("ConversationSelectionHost.landing(from: readingModeController.mode)"))
        XCTAssertTrue(selection.contains("readingModeController.select(landing)"))
        XCTAssertTrue(selection.contains("scrollState.scrollToMessageId = messageId"))
    }

    // MARK: - #11221 — le retrait « pour moi » se fait dans la PROJECTION, jamais en base

    private func dated(_ id: String, _ seconds: TimeInterval) -> Message {
        Message(id: id, conversationId: "c1", content: id, createdAt: Date(timeIntervalSince1970: seconds))
    }

    private func record(_ localId: String, serverId: String? = nil, at seconds: TimeInterval = 0) -> MessageRecord {
        var row = MessageStoreObservationHelper.makeRecord(
            localId: localId, conversationId: "conv-for-me", createdAt: Date(timeIntervalSince1970: 1_700_000_000 + seconds)
        )
        row.serverId = serverId
        return row
    }

    func test_concealment_filtersARow_byItsLocalOrItsServerId() {
        var concealment = PersonalConcealment()
        concealment.conceal(["srv-b", "c"])
        let kept = [record("a"), record("cid-b", serverId: "srv-b"), record("c")].filter { !concealment.conceals($0) }
        XCTAssertEqual(kept.map(\.localId), ["a"], "un message envoyé par soi garde son id optimiste : l'id serveur le désigne aussi")
        concealment.reveal(["srv-b"])
        XCTAssertFalse(concealment.conceals(record("cid-b", serverId: "srv-b")))
    }

    private func seededStore(_ ids: [String]) async throws -> (store: MessageStore, db: DatabaseQueue) {
        let db = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: db)
        let persistence = MessagePersistenceActor(dbWriter: db)
        for (index, id) in ids.enumerated() {
            try await MessageStoreObservationHelper.insertRecord(record(id, at: TimeInterval(index)), into: persistence)
        }
        let store = MessageStore(conversationId: "conv-for-me", persistence: persistence)
        await store.refreshFromDB()
        return (store, db)
    }

    /// Le constat de la revue : purger AVANT la réponse rendait un refus
    /// irréparable dès que la relecture réseau échouait aussi. Le fil perd le
    /// message tout de suite ; la base le garde.
    func test_store_concealed_leavesTheThread_andARereadCannotBringItBack_whileTheRowStays() async throws {
        let (store, db) = try await seededStore(["a", "b", "c"])

        store.conceal(["b"])
        XCTAssertEqual(store.messages.map(\.localId), ["a", "c"], "optimiste : la bulle part avant la réponse du serveur")

        await store.refreshFromDB(mergeInMemory: true)
        XCTAssertEqual(store.messages.map(\.localId), ["a", "c"], "une relecture de la base ne ramène pas un message caché")
        let row = try await db.read { try MessageRecord.fetchOne($0, key: "b") }
        XCTAssertNotNil(row, "la ligne n'est jamais purgée avant l'accord du serveur")
    }

    func test_store_revealed_bringsTheMessageBackFromTheBase_withoutAnyNetwork() async throws {
        let (store, _) = try await seededStore(["a", "b", "c"])
        store.conceal(["b"])

        await store.reveal(["b"])

        XCTAssertEqual(store.messages.map(\.localId), ["a", "b", "c"], "refus du serveur : le message revient à sa place")
    }

    func test_restoredFromAnotherDevice_liftsTheConcealment() throws {
        let load = try source("Features/Main/ViewModels/ConversationViewModel+InitialLoad.swift")
        XCTAssertTrue(load.contains("await messageStore.reveal(ids)"), "un retour en vue venu du web n'est plus filtré")
        let removal = try source("Features/Main/ViewModels/Conversation/ConversationForMeRemoval.swift")
        XCTAssertTrue(removal.contains("viewModel.messageStore.conceal(ids)"), "le fil (le store) perd le message, pas seulement la Rivière")
    }

    func test_selectionForMe_unsentLeaveLocally_refusedStay_admittedLeaveTogether() {
        let plan = ForMeSelectionPlan.make(
            selected: [dated("a", 1), dated("draft", 2), dated("sending", 3), dated("b", 4)],
            isUnsent: { $0 == "draft" },
            admits: { !["draft", "sending"].contains($0.id) },
            serverId: { "srv-\($0)" }
        )
        XCTAssertEqual(plan.unsent, ["draft"], "un envoi raté n'a pas d'id serveur : il se retire localement")
        XCTAssertEqual(plan.targets, [ForMeTarget(messageId: "a", serverId: "srv-a"), ForMeTarget(messageId: "b", serverId: "srv-b")],
                       "un envoi en cours n'est pas admis par la loi : il reste")
        XCTAssertFalse(plan.isEmpty)
    }

    func test_selectionForMe_guestSelection_offersNothing() {
        let plan = ForMeSelectionPlan.make(
            selected: [dated("a", 1)], isUnsent: { _ in false }, admits: { _ in false }, serverId: { $0 }
        )
        XCTAssertTrue(plan.isEmpty, "rien n'est admis (invité, ancien membre) : « pour moi » n'est pas proposé")
    }

    func test_selectionForMe_goesThroughTheLaw_inOneGesture() throws {
        let selection = try source("Features/Main/Views/ConversationView+Selection.swift")
        XCTAssertTrue(selection.contains("removal.runSelection(ids, authority: authority)"),
                      "la sélection part en un geste, jamais message par message")
        let removal = try source("Features/Main/ViewModels/Conversation/ConversationForMeRemoval.swift")
        XCTAssertTrue(removal.contains("authority: authority).canDeleteForMe"), "chaque message passe par le verdict de la loi")
        let dialog = try source("Features/Main/Views/ConversationView+LongPressMenu.swift")
        XCTAssertTrue(dialog.contains("if selectionAllowsDeleteForMe"), "« pour moi » n'est offert que si un message au moins est admis")
    }
}

/// La recette au simulateur du menu d'un message (#25177) : la barre de
/// réactions sous la barre d'état (#25187), la feuille « Plus… » sous un voile
/// gris (#25193), l'encre des actions et les libellés VoiceOver des médias (#25195).
@MainActor
final class MessageMenuRecetteTests: XCTestCase {

    private func source(_ path: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/\(path)")
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    private func window(top: CGFloat, bottom: CGFloat) -> WindowInsets {
        WindowInsets(published: EdgeInsets(top: top, leading: 0, bottom: bottom, trailing: 0), remembered: nil)
    }

    private func contrast(_ ink: String, isDark: Bool) -> Double {
        let backdrop = ConversationMenuInk.glassBackdropHex(isDark: isDark)
        guard let a = CanvasChromeScheme.relativeLuminance(hex: ink),
              let b = CanvasChromeScheme.relativeLuminance(hex: backdrop) else { return 0 }
        return CanvasChromeScheme.contrastRatio(a, b)
    }

    // MARK: - #25187 — la barre de réactions sous la zone sûre

    func test_safeInsets_readerFlattenedByIgnoresSafeArea_takesTheWindowInsets() {
        let insets = MessageOverlayMenu.safeInsets(reader: EdgeInsets(), window: window(top: 62, bottom: 34))
        XCTAssertEqual(insets.top, 62, "sous .ignoresSafeArea() le lecteur rend 0 : la barre montait sous l'îlot")
        XCTAssertEqual(insets.bottom, 34)
    }

    func test_safeInsets_readerKnowsMore_keepsTheLargerInset() {
        let reader = EdgeInsets(top: 47, leading: 0, bottom: 20, trailing: 0)
        let insets = MessageOverlayMenu.safeInsets(reader: reader, window: window(top: 0, bottom: 0))
        XCTAssertEqual(insets.top, 47)
        XCTAssertEqual(insets.bottom, 20)
    }

    func test_overlayBody_readsTheWindowInsets() throws {
        let menu = try source("Features/Main/Components/MessageOverlayMenu.swift")
        XCTAssertTrue(menu.contains("Self.safeInsets(reader: geometry.safeAreaInsets"),
                      "le placement lit les marges de la fenêtre, pas seulement le lecteur aplati")
        XCTAssertFalse(menu.contains("let safeTop = geometry.safeAreaInsets.top"))
    }

    // MARK: - #25193 — « Plus… » sans voile gris

    func test_moreSheet_glassFollowsTheTheme_neverTheDeepTone() throws {
        let sheet = try source("Features/Main/Components/MessageMoreSheet.swift")
        XCTAssertTrue(sheet.contains(".meeshyGlassTone(.theme)"),
                      "le ton par défaut (deep) force le verre en sombre : un voile gris sur une feuille claire")
    }

    // MARK: - #25195 — l'encre des actions au contraste AA

    func test_actionInk_reachesAA_onTheGlass_forPaleAccentsAndDestructive() {
        for isDark in [false, true] {
            for accent in ["7A9AB0", "A5B4FC", "FBBF24", "E5E7EB", MeeshyColors.brandPrimaryHex] {
                for destructive in [false, true] {
                    let ink = MessageActionsMenu.inkHex(accentHex: accent, isDestructive: destructive, isDark: isDark)
                    XCTAssertGreaterThanOrEqual(contrast(ink, isDark: isDark), 4.5,
                                                "\(accent) destructif=\(destructive) sombre=\(isDark) → \(ink)")
                }
            }
        }
    }

    func test_actionRows_paintTheInkOfTheLaw_neverTheRawAccent() throws {
        let menu = try source("Features/Main/Components/MessageActionsMenu.swift")
        XCTAssertTrue(menu.contains(".modifier(ConversationMenuInkModifier(baseHex: Self.inkBaseHex("),
                      "chaque rangée reçoit l'encre AA de la loi, le destructif compris")
        XCTAssertFalse(menu.contains(".foregroundStyle(tint)"), "l'accent brut tombait à 2:1 sur le verre clair")
    }

    func test_actionInk_destructiveStaysRed() {
        let ink = MessageActionsMenu.inkHex(accentHex: "7A9AB0", isDestructive: true, isDark: false)
        let rgb = stride(from: 0, to: 6, by: 2).compactMap { i -> Int? in
            let start = ink.index(ink.startIndex, offsetBy: i)
            return Int(ink[start..<ink.index(start, offsetBy: 2)], radix: 16)
        }
        XCTAssertEqual(rgb.count, 3)
        XCTAssertGreaterThan(rgb[0], rgb[1] + 40, "le destructif reste rouge : \(ink)")
    }

    // MARK: - #25195 — la galerie et la grille se disent à VoiceOver

    func test_galleryVideoSpeech_withoutCaption_saysVideoAndDuration() {
        let label = MediaPieceSpeech.galleryVideo(caption: nil, durationMs: 12_000)
        XCTAssertTrue(label.hasPrefix(MediaKindLabel.name(.video)), label)
        XCTAssertTrue(label.contains("0:12"), label)
    }

    func test_galleryVideoSpeech_withCaption_saysTheCaption() {
        XCTAssertEqual(MediaPieceSpeech.galleryVideo(caption: "Le chat", durationMs: 12_000), "Le chat")
    }

    func test_galleryVideoSpeech_unknownDuration_saysVideoAlone() {
        XCTAssertEqual(MediaPieceSpeech.galleryVideo(caption: "", durationMs: nil), MediaKindLabel.name(.video))
    }

    func test_gridTileSpeech_inALot_saysItsRank() {
        let label = MediaPieceSpeech.gridTile(isVideo: false, position: 1, count: 4, description: nil)
        XCTAssertTrue(label.contains("2") && label.contains("4"), label)
        XCTAssertEqual(label, MediaPieceSpeech.position(isVideo: false, index: 1, count: 4))
    }

    func test_gridTileSpeech_withDescription_saysRankThenDescription() {
        let label = MediaPieceSpeech.gridTile(isVideo: true, position: 0, count: 2, description: "Un coucher de soleil")
        XCTAssertEqual(label, MediaPieceSpeech.position(isVideo: true, index: 0, count: 2) + ", Un coucher de soleil")
    }

    func test_gridTileSpeech_alone_saysItsKind() {
        XCTAssertEqual(MediaPieceSpeech.gridTile(isVideo: false, position: 0, count: 1, description: nil),
                       MediaKindLabel.name(.photo))
    }

    func test_surfacesSpeakThroughTheSameLaw() throws {
        let grid = try source("Features/Main/Views/Bubble/BubbleStandardLayout+Media.swift")
        XCTAssertTrue(grid.contains("MediaPieceSpeech.gridTile("), "chaque tuile de la grille se nomme")
        let gallery = try source("Features/Main/Views/ConversationMediaGalleryView.swift")
        XCTAssertTrue(gallery.contains("accessibilityLabel: videoAccessibilityLabel(attachment)"),
                      "la page vidéo de la galerie reçoit son libellé")
        let overlay = try source("Features/Main/Components/MessagePieceOverlay.swift")
        XCTAssertTrue(overlay.contains("MediaPieceSpeech.position("), "l'aperçu d'une pièce dit son rang par la même loi")
    }

    // MARK: - #25346 — « Envoyer » dans Meeshy, « Partager » dans la feuille d'envoi (#21305)

    private let encryptedExits = MessageExitOffer(law: .ordinary, holdsBlur: false, isEncrypted: true)
    private let blurredExits = MessageExitOffer(law: .ordinary, holdsBlur: true, isEncrypted: false)
    private let afterReadExits = MessageExitOffer(law: .afterReadFlame, holdsBlur: false, isEncrypted: false)

    private func menu(exits: MessageExitOffer = .unrestricted, canForward: Bool = true) -> MessageMenuContext {
        var ctx = MessageMenuContext(isMine: false, canEdit: false, canDelete: false, hasText: true, hasMedia: false,
                                     hasTimebasedMedia: false, isPinned: false, isStarred: false, isEdited: false,
                                     hasEditRevisions: false, exits: exits, isBlurred: exits.holdsBlur)
        ctx.canForward = canForward
        return ctx
    }

    private func moreActions(_ ctx: MessageMenuContext) -> [MoreItem] {
        MessageActionResolver.moreSections(ctx).flatMap { section -> [MoreItem] in
            if case .actions(let items) = section { return items }
            return []
        }
    }

    private var shareLabel: String { String(localized: "action.share", defaultValue: "Partager", bundle: .main) }

    private func message() -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "u2", content: "Bonjour", originalLanguage: "fr")
    }

    func test_forwardVerb_ordinary_saysForwardWithTheForwardArrow() {
        XCTAssertEqual(MessageActionVerb.forward.label,
                       String(localized: "forward.title", defaultValue: "Transférer", bundle: .main),
                       "le mot du web et d'Android (#25759)")
        XCTAssertEqual(MessageActionVerb.forward.symbol, "arrowshape.turn.up.right", "et son icône")
        XCTAssertEqual(MessageRowOffer.Action.forward.accessibilityName, MessageActionVerb.forward.label,
                       "VoiceOver dit le même mot que le menu")
    }

    func test_sendSheetCopy_messageSource_saysSendLikeEveryOtherSource() {
        XCTAssertEqual(ShareSheetCopy.title(.forward), ShareSheetCopy.title(.send))
        XCTAssertEqual(ShareSheetCopy.sendButton(.forward, count: 2), ShareSheetCopy.sendButton(.send, count: 2))
    }

    func test_moreSections_ordinaryMessage_offersSendAndNoTopLevelShare() {
        let ctx = menu()
        XCTAssertTrue(moreActions(ctx).contains(.forward))
        XCTAssertFalse(moreActions(ctx).map(\.verb.label).contains(shareLabel),
                       "« Partager » vit dans la feuille d'envoi, jamais au premier niveau de « Plus… »")
        XCTAssertTrue(ctx.sendsInMeeshy)
    }

    func test_moreSections_encryptedMessage_offersSendOutsideMeeshyOnly() {
        let ctx = menu(exits: encryptedExits)
        XCTAssertTrue(moreActions(ctx).contains(.forward),
                      "le message sortait par « Partager » : « Envoyer » doit mener à la feuille qui le porte")
        XCTAssertFalse(ctx.sendsInMeeshy, "… sans destinataire Meeshy : la loi de transfert ne change pas")
    }

    func test_moreSections_forwardRefusedByTheLaw_offersSendOutsideMeeshyOnly() {
        let ctx = menu(canForward: false)
        XCTAssertTrue(moreActions(ctx).contains(.forward))
        XCTAssertFalse(ctx.sendsInMeeshy)
    }

    func test_moreSections_blurredMessage_sendsInMeeshyOnly() {
        let ctx = menu(exits: blurredExits)
        XCTAssertTrue(moreActions(ctx).contains(.forward), "D8 : un flouté se transfère, flou hérité")
        XCTAssertTrue(ctx.sendsInMeeshy)
        XCTAssertFalse(ctx.exits.offers(.share), "… et ne sort pas de Meeshy")
    }

    func test_moreSections_afterReadFlame_offersNoSend() {
        XCTAssertFalse(moreActions(menu(exits: afterReadExits)).contains(.forward))
    }

    func test_rowOffer_messageLeavingOnlyOutside_neverArmsTheForwardSwipe() {
        XCTAssertFalse(MessageRowOffer(menu: menu(exits: encryptedExits)).canForward,
                       "le glissé et la sélection transfèrent DANS Meeshy : ils ne s'arment pas pour un « Partager » seul")
        XCTAssertTrue(MessageRowOffer(menu: menu()).canForward)
    }

    func test_composerForward_singleMessageLeavingOnlyOutside_opensTheSendSheet() {
        var state = ConversationComposerState()
        var encrypted = message()
        encrypted.isEncrypted = true
        XCTAssertTrue(state.forward([encrypted]), "« Envoyer » ouvre la feuille où vit « Partager »")
        XCTAssertEqual(state.forwardMessage?.id, encrypted.id)
    }

    func test_composerForward_selectionThatOnlyLeavesOutside_opensNothing() {
        var state = ConversationComposerState()
        var first = message()
        first.isEncrypted = true
        var second = Message(id: "m2", conversationId: "c1", senderId: "u2", content: "Salut", originalLanguage: "fr")
        second.isEncrypted = true
        XCTAssertFalse(state.forward([first, second]), "une sélection part dans Meeshy, ou ne part pas")
        XCTAssertNil(state.forwardMessage)
    }

    func test_sendSheetHost_sendsInMeeshyByDefault() {
        XCTAssertTrue(ShareSheetHostActions().sendsInMeeshy)
    }

    /// #21305 — « Copier le texte » de la feuille d'envoi copie ce que la bulle montre, comme « Copier » du menu.
    @MainActor
    func test_sendSheet_copiesTheTextTheBubbleShows() {
        let first = Message(id: "m1", conversationId: "c1", senderId: "u2", content: "Hello", originalLanguage: "en")
        let second = Message(id: "m2", conversationId: "c1", senderId: "u2", content: "See you", originalLanguage: "en")
        let shown = ["m1": "Bonjour", "m2": "À bientôt"]
        let read: (Message) -> String = { shown[$0.id] ?? $0.content }
        XCTAssertEqual(ShareSheetView.copyableText(of: [first, second], kept: ["m1", "m2"], displayed: read), "Bonjour\nÀ bientôt")
        XCTAssertEqual(ShareSheetView.copyableText(of: [first, second], kept: ["m2"], displayed: read), "À bientôt", "un message retiré ne se copie pas")
        XCTAssertEqual(ShareSheetView.copyableText(of: [first], kept: ["m1"], displayed: nil), "Hello", "sans hôte, le texte d'origine")
        XCTAssertNil(ShareSheetView.copyableText(of: [first], kept: [], displayed: read))
    }

    func test_sendSheet_isGivenTheDisplayedTextByTheConversation() throws {
        let forward = try source("Features/Main/Views/ConversationView+Forward.swift")
        XCTAssertTrue(forward.contains("displayedText: { MessageExitTransport.displayedText($0, in: viewModel) }"))
    }

    func test_sendSurfaces_readTheVerbAndOpenTheSendSheet() throws {
        let bar = try source("Features/Main/Views/ConversationSelectionBar.swift")
        XCTAssertTrue(bar.contains("MessageActionVerb.forward.label"), "la barre de sélection dit le verbe de la table")
        XCTAssertFalse(bar.contains("\"message-detail.tab.forward\""))
        let sheets = try source("Features/Main/Views/ConversationView+MessageSheets.swift")
        XCTAssertTrue(sheets.contains("onForward: { actions.forward([msg]) }"),
                      "« Envoyer » de « Plus… » ouvre la feuille d'envoi, comme le porteur l'a tranché le 2026-12-20")
        XCTAssertFalse(sheets.contains("overlayState.shareMessage"), "plus de feuille système de premier niveau")
        let forward = try source("Features/Main/Views/ConversationView+Forward.swift")
        XCTAssertTrue(forward.contains("sendsInMeeshy: composerState.sendsInMeeshy(authority: menuAuthority)"),
                      "la feuille d'envoi sait quand le message ne part pas dans Meeshy")
        let sheet = try source("Features/Share/ShareSheetView.swift")
        XCTAssertTrue(sheet.contains("if actions.sendsInMeeshy"), "sans envoi Meeshy, ni destinataires ni barre d'envoi")
    }

    func test_focalAuthorBlockMenu_forward_saysTheMessageSendVerb() {
        XCTAssertEqual(FocalAuthorBlock.menuTitle(.forward), MessageActionVerb.forward.label,
                       "l'appui long de la ligne de l'auteur dit « Envoyer », le mot du menu du message")
    }

    func test_myStoryMenu_forward_saysSendWithThePaperPlane() throws {
        let menu = try source("Features/Stories/Views/MyStoryActionMenu.swift")
        XCTAssertFalse(menu.contains("\"story.mine.forward\""), "ma story ne dit plus « Transférer »")
        XCTAssertTrue(menu.contains("String(localized: \"story.viewer.action.send\", defaultValue: \"Envoyer\", bundle: .main), systemImage: \"paperplane\""),
                      "« Envoyer » de ma story : le mot et l'avion en papier du lecteur de stories")
    }

    /// #25759 — en conversation, « Transférer » et sa flèche, au menu comme au glissé.
    func test_forwardSwipe_showsTheForwardArrowOfTheMenu() throws {
        let swipe = try source("Features/Main/Views/BubbleSwipeContainer.swift")
        XCTAssertTrue(swipe.contains("isReplyDir ? \"arrowshape.turn.up.left.fill\" : MessageActionVerb.forward.filledSymbol"),
                      "le glissé « Transférer » montre la flèche pleine du menu")
        XCTAssertFalse(swipe.contains("paperplane"), "plus d'avion en papier sur un transfert")
    }

    func test_composerOverflowShare_isAnOutsideShare_neverForward() {
        XCTAssertEqual(ComposerOverflowCopy.label(.share),
                       String(localized: "composer.rail.title.share", defaultValue: "Partager", bundle: .main),
                       "l'export du composer sort de Meeshy : « Partager », jamais « Transférer »")
    }
}
