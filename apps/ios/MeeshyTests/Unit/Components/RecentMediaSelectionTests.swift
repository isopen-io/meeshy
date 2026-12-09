import XCTest
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Pins the multi-selection semantics of the composer's recent-media strip:
/// "Sélectionner" begins an ordered selection, taps toggle membership while
/// preserving pick order (the order items are staged on confirm), and
/// cancel/confirm always resets to the inactive state.
final class RecentMediaSelectionTests: XCTestCase {

    func test_initialState_isInactiveAndEmpty() {
        let selection = RecentMediaSelection()
        XCTAssertFalse(selection.isActive)
        XCTAssertTrue(selection.isEmpty)
        XCTAssertEqual(selection.count, 0)
    }

    func test_begin_activatesAndSelectsTheAsset() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        XCTAssertTrue(selection.isActive)
        XCTAssertEqual(selection.ids, ["a"])
        XCTAssertEqual(selection.index(of: "a"), 0)
    }

    func test_begin_twiceWithSameId_doesNotDuplicate() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        selection.begin(with: "a")
        XCTAssertEqual(selection.ids, ["a"])
    }

    func test_toggle_whileInactive_isIgnored() {
        var selection = RecentMediaSelection()
        selection.toggle("a")
        XCTAssertFalse(selection.isActive)
        XCTAssertTrue(selection.isEmpty)
    }

    func test_toggle_appendsInTapOrder() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        selection.toggle("b")
        selection.toggle("c")
        XCTAssertEqual(selection.ids, ["a", "b", "c"])
        XCTAssertEqual(selection.index(of: "b"), 1)
    }

    func test_toggle_selectedId_removesItAndReindexesFollowers() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        selection.toggle("b")
        selection.toggle("c")
        selection.toggle("b")
        XCTAssertEqual(selection.ids, ["a", "c"])
        XCTAssertEqual(selection.index(of: "c"), 1)
        XCTAssertNil(selection.index(of: "b"))
    }

    func test_toggle_lastRemainingId_keepsSelectionModeActive() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        selection.toggle("a")
        XCTAssertTrue(selection.isActive)
        XCTAssertTrue(selection.isEmpty)
    }

    func test_clear_deactivatesAndEmpties() {
        var selection = RecentMediaSelection()
        selection.begin(with: "a")
        selection.toggle("b")
        selection.clear()
        XCTAssertFalse(selection.isActive)
        XCTAssertTrue(selection.isEmpty)
    }

    /// Le basculement de la bande EST celui du panneau d'ajout (K56,
    /// `MeeshyAddPanelSelection.toggled`) : une loi pour tout onglet qui
    /// choisit, que la bande lit au lieu de la réécrire (revue de #22444).
    func test_toggle_isThePanelToggle() {
        let cases: [([String], String)] = [(["a"], "b"), (["a", "b"], "a"), (["a", "b", "c"], "b"), (["a"], "a")]
        for (picked, id) in cases {
            var selection = RecentMediaSelection()
            picked.forEach { selection.begin(with: $0) }
            selection.toggle(id)
            let panel = MeeshyAddPanelSelection(picked: picked).toggled(id).selection?.picked
            XCTAssertEqual(selection.ids, panel, "\(picked) puis \(id)")
        }
    }
}

// MARK: - Lien galerie ↔ zone d'attachement (#9683)
//
// Hébergé ici plutôt qu'en fichier neuf : un fichier de test neuf doit être
// inscrit au project.pbxproj committé (check_test_registration.sh).

/// Le lien entre la zone d'attachement et la grille de la photothèque (#9683) :
/// une image déjà jointe est marquée, ne se choisit plus deux fois, et se
/// libère dès que sa pièce quitte la zone.
final class RecentMediaAttachmentLinkTests: XCTestCase {

    // MARK: - Ensemble des assets joints

    func test_attachedAssetIds_followsTheLivePiecesInTheirOrder() {
        let links = ["p1": "A", "p2": "B", "p3": "C"]
        XCTAssertEqual(
            RecentMediaAttachmentLink.attachedAssetIds(links: links, liveAttachmentIds: ["p3", "p1"]),
            ["C", "A"]
        )
    }

