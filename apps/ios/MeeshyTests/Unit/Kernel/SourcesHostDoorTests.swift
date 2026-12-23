import SwiftUI
import XCTest
@testable import Meeshy

/// #23118 — un seul sélecteur système par hôte : les portes « Parcourir les fichiers » de l'espace Meeshy (blocs vides,
/// invite de recherche) passent par la porte de l'hôte (`wiring.door`), jamais par un `fileImporter` à elles.
@MainActor
final class SourcesHostDoorTests: XCTestCase {

    func test_browseFiles_opensTheHostDoorOfTheMeeshyTab() {
        var opened: [ComposerDrawerTab] = []
        let exits = SourcesExits.through { opened.append($0) }
        exits.browseFiles?()
        XCTAssertEqual(opened, [.meeshy])
    }

    func test_browseFiles_eachTouchOpensTheDoorOnce() {
        var opened = 0
        let exits = SourcesExits.through { _ in opened += 1 }
        exits.browseFiles?()
        exits.browseFiles?()
        XCTAssertEqual(opened, 2)
    }

    /// Un hôte qui ne sert pas les Fichiers (invité sans fichiers, graine fermée) : la sortie est ABSENTE, jamais un
    /// bouton qui ne fait rien.
    func test_browseFiles_withoutAHostFilesDoor_isAbsent() {
        XCTAssertNil(SourcesExits.through(nil).browseFiles)
    }

    /// Le panneau ne remet sa porte qu'à un hôte qui sert les Fichiers : sinon « Parcourir les fichiers » serait mort.
    func test_panelDoor_isHandedOnlyWhenTheHostServesFiles() {
        let seed = ComposerAddPanelSeed(destination: .conversation, accepts: Set(ComposerAddPanelSeed.Kind.allCases),
                                        initialTab: .recents, selection: .multiple(limit: 10))
        var opened: [ComposerDrawerTab] = []
        var wiring = ComposerAddPanelWiring(wired: Self.offer(file: true))
        wiring.door = { opened.append($0) }
        ComposerAddPanelView<EmptyView, EmptyView>.filesDoor(seed: seed, wiring: wiring)?(.meeshy)
        XCTAssertEqual(opened, [.meeshy])
        wiring.wired = Self.offer(file: false)
        XCTAssertNil(ComposerAddPanelView<EmptyView, EmptyView>.filesDoor(seed: seed, wiring: wiring))
    }

    /// Sans porte Fichiers, le vide d'une origine se dit sans action : en compact, que le kit dessine sans sortie.
    func test_emptyBlock_withoutFilesDoor_isDrawnCompact_withoutExit() {
        let empty = SourcesBlock(kind: .empty, size: .regular, primary: .browseFiles, secondary: nil)
        XCTAssertTrue(SourcesStateBlock.offersExit(empty, exits: SourcesExits(browseFiles: {})))
        XCTAssertFalse(SourcesStateBlock.offersExit(empty, exits: .through(nil)))
        let failed = SourcesBlock(kind: .error, size: .regular, primary: .retry, secondary: nil)
        XCTAssertTrue(SourcesStateBlock.offersExit(failed, exits: .through(nil)), "« Réessayer » ne dépend pas de l'hôte")
    }

    /// Le câblage : le panneau remet SA porte à la page en ligne, et l'espace s'en sert.
    func test_wiring_thePanelHandsItsDoorToTheInlinePage_andTheSpaceUsesIt() throws {
        let panel = try Self.source("Main/Components/ComposerAddPanelView.swift")
        let sheet = try Self.source("Kernel/SourcesSheet.swift")
        XCTAssertTrue(panel.contains(".environment(\\.composerPanelDoor"), "le panneau remet la porte de l'hôte")
        XCTAssertTrue(sheet.contains("SourcesExits.through"), "l'espace ouvre la porte de l'hôte")
    }

    /// L'espace Meeshy n'a plus de sélecteur à lui, ni le bouton dossier qui le doublait.
    func test_theSpace_holdsNoSystemPicker_norItsOwnFolderButton() throws {
        let sheet = try Self.source("Kernel/SourcesSheet.swift")
        XCTAssertFalse(sheet.contains(".fileImporter("), "un second fileImporter double celui de l'hôte")
        XCTAssertFalse(sheet.contains("importingFiles"), "l'espace tient encore son propre sélecteur")
        XCTAssertFalse(sheet.contains("systemName: \"folder\""), "le bouton dossier double la porte Fichiers de l'hôte")
    }

    /// Aucune page du panneau (Kernel, espace, pages en ligne) ne monte un sélecteur système : l'hôte en tient un de chaque.
    /// Seule exception, voulue par le porteur (#26142) : le panneau DEVIENT la photothèque d'Apple, et le choix part à
    /// l'hôte par sa porte.
    func test_noPanelPage_mountsASystemPicker() throws {
        let pages = ["Kernel", "Main/Components"]
        for folder in pages {
            let url = Self.features.appendingPathComponent(folder)
            let files = try FileManager.default.contentsOfDirectory(atPath: url.path).filter { $0.hasSuffix(".swift") }
            XCTAssertFalse(files.isEmpty, folder)
            for file in files {
                let source = try String(contentsOf: url.appendingPathComponent(file), encoding: .utf8)
                XCTAssertFalse(source.contains(".fileImporter("), "\(folder)/\(file) monte un second sélecteur Fichiers")
                XCTAssertFalse(source.contains(".photosPicker("), "\(folder)/\(file) monte un second sélecteur Photos")
                guard file != Self.morph else { continue }
                XCTAssertFalse(source.contains("PhotosPicker("), "\(folder)/\(file) monte un second sélecteur Photos")
            }
        }
    }

    func test_theMorphedLibrary_isTheOnlyOne_andHandsItsChoiceToTheHost() throws {
        let morph = try Self.source("Main/Components/\(Self.morph)")
        XCTAssertEqual(morph.components(separatedBy: " PhotosPicker(selection:").count - 1, 1, "une seule photothèque dans le panneau")
        XCTAssertTrue(morph.contains("library.receive(picked)"), "le choix part à l'hôte, le panneau ne traite aucun média")
        XCTAssertFalse(morph.contains("loadTransferable"), "le panneau ne lit aucun média lui-même")
    }

    private static let morph = "ComposerLibraryMorph.swift"

    private static func offer(file: Bool) -> ComposerAttachmentOffer {
        ComposerAttachmentOffer(photoLibrary: true, recentMediaStrip: true, file: file, sources: true, contact: true,
                                poll: true, location: true, emoji: true, sticker: true)
    }

    private static var features: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features")
    }

    private static func source(_ path: String) throws -> String {
        try String(contentsOf: features.appendingPathComponent(path), encoding: .utf8)
    }
}
