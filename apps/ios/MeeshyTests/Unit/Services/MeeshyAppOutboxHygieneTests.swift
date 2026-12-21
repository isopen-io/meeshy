import XCTest
@testable import Meeshy

/// P1/P2 — regression coverage for dead/silent-failure patterns inside
/// `MeeshyApp.swift`'s cold-start `.task` block. They live in inline closures
/// (`OfflineQueue.setRetrySend`, the outbox-recovery `Task.detached`) that
/// cannot be independently invoked from a unit test host — same constraint as
/// `MeeshyAppLogoutTests`/`MeeshyAppMagicLinkGuardTests`, so this pins the fix
/// via source inspection.
@MainActor
final class MeeshyAppOutboxHygieneTests: XCTestCase {

    private func meeshyAppSource() throws -> String {
        try AppSourceGuard.unit("Meeshy/MeeshyApp.swift")
    }

    /// Le corps d'une fermeture de démarrage : de l'appel jusqu'à la première
    /// ligne `}` qui a l'indentation de la ligne portant l'appel.
    private func closureBody(after needle: String, in source: String) -> String? {
        guard let start = source.range(of: needle) else { return nil }
        let lineStart = source[..<start.lowerBound].lastIndex(of: "\n").map { source.index(after: $0) } ?? source.startIndex
        let indent = String(source[lineStart...].prefix { $0 == " " })
        guard let end = source.range(of: "\n\(indent)}\n", range: start.upperBound..<source.endIndex) else { return nil }
        return String(source[start.upperBound..<end.lowerBound])
    }

    /// Le démarrage à froid est le seul moment où une grâce de dix minutes tuée avec
    /// l'application se rattrape (#16129).
    func test_coldStart_sweepsOrphanPendingCopies() throws {
        let launch = try meeshyAppSource()
        XCTAssertTrue(launch.contains("sweepOrphanPendingCopies(session: bootSession)"))
        XCTAssertTrue(launch.contains("PendingCopySweep.sweepAtColdStart("))
    }

    // MARK: - Le rejeu des réglages a quitté ce fichier (#24933)

    // Quatre témoins vivaient ici : ils épinglaient la liste de codes 4xx
    // terminaux que la fermeture `SettingsActionQueue.setFlushHandler` tenait à
    // la main (400/404/413/422 terminaux, 429 rejouable, 403 terminal).
    //
    // Cette fermeture est partie avec la file qu'elle servait : une édition de
    // profil hors ligne entre maintenant dans l'`OfflineQueue`, et c'est
    // `OutboxFlusher.isPermanentServerRejection` qui tranche — sur un ensemble
    // STRICTEMENT plus large que la liste d'ici ({400, 403, 404, 410, 413, 415,
    // 422} plus `.forbidden`, 429 toujours exclu), en UN site, pour tous les
    // genres. Les quatre propriétés tiennent donc a fortiori, et les garder ici
    // ferait deux déclarations de la même règle — ce que ce lot a précisément
    // retiré.

    // MARK: - OfflineQueue retry-send handler (P0 outbox-01 — location dropped)

    private func retrySendHandlerBody(from source: String) -> String? {
        closureBody(after: "await OfflineQueue.shared.setRetrySend", in: source)
    }

    func test_setRetrySendBody_includesLocationField() throws {
        let source = try meeshyAppSource()
        guard let body = retrySendHandlerBody(from: source) else {
            XCTFail("Could not locate OfflineQueue.setRetrySend body in the MeeshyApp unit")
            return
        }
        XCTAssertTrue(
            body.contains("location: item.location"),
            "The hot-path retry handler must forward `item.location` into SendMessageRequest — " +
            "otherwise a queued text message with a shared place is replayed without it (silent data loss)."
        )
    }

    // MARK: - Outbox-flusher boot recovery (P2 — silent try? swallow)

    func test_outboxFlusherBootRecovery_doesNotUseSilentTryOptional() throws {
        let source = try meeshyAppSource()
        guard let anchorRange = source.range(of: "let flusher = OutboxFlusher(") else {
            XCTFail("Could not locate the outbox-flusher construction site in the MeeshyApp unit")
            return
        }
        // Look at the ~400 characters immediately preceding the flusher
        // construction — that is where bootRecovery() is called just before it.
        let precedingStart = source.index(anchorRange.lowerBound, offsetBy: -400, limitedBy: source.startIndex) ?? source.startIndex
        let preceding = String(source[precedingStart..<anchorRange.lowerBound])
        XCTAssertFalse(
            preceding.contains("try? await OfflineQueue.shared.bootRecovery()"),
            "A failed bootRecovery() here must not be silently swallowed — crash-orphaned .inflight " +
            "outbox rows would stay invisible to flush() for the rest of this cold start with no trace."
        )
        XCTAssertTrue(
            preceding.contains("do {") && preceding.contains("try await OfflineQueue.shared.bootRecovery()") && preceding.contains("} catch {"),
            "bootRecovery() must be wrapped in do/catch with a log on failure."
        )
    }
}