    func test_attachedAssetIds_removedPiece_freesItsTile() {
        let links = ["p1": "A", "p2": "B"]
        let attached = RecentMediaAttachmentLink.attachedAssetIds(links: links, liveAttachmentIds: ["p2"])
        XCTAssertFalse(attached.contains("A"))
        XCTAssertEqual(attached, ["B"])
    }

    func test_attachedAssetIds_ignoresPiecesThatDoNotComeFromTheLibrary() {
        let links = ["p1": "A"]
        XCTAssertEqual(
            RecentMediaAttachmentLink.attachedAssetIds(links: links, liveAttachmentIds: ["camera", "p1", "file"]),
            ["A"]
        )
    }

    func test_attachedAssetIds_isEmptyOnceTheZoneIsSent() {
        let links = ["p1": "A", "p2": "B"]
        XCTAssertEqual(RecentMediaAttachmentLink.attachedAssetIds(links: links, liveAttachmentIds: []), [])
    }

    // MARK: - Pose d'un lien

    func test_linking_addsTheNewPieceAndPrunesTheDeadOnes() {
        let links = ["sent": "A", "kept": "B"]
        let next = RecentMediaAttachmentLink.linking("C", to: "new", in: links, liveAttachmentIds: ["kept"])
        XCTAssertEqual(next, ["kept": "B", "new": "C"])
    }

    func test_linking_thenDerivation_marksTheNewAssetAsAttached() {
        let next = RecentMediaAttachmentLink.linking("A", to: "prep-1", in: [:], liveAttachmentIds: [])
        XCTAssertEqual(
            RecentMediaAttachmentLink.attachedAssetIds(links: next, liveAttachmentIds: ["prep-1"]),
            ["A"]
        )
    }

    // MARK: - Refus de reprendre

    func test_fresh_dropsAttachedAssetsAndDuplicatesInPickOrder() {
        XCTAssertEqual(
            RecentMediaAttachmentLink.fresh(["C", "A", "B", "C"], excluding: ["A"]),
            ["C", "B"]
        )
    }

    func test_ingestibleIndices_skipsAttachedAndRepeatedIdentifiers() {
        let indices = RecentMediaAttachmentLink.ingestibleIndices(
            of: ["A", "B", nil, "B", "C"],
            excluding: ["A"]
        )
        XCTAssertEqual(indices, [1, 2, 4])
    }

    func test_ingestibleIndices_alwaysKeepsItemsWithoutIdentifier() {
        XCTAssertEqual(
            RecentMediaAttachmentLink.ingestibleIndices(of: [nil, nil], excluding: []),
            [0, 1]
        )
    }

    // MARK: - Présélection du sélecteur système

    func test_pickerPreselection_putsAttachedFirstThenTheGridSelection() {
        XCTAssertEqual(
            RecentMediaAttachmentLink.pickerPreselection(attached: ["A", "B"], selection: ["B", "C"], limit: 10),
            ["A", "B", "C"]
        )
    }

    func test_pickerPreselection_isCappedByThePickerLimit() {
        XCTAssertEqual(
            RecentMediaAttachmentLink.pickerPreselection(attached: ["A", "B"], selection: ["C"], limit: 2),
            ["A", "B"]
        )
    }

    // MARK: - En-tête de la grille (décision 12 : « Sélectionner » reste)

