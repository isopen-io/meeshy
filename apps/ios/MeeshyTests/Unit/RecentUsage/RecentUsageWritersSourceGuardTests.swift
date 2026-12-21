import XCTest

/// **Chaque usage réel alimente le registre des récents** (#23181). Les
/// écrivains sont des appels d'une ligne posés sur les sites qui FONT l'usage ;
/// cette garde dit, site par site, que la ligne y est encore — un écrivain
/// retiré ne rougit nulle part ailleurs, le registre se vide en silence.
final class RecentUsageWritersSourceGuardTests: XCTestCase {

    private var appRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // RecentUsage
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .appendingPathComponent("Meeshy")
    }

    private static let writers: [(file: String, call: String)] = [
        ("Features/Main/ViewModels/ConversationViewModel+Send.swift", "MessageDeparture().mark(outgoing, in: conversationId)"),
        ("Features/Main/ViewModels/ConversationSocketHandler.swift", "RecentUsageLedger.shared.record(.conversation"),
        ("Features/Stories/Services/StoryPublishService.swift", "RecentUsageLedger.shared.record(.published"),
        ("MeeshyApp+Lifecycle.swift", "RecentUsageLedger.shared.purgeAll()"),
    ]

    func test_everyUsageSite_feedsTheLedger() throws {
        for writer in Self.writers {
            let text = try String(contentsOf: appRoot.appendingPathComponent(writer.file), encoding: .utf8)
            XCTAssertTrue(text.contains(writer.call), "\(writer.file) n'alimente plus le registre des récents (\(writer.call))")
        }
    }

    func test_borrowedSounds_everyPickPath_goesThroughTheRecordingDoor() throws {
        let text = try String(contentsOf: appRoot.appendingPathComponent("Features/Composer/MeeshyComposerHost+Sound.swift"), encoding: .utf8)
        XCTAssertFalse(text.contains("viewModel.addBorrowedSound("), "un son emprunté passe par BorrowedSound.add, qui le note dans les récents")
        XCTAssertEqual(text.components(separatedBy: "BorrowedSound.add(").count - 1, 2)
    }

    func test_departure_isTheOnlyPlaceAMessageMarksItsDeparture() throws {
        let text = try String(contentsOf: appRoot.appendingPathComponent("Features/Main/ViewModels/ConversationViewModel+Send.swift"), encoding: .utf8)
        XCTAssertFalse(text.contains("StreakActivityMark.marquer()"))
        XCTAssertEqual(text.components(separatedBy: "markDeparture(outgoing)").count - 1, 3)
    }

    func test_messageSend_stillFeedsTheRecentEmojiRow() throws {
        let text = try String(contentsOf: appRoot.appendingPathComponent("Features/Main/Components/UniversalComposerBar+Send.swift"), encoding: .utf8)
        XCTAssertTrue(text.contains("RecentEmojiStore.record(RecentEmojiHistory.emojis(in:"))
    }
}
