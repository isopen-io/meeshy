import Combine
import XCTest
import MeeshySDK
@testable import Meeshy

/// #24154 — le mode d'affichage du fil (Bulles, Script, Focal, Résumé, Rivière)
/// a QUITTÉ l'en-tête le 2026-12-16 (directive porteur) : il se règle dans la
/// feuille de fond de la conversation, à côté du fond, et le fil ouvert suit
/// sans être rouvert. Ces gardes sont celles de l'ancienne puce d'en-tête
/// (F-086bis), RETOURNÉES : l'en-tête n'en porte plus aucune trace, la feuille
/// la monte, avec les mêmes capacités et le même contrôleur que le fil.
@MainActor
final class ConversationViewReadingModeAffordanceTests: XCTestCase {

    private func hostRoot() -> URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Unit/Focal
            .deletingLastPathComponent()   // .../Unit
            .deletingLastPathComponent()   // .../MeeshyTests
            .deletingLastPathComponent()   // .../apps/ios
    }

    private func strippedSource(_ relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try String(contentsOf: hostRoot().appendingPathComponent(relativePath), encoding: .utf8))
    }

    private static let sheetPath = "Meeshy/Features/Main/Components/ConversationAppearanceSheet.swift"
    private static let sectionPath = "Meeshy/Features/Main/Components/ConversationReadingModeSection.swift"

    // MARK: - L'en-tête ne porte plus le mode

    func test_headerActionsCluster_carriesOnlyCallAndSearch() throws {
        let band = try strippedSource("Meeshy/Features/Main/Views/ConversationExpandedHeaderBand.swift")
        XCTAssertTrue(band.contains("struct ConversationHeaderActionsCluster<Call: View, Search: View>: View {"),
                      "la grappe d'en-tête n'a plus que deux fentes : l'appel et la recherche")
        XCTAssertFalse(band.contains("readingModeCluster"), "aucune fente de mode d'affichage dans l'en-tête")
    }

    func test_conversationView_mountsNoReadingModeAffordance() throws {
        let host = try strippedSource("Meeshy/Features/Main/Views/ConversationView.swift")
            + strippedSource("Meeshy/Features/Main/Views/ConversationView+Header.swift")
        for gone in ["readingModeAffordanceCluster", "ConversationReadingModeAffordance", "ReadingModeChip"] {
            XCTAssertFalse(host.contains(gone), "« \(gone) » a quitté l'en-tête (#24154)")
        }
    }

    // MARK: - La feuille de fond le porte

    func test_appearanceSheet_mountsTheDisplaySection_withTheThreadController() throws {
        let sheet = try strippedSource(Self.sheetPath)
        XCTAssertTrue(sheet.contains("ConversationReadingModeSection("), "la section « Affichage » est montée dans la feuille de fond")
        XCTAssertTrue(sheet.contains("ReadingModeController("), "même contrôleur que le fil : même magasin, même loi")
        XCTAssertTrue(sheet.contains("LentilleReadingModeContext.threadCapabilities("),
                      "les capacités viennent de la résolution du fil, jamais d'une recopie")
        XCTAssertFalse(sheet.contains("ReadingModeOrchestrator.resolveCapabilities("),
                       "la feuille ne résout pas les capacités elle-même")
    }

    func test_appearanceSheet_previewIsPinnedAboveTheScroll_andReadsTheDrafts() throws {
        let sheet = try strippedSource(Self.sheetPath)
        guard let preview = sheet.range(of: "livePreview"), let scroll = sheet.range(of: "ScrollView {") else {
            return XCTFail("l'aperçu vivant et le défilement doivent exister")
        }
        XCTAssertLessThan(preview.lowerBound, scroll.lowerBound,
                          "l'aperçu est épinglé AU-DESSUS du défilement : on le voit en réglant le flou, tout en bas")
        XCTAssertTrue(sheet.contains("veilDraft: veilDraft") && sheet.contains("blurDraft: blurDraft"),
                      "l'aperçu lit les curseurs PENDANT le glisser, pas la valeur enregistrée au lâcher")
    }

    /// #26356 — la feuille offre « Commun » quand il y en a un, et « Rétablir Signature » écrit ce qu'écrit la tuile Signature.
    func test_appearanceSheet_offersTheBaseTiles_andResetsToWhatTheSignatureTileWrites() throws {
        let sheet = try strippedSource(Self.sheetPath)
        XCTAssertTrue(sheet.contains("ConversationBackgroundBaseTile.offered(shared: sharedBackground)"))
        XCTAssertTrue(sheet.contains("let signature = choice(of: .signature)") && sheet.contains("viewModel.reset(to: signature)"))
        XCTAssertFalse(sheet.contains("viewModel.reset()"), "« rien de choisi » ramènerait le fond commun")
    }

    func test_displaySection_isOfferedOnlyWhenTheLawOffersMoreThanBubbles() {
        let off = ReadingModeOrchestrator.resolveCapabilities(
            .init(identity: .init(isAnonymous: false), isFlagEnabled: false, conversationType: .group, activeParticipantCount: 3)
        )
        let on = ReadingModeOrchestrator.resolveCapabilities(
            .init(identity: .init(isAnonymous: false), isFlagEnabled: true, conversationType: .group, activeParticipantCount: 3)
        )
        XCTAssertFalse(ConversationReadingModeOffer.isOffered(off), "modes coupés : rien à choisir, pas de section")
        XCTAssertTrue(ConversationReadingModeOffer.isOffered(on))
    }

    // MARK: - Le fil ouvert suit un choix fait dans la feuille

    private func makeCapabilities() -> ReadingModeOrchestrator.ReadingModeCapabilities {
        ReadingModeOrchestrator.resolveCapabilities(
            .init(identity: .init(isAnonymous: false), isFlagEnabled: true, conversationType: .group, activeParticipantCount: 3)
        )
    }

    private func makeController(conversationId: String = "c1", store: SharedReadingModeStore) -> ReadingModeController {
        ReadingModeController(
            conversationId: conversationId,
            scope: .registered(userId: "u1"),
            unreadCount: 0,
            capabilities: makeCapabilities(),
            isFlagEnabled: true,
            store: store
        )
    }

    func test_selectInTheSheet_reloadsTheOpenThreadOfTheSameConversation() {
        let store = SharedReadingModeStore()
        let thread = makeController(store: store)
        let sheet = makeController(store: store)
        let followed = expectation(description: "le fil relit le choix de la feuille")
        let subscription = thread.$mode.dropFirst().sink { mode in
            if mode == .bubbles { followed.fulfill() }
        }

        sheet.select(.bubbles)

        wait(for: [followed], timeout: 2)
        XCTAssertFalse(thread.isAuto)
        subscription.cancel()
    }

    func test_selectInTheSheet_leavesAnotherConversationAlone() {
        let store = SharedReadingModeStore()
        let other = makeController(conversationId: "c2", store: store)
        let before = other.mode
        let sheet = makeController(store: store)

        sheet.select(.bubbles)
        let drained = expectation(description: "la file principale a livré la notification")
        DispatchQueue.main.async { drained.fulfill() }
        wait(for: [drained], timeout: 2)

        XCTAssertEqual(other.mode, before)
    }

    func test_resetToAuto_isAnAutoDecision() {
        let store = SharedReadingModeStore()
        let controller = makeController(store: store)
        controller.select(.script)
        XCTAssertFalse(controller.isAuto)

        controller.resetToAuto()

        XCTAssertTrue(controller.isAuto)
    }

    // MARK: - L'aperçu lit les curseurs

    func test_previewBackground_photoTakesTheDraftVeilAndBlur_clamped() {
        let resolved = ConversationAppearancePreviewBackground.resolve(
            .photo(attachmentId: "a1", veil: 0.3, blur: 0),
            mine: .photo(attachmentId: "a1", veil: 0.3, blur: 0),
            veilDraft: 5,
            blurDraft: 11.6
        )
        XCTAssertEqual(resolved, .photo(attachmentId: "a1", veil: ConversationBackground.photoVeilMax, blur: 12))
    }

    /// #26356 — l'aperçu d'une vidéo est une image fixe, réglée par les mêmes curseurs : aucun lecteur n'y tourne.
    func test_previewBackground_aVideoIsAStillImage_underTheSameSliders() {
        let resolved = ConversationAppearancePreviewBackground.resolve(
            .video(attachmentId: "a1", veil: 0.3, blur: 0),
            mine: .video(attachmentId: "a1", veil: 0.3, blur: 0),
            veilDraft: 0.6,
            blurDraft: 4
        )
        XCTAssertEqual(resolved, .photo(attachmentId: "a1", veil: 0.6, blur: 4))
    }

    /// #26356 — les curseurs règlent MON fichier : le fond de tous se voit sous le voile et le flou qu'il porte.
    func test_previewBackground_theBackgroundOfEveryone_keepsItsOwnVeilAndBlur() {
        let everyone = ConversationBackgroundResolution.photo(attachmentId: "a1", veil: 0.55, blur: 14)
        for mine in [ConversationBackground.signature, .photo(attachmentId: "a2", veil: 0.3, blur: 0)] {
            XCTAssertEqual(
                ConversationAppearancePreviewBackground.resolve(everyone, mine: mine, veilDraft: 0.3, blurDraft: 0),
                .photo(attachmentId: "a1", veil: 0.55, blur: 14)
            )
        }
        XCTAssertEqual(
            ConversationAppearancePreviewBackground.resolve(.video(attachmentId: "v1", veil: 0.2, blur: 3), mine: .signature, veilDraft: 0.3, blurDraft: 0),
            .photo(attachmentId: "v1", veil: 0.2, blur: 3)
        )
    }

    func test_previewBackground_nonPhotoIgnoresTheDrafts() {
        XCTAssertEqual(ConversationAppearancePreviewBackground.resolve(.solid(hex: "112233"), mine: .solid(color: "indigo"), veilDraft: 0.5, blurDraft: 9), .solid(hex: "112233"))
        XCTAssertEqual(ConversationAppearancePreviewBackground.resolve(.signature, mine: .signature, veilDraft: 0.5, blurDraft: 9), .signature)
    }

    // MARK: - Les fichiers de peau gardent leurs règles (R15, Button)

    func test_lensFiles_neverHardcodeLawConstants() throws {
        let forbidden = ["520", "380", "0.45", "0.82", "900", "25", "24"]
        for path in ["Meeshy/Features/Focal/Lens/ReadingModeLensSheet.swift", Self.sectionPath] {
            let code = try strippedSource(path)
            for literal in forbidden {
                XCTAssertFalse(code.contains(literal), "\(path) contient le littéral « \(literal) » — constante de loi (garde R15)")
            }
        }
    }

    func test_lensFiles_neverUseOnTapGesture() throws {
        for path in ["Meeshy/Features/Focal/Lens/ReadingModeLensSheet.swift", Self.sectionPath] {
            XCTAssertFalse(try strippedSource(path).contains(".onTapGesture"), "\(path) : `Button(.plain)` uniquement")
        }
    }
}

private nonisolated final class SharedReadingModeStore: FocalReadingModePreferenceStoring, @unchecked Sendable {
    private var modes: [String: ConversationReadingMode] = [:]

    func mode(for conversationId: String, scope: ReadingModePreferenceScope) -> ConversationReadingMode? { modes[conversationId] }

    func setMode(_ mode: ConversationReadingMode?, for conversationId: String, scope: ReadingModePreferenceScope) {
        modes[conversationId] = mode
    }

    func lastOpenedAt(for conversationId: String, scope: ReadingModePreferenceScope) -> Date? { nil }

    func noteOpened(_ conversationId: String, scope: ReadingModePreferenceScope, at date: Date) {}
}