    func test_header_notSelectingWithMediaShown_offersTheSelectButton() {
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: false, gridShown: true), .selectButton)
    }

    func test_header_notSelectingWithoutMedia_showsNothing() {
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: false, gridShown: false), .none)
    }

    func test_header_selecting_showsTheSelectionBar() {
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: true, gridShown: true), .selectionBar)
    }

    func test_header_sheetConfirmedByHostVerb_showsNothing() {
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: true, selectionActive: true, gridShown: true), .none)
        XCTAssertEqual(RecentMediaStripHeader.of(confirmsWithHostVerb: true, selectionActive: false, gridShown: true), .none)
    }

    // MARK: - Croix de la zone d'attachement (cible 44 pt, hors de la face)

    func test_removeTarget_touchOnTheThumbnailCornerOutsideTheDisk_staysWithTheTile() {
        let face = ComposerAttachmentRemoveTarget.face
        let disk = ComposerAttachmentRemoveTarget.glyphRect
        let corner = [
            CGPoint(x: disk.minX - 1, y: 2),
            CGPoint(x: face.maxX - 2, y: disk.maxY + 1),
            CGPoint(x: face.maxX - 14, y: 20),
            CGPoint(x: face.midX, y: face.midY),
        ]
        for point in corner {
            XCTAssertFalse(ComposerAttachmentRemoveTarget.removes(at: point), "\(point) est sur la vignette")
        }
    }

    func test_removeTarget_theDiskAndItsOutsideMargin_remove() {
        let disk = ComposerAttachmentRemoveTarget.glyphRect
        let box = ComposerAttachmentRemoveTarget.box
        XCTAssertTrue(ComposerAttachmentRemoveTarget.removes(at: CGPoint(x: disk.midX, y: disk.midY)))
        XCTAssertTrue(ComposerAttachmentRemoveTarget.removes(at: CGPoint(x: box.maxX - 1, y: box.maxY - 1)))
        XCTAssertTrue(ComposerAttachmentRemoveTarget.removes(at: CGPoint(x: box.minX + 1, y: box.minY + 1)))
    }

    func test_removeTarget_touchableRects_coverTheFaceOnlyUnderTheDisk() {
        let underDisk = ComposerAttachmentRemoveTarget.glyphRect.intersection(ComposerAttachmentRemoveTarget.face)
        for rect in ComposerAttachmentRemoveTarget.touchableRects {
            let overFace = rect.intersection(ComposerAttachmentRemoveTarget.face)
            XCTAssertTrue(overFace.isNull || overFace.isEmpty || underDisk.contains(overFace), "\(rect) mord sur la vignette")
        }
    }

    func test_removeTarget_neverReachesTheNextTile() {
        let box = ComposerAttachmentRemoveTarget.box
        let nextFaceMinX = ComposerAttachmentRemoveTarget.labelWidth + ComposerAttachmentRemoveTarget.rowSpacing
        XCTAssertLessThanOrEqual(box.maxX, nextFaceMinX, "la cible volerait les touchers de la tuile suivante")
    }

    // MARK: - Sélection de la grille

    func test_selection_activate_entersSelectionWithoutPickingAnything() {
        var selection = RecentMediaSelection()
        selection.activate()
        XCTAssertTrue(selection.isActive)
        XCTAssertTrue(selection.isEmpty)
    }

    func test_selection_discard_dropsAssetsThatJoinedTheZoneAndStaysActive() {
        var selection = RecentMediaSelection()
        selection.begin(with: "A")
        selection.toggle("B")
        selection.discard(["A"])
        XCTAssertEqual(selection.ids, ["B"])
        XCTAssertTrue(selection.isActive)
    }

    // MARK: - Fenêtre de pré-chargement

    func test_cachingWindow_coversTwoRowsBeforeAndFourAfter() {
        let ids = (0..<40).map { "a\($0)" }
        let window = RecentMediaCachingWindow.ids(around: "a20", in: ids, columns: 4)
        XCTAssertEqual(window.first, "a12")
        XCTAssertEqual(window.last, "a39")
        XCTAssertEqual(window.count, 28)
    }

    func test_cachingWindow_isClampedToTheSample() {
        let ids = (0..<6).map { "a\($0)" }
        XCTAssertEqual(RecentMediaCachingWindow.ids(around: "a0", in: ids, columns: 4), ids)
        XCTAssertEqual(RecentMediaCachingWindow.ids(around: "missing", in: ids, columns: 4), [])
    }

    func test_cachingDelta_startsWhatEntersAndStopsWhatLeaves() {
        let delta = RecentMediaCachingWindow.delta(from: ["a", "b", "c"], to: ["b", "c", "d"])
        XCTAssertEqual(delta, .init(start: ["d"], stop: ["a"]))
    }
}

