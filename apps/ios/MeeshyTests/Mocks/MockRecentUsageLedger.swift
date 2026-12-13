import Foundation
@testable import Meeshy

@MainActor
final class MockRecentUsageLedger: RecentUsageLedgerProviding {
    nonisolated deinit {}
    private(set) var recorded: [RecentUsageEntry] = []
    private(set) var forgotten: [(kind: RecentUsageKind, id: String)] = []

    func record(_ entry: RecentUsageEntry) {
        recorded.append(entry)
    }

    func forget(_ kind: RecentUsageKind, id: String) {
        forgotten.append((kind, id))
    }

    func latest(_ kind: RecentUsageKind, limit: Int) -> [RecentUsageEntry] {
        Array(recorded.filter { $0.kind == kind }.reversed().prefix(limit))
    }

    func ids(_ kind: RecentUsageKind) -> [String] {
        recorded.filter { $0.kind == kind }.map(\.id)
    }

    func reset() {
        recorded = []
        forgotten = []
    }
}
