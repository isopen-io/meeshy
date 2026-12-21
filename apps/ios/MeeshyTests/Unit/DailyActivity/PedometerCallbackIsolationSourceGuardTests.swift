import XCTest

/// CoreMotion rappelle `queryPedometerData` sur sa propre file. Une fermeture écrite dans un type `@MainActor`
/// hérite de son isolation, et Swift 6 vérifie cette isolation à l'appel : l'app s'arrête (`dispatch_assert_queue`)
/// dès que l'accord des pas est donné. Le rappel doit donc être `@Sendable`, donc non isolé.
final class PedometerCallbackIsolationSourceGuardTests: XCTestCase {

    private func reporterSource() throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/DailyActivity/DailyActivityReporter.swift")
        return try String(contentsOf: url, encoding: .utf8)
    }

    func test_pedometerQuery_callbackIsSendable_soCoreMotionsQueueNeverTrapsOnMainActorIsolation() throws {
        let source = try reporterSource()
        let calls = source.components(separatedBy: "queryPedometerData(").dropFirst()
        XCTAssertFalse(calls.isEmpty, "le podomètre n'est plus lu par queryPedometerData : relire cette garde")
        for call in calls {
            let head = call.prefix(while: { $0 != "\n" })
            XCTAssertTrue(head.contains("{ @Sendable"), "rappel CoreMotion non @Sendable : \(head)")
        }
    }
}
