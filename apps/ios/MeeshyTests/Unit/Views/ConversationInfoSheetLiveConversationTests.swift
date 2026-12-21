import XCTest
@testable import Meeshy

/// L3b/conv-settings-stale-open-view — éditer une conversation (titre,
/// description, avatar, bannière, réglages) laissait l'écran DÉJÀ OUVERT sur
/// son état d'avant.
///
/// `ConversationView.conversation` est une valeur FIGÉE, capturée au moment de
/// la navigation, et `MeeshyConversation.==`/`.hash` ne comparent que `id` :
/// rien ne force le `NavigationStack` à recomposer l'écran quand seuls les
/// champs internes changent. `ConversationSettingsView.save()` produit pourtant
/// DÉJÀ la conversation fusionnée que le serveur vient de confirmer
/// (`mergingMetadata`) — elle était jetée par le callback de la feuille d'info.
///
/// La chaîne réparée, un maillon par test :
/// `save()` → `onUpdated(merged)` → `ConversationInfoSheet.onConversationUpdated`
/// → `ConversationView.conversationOverride` → `liveConversation` → en-tête.
///
/// Aucun de ces maillons n'est montable dans ce dépôt (vues SwiftUI, aucun
/// ViewInspector installé — même constat que `RiverStreamHostSourceGuardTests`)
/// : la chaîne est verrouillée par des gardes de SOURCE, chacune accompagnée de
/// sa CONTRE-ÉPREUVE, c'est-à-dire de l'écriture qui doit la faire rougir.
///
/// La lecture passe par `AppSourceGuard.stripComments` : une garde qui lirait
/// les commentaires se satisferait de sa propre documentation.
final class ConversationInfoSheetLiveConversationTests: XCTestCase {

