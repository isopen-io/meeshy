import XCTest
@testable import MeeshyUI

/// La feuille de réactions catégorisée (ouverte depuis le « + » des réactions
/// rapides du fil) suit le kit : verre `meeshyGlass`, mouvements par les jetons
/// de `MeeshyMotion`, les deux interrupteurs de mouvement réduit lus (#21691).
final class CategorizedEmojiPickerKitTests: XCTestCase {

    private func sheetSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Primitives/CategorizedEmojiPickerSheet.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let start = source.range(of: "public struct CategorizedEmojiPickerSheet: View {") else {
            XCTFail("CategorizedEmojiPickerSheet introuvable")
            return ""
        }
        return String(source[start.lowerBound...])
            .split(separator: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    func test_sheet_isKitGlass_withoutLocalSpring() throws {
        let sheet = try sheetSource()
        XCTAssertFalse(sheet.contains(".adaptiveGlass("))
        XCTAssertFalse(sheet.contains(".spring("))
        XCTAssertTrue(sheet.contains(".meeshyGlass(in: Rectangle(), tone: Self.glassTone(for: style))"))
    }

    /// #25193 — au ton par défaut (`deep`), le Liquid Glass se rend en sombre :
    /// la feuille claire ouverte par « Plus de réactions » montait sous un
    /// voile gris. Le style clair suit le thème, le sombre garde le verre profond.
    func test_glassTone_lightStyleFollowsTheTheme_darkStyleStaysDeep() {
        XCTAssertEqual(CategorizedEmojiPickerSheet.glassTone(for: .light), .theme)
        XCTAssertEqual(CategorizedEmojiPickerSheet.glassTone(for: .dark), .deep)
    }

    func test_sheet_readsBothReduceMotionSwitches() throws {
        let sheet = try sheetSource()
        XCTAssertTrue(sheet.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
        XCTAssertTrue(sheet.contains("meeshyWithMotion(.morph, reduceMotion: reduceMotion)"))
    }

    func test_sheet_keepsItsTitleTabsAndGrid() throws {
        let sheet = try sheetSource()
        XCTAssertTrue(sheet.contains("emoji.picker.title"))
        XCTAssertTrue(sheet.contains("categoryTabs"))
        XCTAssertTrue(sheet.contains("onReact?(emoji)"))
    }

    /// La grille du clavier est devenue l'onglet Emoji du tiroir de toutes les
    /// barres (#22112) : elle lit les deux interrupteurs de mouvement réduit,
    /// ses emojis suivent Dynamic Type, et l'hôte peut retirer son fond.
    private func panelSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Primitives/EmojiKeyboardPanel.swift")
        let source = try String(contentsOf: url, encoding: .utf8)
        guard let start = source.range(of: "public struct EmojiKeyboardPanel: View {") else {
            XCTFail("EmojiKeyboardPanel introuvable")
            return ""
        }
        return String(source[start.lowerBound...])
    }

    func test_keyboardPanel_readsReduceMotion_withoutLocalSpring() throws {
        let panel = try panelSource()
        XCTAssertFalse(panel.contains(".spring("))
        XCTAssertTrue(panel.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    func test_keyboardPanel_emojiSizeFollowsDynamicType() throws {
        let panel = try panelSource()
        XCTAssertFalse(panel.contains(".font(.system(size: MeeshyFont.displaySize))"))
        XCTAssertTrue(panel.contains("@ScaledMetric"))
    }

    func test_keyboardPanel_hostCanDropItsBackground() throws {
        let panel = try panelSource()
        XCTAssertTrue(panel.contains("showsBackground: Bool = true"))
    }
}
