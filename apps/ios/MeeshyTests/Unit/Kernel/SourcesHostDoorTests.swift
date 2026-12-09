import XCTest
@testable import Meeshy

/// #23118 — un seul sélecteur système par hôte : les portes « Parcourir les fichiers » de l'espace Meeshy (blocs vides,
/// invite de recherche) passent par la porte de l'hôte (`wiring.door`), jamais par un `fileImporter` à elles.
@MainActor
final class SourcesHostDoorTests: XCTestCase {

    func test_browseFiles_opensTheHostDoorOfTheMeeshyTab() {
        var opened: [ComposerDrawerTab] = []
        let exits = SourcesExits.through { opened.append($0) }
        exits.browseFiles()
        XCTAssertEqual(opened, [.meeshy])
    }

    func test_browseFiles_eachTouchOpensTheDoorOnce() {
        var opened = 0
        let exits = SourcesExits.through { _ in opened += 1 }
        exits.browseFiles()
        exits.browseFiles()
        XCTAssertEqual(opened, 2)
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
                XCTAssertFalse(source.contains("PhotosPicker("), "\(folder)/\(file) monte un second sélecteur Photos")
            }
        }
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