/// La zone d'attachement du composeur de conversation porte le lien : ses
/// pièces vivantes disent quels assets sont joints (#9683).
@MainActor
final class ConversationComposerLibraryLinkTests: XCTestCase {

    private func makeImage(_ id: String) -> MessageAttachment {
        MessageAttachment(id: id, mimeType: "image/jpeg")
    }

    func test_linkedPendingPiece_marksItsAssetAsAttached() {
        var state = ConversationComposerState()
        state.pendingAttachments = [makeImage("p1")]
        state.linkLibraryAsset("ASSET-1", to: "p1")
        XCTAssertEqual(state.attachedLibraryAssetIds, ["ASSET-1"])
    }

    func test_removingThePieceFromTheZone_freesTheAsset() {
        var state = ConversationComposerState()
        state.pendingAttachments = [makeImage("p1"), makeImage("p2")]
        state.linkLibraryAsset("ASSET-1", to: "p1")
        state.linkLibraryAsset("ASSET-2", to: "p2")
        state.pendingAttachments.removeAll { $0.id == "p1" }
        XCTAssertEqual(state.attachedLibraryAssetIds, ["ASSET-2"])
    }

    func test_preparingPiece_alreadyCountsAsAttached() {
        var state = ConversationComposerState()
        let prep = PreparingAttachment(id: "prep-1", kind: .image, accentColor: "6366F1")
        state.preparingAttachments = [prep]
        state.linkLibraryAsset("ASSET-1", to: "prep-1")
        XCTAssertEqual(state.attachedLibraryAssetIds, ["ASSET-1"])
    }

    func test_sendingTheZone_freesEveryAsset() {
        var state = ConversationComposerState()
        state.pendingAttachments = [makeImage("p1")]
        state.linkLibraryAsset("ASSET-1", to: "p1")
        state.pendingAttachments.removeAll()
        XCTAssertEqual(state.attachedLibraryAssetIds, [])
    }
}

/// **La grille du tiroir montre toujours ses cercles** (vue cible
/// `Tiroir.png`, recette du 2026-12-06) : un cercle vide invite à choisir,
/// et ce qui a rejoint la zone porte son rang dans la zone — plus seulement
/// après « Sélectionner ».
final class RecentMediaBadgeTests: XCTestCase {

    func test_anUntouchedTile_showsAnOpenCircle_evenOutsideSelection() {
        XCTAssertEqual(RecentMediaBadge.of("a", attached: [], selection: []), .open)
    }

    func test_anAttachedTile_carriesItsRankInTheZone() {
        XCTAssertEqual(RecentMediaBadge.of("b", attached: ["c", "b"], selection: []), .numbered(2))
        XCTAssertEqual(RecentMediaBadge.of("c", attached: ["c", "b"], selection: []), .numbered(1))
    }

    func test_aSelectedTile_isNumberedAfterThePiecesAlreadyInTheZone() {
        XCTAssertEqual(RecentMediaBadge.of("x", attached: ["c", "b"], selection: ["y", "x"]), .numbered(4),
                       "« Ajouter » la pose après les pièces déjà jointes : le numéro le dit d'avance")
    }

    func test_numbersAreAlwaysOneBased() {
        XCTAssertEqual(RecentMediaBadge.of("y", attached: [], selection: ["y"]), .numbered(1))
    }

    /// Le numéro de la grille EST celui du panneau d'ajout (K56) : une loi,
    /// lue par la bande des récents comme par tout onglet qui choisit.
    func test_theBadge_readsThePanelNumbering() {
        let cases: [(String, [String], [String])] = [
            ("a", [], []), ("b", ["c", "b"], []), ("x", ["c", "b"], ["y", "x"]), ("y", [], ["y"]), ("z", ["a"], ["b"])
        ]
        for (id, attached, selection) in cases {
            let panel = MeeshyAddPanelSelection(committed: attached, picked: selection).number(of: id)
            XCTAssertEqual(RecentMediaBadge.of(id, attached: attached, selection: selection).number, panel, id)
        }
    }
}

