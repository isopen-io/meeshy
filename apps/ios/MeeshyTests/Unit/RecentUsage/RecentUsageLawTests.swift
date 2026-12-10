import XCTest
@testable import Meeshy

/// La loi du registre des récents (#23181) : tête, dédoublonnage, plafond par genre.
final class RecentUsageLawTests: XCTestCase {

    private func entry(_ kind: RecentUsageKind, _ id: String, at seconds: TimeInterval = 0) -> RecentUsageEntry {
        RecentUsageEntry(kind: kind, id: id, usedAt: Date(timeIntervalSince1970: seconds))
    }

    func test_recording_newEntry_goesToTheHead() {
        let ledger = RecentUsageLaw.recording(entry(.image, "a"), into: [:])
        let next = RecentUsageLaw.recording(entry(.image, "b"), into: ledger)

        XCTAssertEqual(RecentUsageLaw.latest(.image, limit: 10, in: next).map(\.id), ["b", "a"])
    }

    func test_recording_reusedEntry_movesUpWithoutDuplicate() {
        let ledger = [entry(.sticker, "a"), entry(.sticker, "b"), entry(.sticker, "c")]
            .reduce(into: RecentUsageLaw.Ledger()) { $0 = RecentUsageLaw.recording($1, into: $0) }
        let next = RecentUsageLaw.recording(entry(.sticker, "a", at: 9), into: ledger)

        let kept = RecentUsageLaw.latest(.sticker, limit: 10, in: next)
        XCTAssertEqual(kept.map(\.id), ["a", "c", "b"])
        XCTAssertEqual(kept.first?.usedAt, Date(timeIntervalSince1970: 9))
    }

    func test_recording_beyondCapacity_dropsTheOldest() {
        let ledger = (0..<5).reduce(into: RecentUsageLaw.Ledger()) {
            $0 = RecentUsageLaw.recording(entry(.emoji, "e\($1)"), into: $0, capacity: 3)
        }

        XCTAssertEqual(RecentUsageLaw.latest(.emoji, limit: 10, in: ledger).map(\.id), ["e4", "e3", "e2"])
    }

    func test_recording_capacityIsPerKind_otherKindsUntouched() {
        let seeded = RecentUsageLaw.recording(entry(.conversation, "c1"), into: [:], capacity: 2)
        let flooded = (0..<5).reduce(into: seeded) {
            $0 = RecentUsageLaw.recording(entry(.liked, "p\($1)"), into: $0, capacity: 2)
        }

        XCTAssertEqual(RecentUsageLaw.latest(.conversation, limit: 10, in: flooded).map(\.id), ["c1"])
        XCTAssertEqual(RecentUsageLaw.latest(.liked, limit: 10, in: flooded).count, 2)
    }

    func test_recording_emptyId_isIgnored() {
        XCTAssertTrue(RecentUsageLaw.recording(entry(.video, ""), into: [:]).isEmpty)
    }

    func test_forgetting_removesOnlyThatEntry() {
        let ledger = [entry(.liked, "a"), entry(.liked, "b")]
            .reduce(into: RecentUsageLaw.Ledger()) { $0 = RecentUsageLaw.recording($1, into: $0) }

        let next = RecentUsageLaw.forgetting(.liked, id: "a", in: ledger)

        XCTAssertEqual(RecentUsageLaw.latest(.liked, limit: 10, in: next).map(\.id), ["b"])
    }

    func test_latest_limit_returnsTheNMostRecent() {
        let ledger = ["a", "b", "c"].reduce(into: RecentUsageLaw.Ledger()) {
            $0 = RecentUsageLaw.recording(entry(.sound, $1), into: $0)
        }

        XCTAssertEqual(RecentUsageLaw.latest(.sound, limit: 2, in: ledger).map(\.id), ["c", "b"])
        XCTAssertTrue(RecentUsageLaw.latest(.sound, limit: -1, in: ledger).isEmpty)
    }
}