    private static var iosRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Views
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
    }

    /// Source SANS commentaires, à blancs NORMALISÉS — les assertions portent
    /// donc sur la forme du code, jamais sur son indentation.
    private func code(_ relativePath: String) throws -> String {
        let raw = try String(
            contentsOf: Self.iosRoot.appendingPathComponent("Meeshy/\(relativePath)"),
            encoding: .utf8
        )
        return AppSourceGuard.stripComments(raw)
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    private func vicinity(after anchor: String, in source: String, span: Int) throws -> String {
        let range = try XCTUnwrap(
            source.range(of: anchor),
            "Ancre introuvable : « \(anchor) » — cette garde doit être re-pointée AVANT tout le reste."
        )
        let end = source.index(range.upperBound, offsetBy: span, limitedBy: source.endIndex) ?? source.endIndex
        return String(source[range.upperBound ..< end])
    }

    private var infoSheetPath: String { "Features/Main/Components/ConversationInfoSheet.swift" }
    private var conversationViewPath: String { "Features/Main/Views/ConversationView.swift" }
    private var headerPath: String { "Features/Main/Views/ConversationView+Header.swift" }

    // MARK: - 1. La feuille d'info REMONTE la conversation fusionnée

    func test_conversationInfoSheet_forwardsTheServerMergedConversation_toItsHost() throws {
        let sheet = try code(infoSheetPath)

        XCTAssertTrue(
            sheet.contains("var onConversationUpdated: ((Conversation) -> Void)? = nil"),
            "`ConversationInfoSheet` doit exposer `onConversationUpdated` pour remonter à son hôte " +
            "la conversation fusionnée que le serveur vient de confirmer. Sans ce relais, la valeur " +
            "meurt dans la feuille et l'écran ouvert reste sur son état d'avant l'édition."
        )

        let nearSettings = try vicinity(after: "ConversationSettingsView(", in: sheet, span: 320)
        XCTAssertTrue(
            nearSettings.contains("onConversationUpdated?(updated)"),
            "Le `onUpdated` de `ConversationSettingsView` doit TRANSMETTRE son argument : c'est la " +
            "conversation déjà fusionnée (`MeeshyConversation.mergingMetadata`), le seul objet du " +
            "flux qui porte les champs confirmés par le serveur."
        )
    }

    /// Contre-épreuve du test ci-dessus : l'écriture exacte qui a produit le défaut.
    func test_conversationInfoSheet_neverDropsTheMergedConversation() throws {
        let sheet = try code(infoSheetPath)
        XCTAssertFalse(
            sheet.contains("onUpdated: { _ in dismiss() }"),
            "`onUpdated: { _ in dismiss() }` JETTE la conversation fusionnée que le serveur vient " +
            "de confirmer — c'est exactement le défaut corrigé. La feuille doit la remonter avant " +
            "de se fermer, jamais l'ignorer."
        )
    }

    // MARK: - 2. `ConversationView` CAPTURE la mise à jour

    /// #8103 — le montage de la feuille a quitté `ConversationView.body` pour
    /// `ConversationInfoSheetLayer` (`ConversationView+InfoSheet.swift`) ; #11074
    /// (6210570236) l'a ensuite posé dans le `ViewModifier` nominal
    /// `ConversationBodySheets` (`ConversationLayers/ConversationBodyPresentations.swift`).
    /// La garde suit le MONTAGE, maillon par maillon : l'hôte remet la conversation
    /// VIVANTE et l'écrivain de l'override aux feuilles du tronc, qui les remettent
    /// tels quels au calque, qui les remet tels quels à la feuille.
    func test_conversationView_capturesTheUpdate_whenItMountsTheInfoSheet() throws {
        let view = try code(conversationViewPath)
        let sheets = try code(bodyPresentationsPath)
        let layer = try code(infoSheetLayerPath)

        let nearSheets = try vicinity(after: "ConversationBodySheets(", in: view, span: 400)
        XCTAssertTrue(
            nearSheets.contains("conversation: liveConversation"),
            "La feuille d'info doit être montée sur la conversation VIVANTE : montée sur la valeur " +
            "figée, elle rouvrirait sur le titre d'avant l'édition qu'elle vient elle-même de faire " +
            "enregistrer."
        )
        XCTAssertTrue(
            nearSheets.contains("onConversationUpdated: { admitRepainted($0) }"),
            "Le site de montage remet la conversation confirmée à `admitRepainted` — depuis #10751 le " +
            "SEUL écrivain de `conversationOverride` (`ConversationViewRepaintRevisionGuardTests`), " +
            "qui avance aussi la révision : un second enregistrement, même id, ne redessinait rien."
        )

        let nearLayer = try vicinity(after: "ConversationInfoSheetLayer(", in: sheets, span: 400)
        XCTAssertTrue(
            nearLayer.contains("conversation: conversation,"),
            "Les feuilles du tronc remettent au calque la conversation qu'on leur remet, telle quelle."
        )
        XCTAssertTrue(
            nearLayer.contains("onConversationUpdated: onConversationUpdated"),
            "Les feuilles du tronc remettent au calque l'écrivain de l'override, tel quel."
        )

        let nearSheet = try vicinity(after: "ConversationInfoSheet(", in: layer, span: 300)
        XCTAssertTrue(layer.contains("if let conversation {"), "Le calque monte la feuille sur la conversation qu'on lui remet.")
        XCTAssertTrue(
            nearSheet.contains("onConversationUpdated: onConversationUpdated"),
            "Le calque remet l'écrivain de l'override à la feuille, tel quel."
        )
    }

    private var bodyPresentationsPath: String {
        "Features/Main/Views/ConversationLayers/ConversationBodyPresentations.swift"
    }
    private var infoSheetLayerPath: String { "Features/Main/Views/ConversationView+InfoSheet.swift" }

    func test_conversationView_resolvesLiveConversation_overrideBeforeFrozenValue() throws {
        let view = try code(conversationViewPath)

        XCTAssertTrue(
            view.contains("@State private var conversationOverride: Conversation?"),
            "L'override serveur est un `@State` de `ConversationView` — la seule source vivante " +
            "d'un écran dont le paramètre `conversation` est figé à la navigation."
        )
        XCTAssertTrue(
            view.contains("var liveConversation: Conversation? {")
                && view.contains("return conversationOverride ?? conversation }"),
            "`liveConversation` résout l'override D'ABORD, la valeur figée ensuite, et reste " +
            "`internal` : l'extension `ConversationView+Header` vit dans un autre fichier, où un " +
            "`private` serait inaccessible."
        )
        XCTAssertFalse(
            view.contains("var liveConversation: Conversation? { conversation ?? conversationOverride }"),
            "Contre-épreuve : l'ordre inverse rendrait l'override INERTE — `conversation` n'est " +
            "`nil` que dans le flux invité, donc la valeur figée gagnerait toujours."
        )
    }

    /// La garde `FocalBetaPreviewNavigationSourceGuardTests` cherche la chaîne
    /// littérale `ConversationView(conversation: conv, previewMode: true, …)`
    /// dans `RootView.swift` : renommer ou ré-étiqueter ce paramètre la ferait
    /// rougir. Le correctif ajoute un override, il ne touche pas au paramètre.
    func test_conversationView_keepsTheFrozenConversationParameter_untouched() throws {
        let view = try code(conversationViewPath)
        XCTAssertTrue(
            view.contains("let conversation: Conversation?"),
            "Le paramètre `conversation` de `ConversationView` doit garder son nom ET son " +
            "étiquette : six sites d'appel et la garde de navigation Focal en dépendent. " +
            "L'override vit À CÔTÉ de lui, jamais à sa place."
        )
    }

    // MARK: - 3. L'en-tête LIT la conversation vivante

    func test_conversationHeader_feedsTheAvatarBand_withTheLiveConversation() throws {
        let header = try code(headerPath)
        let nearBand = try vicinity(after: "ConversationHeaderAvatarView(", in: header, span: 200)

        XCTAssertTrue(
            nearBand.contains("conversation: liveConversation,"),
            "La bande d'avatars de l'en-tête (titre + avatar, les deux seuls champs que les " +
            "réglages peuvent changer sous les yeux du lecteur) doit recevoir la conversation " +
            "VIVANTE — c'est l'unique argument qui alimente ses quatre lectures `name`/`avatarURL`."
        )
        XCTAssertFalse(
            nearBand.contains("conversation: conversation,"),
            "Contre-épreuve : repasser la valeur FIGÉE ici rendrait l'override invisible — " +
            "l'en-tête est précisément la surface où l'utilisateur constate que son édition a été " +
            "prise en compte."
        )
    }

    /// La barre de frappe a quitté `ConversationView.swift` (hors budget) pour
    /// `ConversationView+Header.swift`, et y est devenue `internal`.
    func test_typingHeaderBar_readsTheLiveConversation() throws {
        let header = try code(headerPath)
        let nearTypingHeader = try vicinity(
            after: "var typingHeaderBar: some View {", in: header, span: 1400
        )

        XCTAssertTrue(
            nearTypingHeader.contains("name: liveConversation?.name ?? \"?\""),
            "L'en-tête réduit affiché pendant la frappe montre le MÊME titre que l'en-tête plein — " +
            "sinon l'édition ne serait visible qu'une fois le clavier refermé."
        )
        XCTAssertTrue(
            nearTypingHeader.contains("let isDirect = liveConversation?.type == .direct")
                && nearTypingHeader.contains(
                    "avatarURL: isDirect ? liveConversation?.participantAvatarURL : liveConversation?.avatar"
                ),
            "Même règle pour l'avatar de l'en-tête réduit : une seule source, la conversation vivante."
        )
    }
}