// MARK: - Ce que l'écran REND (l'en-tête, la croix)

@MainActor
final class RecentMediaHeaderAndRemoveTargetRenderTests: XCTestCase {

    /// Décision 12 : l'en-tête que la grille monte rend « Sélectionner » pour
    /// une Galerie en conversation, accès accordé et médias montrés — la loi
    /// ET la vue qui la rend, pas le bouton seul.
    func test_headerBar_conversationGalleryWithMedia_rendersTheSelectButton() throws {
        let header = RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: false, gridShown: true)
        let screen = RenderedScreen(
            VStack {
                RecentMediaStripHeaderBar(header: header, accentColor: "6366F1", horizontalPadding: 12, onSelect: {},
                                          selectionBar: { Text("barre") })
                Spacer()
            },
            size: CGSize(width: 402, height: 200), hostSafeArea: false)
        defer { screen.dismount() }

        XCTAssertNotNil(screen.frame(of: RecentMediaSelectButton.identifier, borne: 5), "« Sélectionner » absent : \(screen.identifiers)")
    }

    func test_headerBar_selecting_rendersTheSelectionBarInstead() throws {
        let header = RecentMediaStripHeader.of(confirmsWithHostVerb: false, selectionActive: true, gridShown: true)
        let screen = RenderedScreen(
            VStack {
                RecentMediaStripHeaderBar(header: header, accentColor: "6366F1", horizontalPadding: 12, onSelect: {},
                                          selectionBar: { Text("barre de sélection") })
                Spacer()
            },
            size: CGSize(width: 402, height: 200), hostSafeArea: false)
        defer { screen.dismount() }

        XCTAssertTrue(screen.says("barre de sélection"))
        XCTAssertNil(screen.node(RecentMediaSelectButton.identifier))
    }

    func test_removeBadge_rendered_sitsExactlyOnItsTargetBox() throws {
        let screen = RenderedScreen(
            VStack {
                ComposerAttachmentZone(accentColor: "6366F1") {
                    ComposerAttachmentTile(
                        thumbnail: nil, tint: "6366F1", typeGlyph: "photo", centerGlyph: "pencil",
                        label: "photo.jpg", tapAccessibilityLabel: "Éditer", removeAccessibilityLabel: "Supprimer",
                        onTap: {}, onRemove: {})
                }
                Spacer()
            },
            size: CGSize(width: 402, height: 300), hostSafeArea: false)
        defer { screen.dismount() }

        let tile = try XCTUnwrap(screen.frame(of: ComposerAttachmentRemoveTarget.tileIdentifier, borne: 5))
        let remove = try XCTUnwrap(screen.frame(of: ComposerAttachmentRemoveTarget.removeIdentifier, borne: 5))
        let expected = ComposerAttachmentRemoveTarget.box.offsetBy(dx: tile.minX, dy: tile.minY)

        XCTAssertEqual(tile.width, ComposerAttachmentRemoveTarget.tileSide, accuracy: 0.5)
        XCTAssertEqual(remove.minX, expected.minX, accuracy: 0.5, "croix \(remove), attendu \(expected)")
        XCTAssertEqual(remove.minY, expected.minY, accuracy: 0.5, "croix \(remove), attendu \(expected)")
        XCTAssertEqual(remove.width, expected.width, accuracy: 0.5)
        XCTAssertEqual(remove.height, expected.height, accuracy: 0.5)
        XCTAssertGreaterThanOrEqual(remove.width, 44)
        XCTAssertGreaterThanOrEqual(remove.height, 44)
        let zone = try XCTUnwrap(screen.frame(of: ComposerAttachmentRemoveTarget.zoneIdentifier, borne: 5))
        XCTAssertGreaterThanOrEqual(remove.minY, zone.minY - 0.5, "le haut de la cible \(remove) sort de la zone \(zone)")
    }
}
