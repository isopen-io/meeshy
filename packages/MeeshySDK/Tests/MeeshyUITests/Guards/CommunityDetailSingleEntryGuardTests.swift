import XCTest

/// Passe d'interface « feed » (#21859, constats feed-27 à feed-31) : sur la fiche
/// d'une communauté, chaque action n'a qu'UNE place, et l'en-tête flottant ne
/// porte plus que le Retour, en verre du kit.
final class CommunityDetailSingleEntryGuardTests: XCTestCase {

    private static var source: String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Community/CommunityDetailScreen.swift")
        let text = (try? String(contentsOf: url, encoding: .utf8)) ?? ""
        return text.components(separatedBy: "\n")
            .filter { !$0.trimmingCharacters(in: .whitespaces).hasPrefix("//") }
            .joined(separator: "\n")
    }

    private static var catalog: [String: Any] {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Sources/MeeshyUI/Resources/Localizable.xcstrings")
        guard let data = try? Data(contentsOf: url),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
        return root["strings"] as? [String: Any] ?? [:]
    }

    func test_header_hasNoOverflowMenu_settingsAndLeaveKeepTheirOnlyPlace() {
        let source = Self.source
        XCTAssertFalse(source.contains("Menu {"), "le ⋯ doublait la tuile Réglages et le bouton Quitter")
        XCTAssertFalse(source.contains("community.detail.menu."))
        XCTAssertTrue(source.contains("community.detail.action.settings"))
        XCTAssertTrue(source.contains("community.detail.leave.label"))
    }

    func test_header_hasNoInertHeart() {
        let source = Self.source
        XCTAssertFalse(source.contains("community.react.a11y"), "un cœur sans effet n'est pas un bouton")
        XCTAssertFalse(source.contains("\"heart.fill\""))
        XCTAssertNil(Self.catalog["community.react.a11y"])
    }

    func test_backButton_isTheKitGlassButton() {
        let source = Self.source
        XCTAssertTrue(source.contains("MeeshyGlassButton("))
        XCTAssertFalse(source.contains("Color.black.opacity(0.35)"), "le disque fait main est remplacé par le verre du kit")
    }

    func test_members_haveOneEntry_theStatOpensThem() {
        let source = Self.source
        XCTAssertFalse(source.contains("community.detail.action.members"), "la tuile Membres doublait la statistique")
        XCTAssertNil(Self.catalog["community.detail.action.members"])
        let stat = source.range(of: "community.detail.stats.members")
        XCTAssertNotNil(stat)
        XCTAssertTrue(source.contains("onOpenMembers?(community.id)"))
    }

    func test_emptyConversations_offerCreationToAdminsOnly_andTheTileStaysSilent() {
        let source = Self.source
        XCTAssertTrue(source.contains("onAction: viewModel.isAdmin ? { showAddChannel = true } : nil"))
        XCTAssertTrue(source.contains("viewModel.isAdmin && !viewModel.conversations.isEmpty"))
        XCTAssertTrue(source.contains("defaultValue: \"Créer une conversation\""))
    }

    func test_conversationWords_noLongerSayChannel() {
        let source = Self.source
        XCTAssertFalse(source.contains("defaultValue: \"Channels\""))
        XCTAssertFalse(source.contains("defaultValue: \"Channel\""))
        for key in ["community.detail.stats.channels", "community.detail.action.channel"] {
            let entry = Self.catalog[key] as? [String: Any]
            let en = ((entry?["localizations"] as? [String: Any])?["en"] as? [String: Any])?["stringUnit"] as? [String: Any]
            XCTAssertFalse((en?["value"] as? String ?? "").contains("Channel"), "\(key) dit encore « Channel » en anglais")
        }
    }
}