/// #25189 — un média ouvert depuis Infos → Médias s'ouvre PAR-DESSUS la fiche,
/// et le fermer ramène à l'onglet Médias, à sa position. La fiche ne se ferme
/// que pour ce qui doit continuer dans le fil (composer, transférer, citer).
@MainActor
final class ConversationInfoSheetGalleryTests: XCTestCase {

    private func makeMessage(id: String = "m1") -> Message {
        Message(id: id, conversationId: "c1", senderId: "p1", content: "")
    }

    func test_exit_threadHost_promotesTheHandoff() {
        XCTAssertEqual(ConversationGalleryHost.thread.exit(handsOffToThread: false), .promote)
        XCTAssertEqual(ConversationGalleryHost.thread.exit(handsOffToThread: true), .promote)
    }

    func test_exit_infoSheetHost_withoutHandoff_staysOnTheInfoSheet() {
        XCTAssertEqual(ConversationGalleryHost.infoSheet.exit(handsOffToThread: false), .stay)
    }

    func test_exit_infoSheetHost_withHandoff_closesTheInfoSheetFirst() {
        XCTAssertEqual(ConversationGalleryHost.infoSheet.exit(handsOffToThread: true), .closeInfoSheet)
    }

    func test_hasDeferredHandoff_isFalse_whenNothingIsRetained() {
        XCTAssertFalse(ConversationComposerState().hasDeferredHandoff)
    }

    func test_promoteDeferredHandoffs_pendingForward_opensTheShareScreenOnThePiece() {
        var state = ConversationComposerState()
        state.pendingForward = (makeMessage(), "piece-1")
        XCTAssertTrue(state.hasDeferredHandoff)

        state.promoteDeferredHandoffs()

        XCTAssertNil(state.pendingForward)
        XCTAssertEqual(state.forwardMessage?.id, "m1")
        XCTAssertEqual(state.forwardPieceId, "piece-1")
        XCTAssertFalse(state.hasDeferredHandoff)
    }

    func test_promoteDeferredHandoffs_withNothingRetained_opensNothing() {
        var state = ConversationComposerState()
        state.promoteDeferredHandoffs()
        XCTAssertNil(state.forwardMessage)
        XCTAssertNil(state.composeMediaTarget)
    }

    /// La galerie de la fiche ne se présente plus APRÈS la fermeture de la
    /// fiche (`onDismiss`) : elle se monte sur le contenu de la feuille.
    func test_infoSheetLayer_presentsTheGalleryOverTheSheet() throws {
        let iosRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let raw = try String(contentsOf: iosRoot.appendingPathComponent(
            "Meeshy/Features/Main/Views/ConversationView+InfoSheet.swift"), encoding: .utf8)
        let layer = AppSourceGuard.stripComments(raw)
        XCTAssertFalse(layer.contains("presentPendingGallery"),
                       "La galerie ne doit plus attendre la fermeture de la fiche pour se présenter.")
        XCTAssertTrue(layer.contains("galleryAttachment = attachment"),
                      "Toucher une vignette ouvre la galerie de la fiche, sans fermer la fiche.")
        XCTAssertTrue(layer.contains(".modifier(gallery($galleryAttachment))"),
                      "La galerie se monte sur le contenu de la feuille, donc PAR-DESSUS elle.")
    }
}
