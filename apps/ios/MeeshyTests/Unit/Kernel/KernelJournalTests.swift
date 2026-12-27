import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #24492 — chaque ligne du journal nomme son événement, dit son issue à VoiceOver et montre un appareil lisible.
@MainActor
final class KernelJournalTests: XCTestCase {

    /// Tout ce que la passerelle écrit dans le journal. `kernel-journal-ios-parity.test.ts`, chez elle, compare les deux listes.
    private static let kinds = ["KERNEL_CREATED", "KERNEL_UNLOCKED", "KERNEL_UNLOCK_FAILED", "KERNEL_UNLOCK_INTERRUPTED",
                                "KERNEL_INTERRUPTED_NOTICE", "KERNEL_LOCKED", "KERNEL_CODE_CHANGED", "KERNEL_CATEGORY_CODE_CHANGED",
                                "KERNEL_DEPOSIT_SETTING_CHANGED", "KERNEL_DESTROY_PASSWORD_BLOCKED", "KERNEL_DESTROYED", "KERNEL_DESTROYED_BY_OWNER"]

    private func row(_ kind: String?, success: Bool = true, device: String? = nil) throws -> KernelAttemptRow {
        let fields = [kind.map { "\"kind\":\"\($0)\"" }, device.map { "\"device\":\"\($0)\"" }, "\"success\":\(success)",
                      "\"at\":\"2026-12-25T10:00:00.000Z\"", "\"location\":\"Douala\""].compactMap { $0 }
        return try MeeshyCoders.decoder(.api).decode(KernelAttemptRow.self, from: Data("{\(fields.joined(separator: ","))}".utf8))
    }

    func test_everyKindTheGatewayWrites_hasItsOwnName() throws {
        let events = Self.kinds.compactMap(KernelJournalEvent.init(kind:))
        XCTAssertEqual(events.count, Self.kinds.count)
        XCTAssertFalse(events.contains(.unknown))
        XCTAssertEqual(Set(events.map(\.title)).count, Self.kinds.count, "deux événements ne portent pas le même nom")
    }

    func test_theOutcome_isSaid_exceptWhereNothingSucceededNorFailed() throws {
        let opened = KernelJournalLine(try row("KERNEL_UNLOCKED"))
        let failed = KernelJournalLine(try row("KERNEL_UNLOCK_FAILED", success: false))
        XCTAssertNotNil(opened.outcome)
        XCTAssertNotNil(failed.outcome)
        XCTAssertNotEqual(opened.outcome, failed.outcome)
        for kind in ["KERNEL_LOCKED", "KERNEL_DESTROYED", "KERNEL_INTERRUPTED_NOTICE"] {
            XCTAssertNil(KernelJournalLine(try row(kind, success: false)).outcome, "\(kind) : ni réussite ni échec")
        }
    }

    /// #26548 — un avis envoyé n'est pas une ouverture réussie ; un réglage changé réussit comme un code changé.
    func test_theNoticeAndTheAddSetting_haveTheirSymbolAndTheirOutcome() throws {
        let notice = KernelJournalLine(try row("KERNEL_INTERRUPTED_NOTICE"))
        XCTAssertEqual(notice.symbol, "envelope.circle.fill")
        XCTAssertNil(notice.succeeded)

        let setting = KernelJournalLine(try row("KERNEL_DEPOSIT_SETTING_CHANGED"))
        let code = KernelJournalLine(try row("KERNEL_CODE_CHANGED"))
        XCTAssertEqual(setting.symbol, code.symbol)
        XCTAssertEqual(setting.outcome, code.outcome)
    }

    /// Un type d'une passerelle plus récente se dit d'un mot neutre, sans issue devinée.
    func test_anUnknownKind_isNeutral() throws {
        let line = KernelJournalLine(try row("KERNEL_AUTRE"))
        XCTAssertEqual(line.title, KernelJournalEvent.unknown.title)
        XCTAssertNil(line.outcome)
    }

    /// Une passerelle plus ancienne ne nomme rien : la ligne d'avant reste, avec son issue.
    func test_withoutAKind_theLineKeepsItsDateAndItsOutcome() throws {
        let line = KernelJournalLine(try row(nil, success: false))
        XCTAssertNil(line.title)
        XCTAssertNotNil(line.outcome)
    }

    func test_theDevice_isReadable() throws {
        let labels = ["Meeshy/842 CFNetwork/3826.500 Darwin/25.1.0": "Meeshy · iOS",
                      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/604.1": "Safari · iPhone",
                      "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36": "Chrome · Android",
                      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36 Edg/130.0": "Edge · Mac",
                      "okhttp/4.12.0": "Android"]
        for (agent, label) in labels { XCTAssertEqual(KernelJournalDevice.label(for: agent), label) }
        XCTAssertEqual(KernelJournalDevice.label(for: "inconnu"), "inconnu")
        XCTAssertEqual(KernelJournalLine(try row("KERNEL_UNLOCKED", device: "okhttp/4.12.0")).place, "Douala · Android")
    }

    /// La passerelle sert le modèle, le système et l'app : rien n'en est retiré.
    func test_theServedDevice_isShownWhole() throws {
        for served in ["iPhone 14 Pro · iOS 18.2 · Meeshy 3.4", "iPhone15,2 · iOS 18.2", "Pixel 8 · Android 15 · Meeshy 3.4", "Apple Macintosh · Mac OS 10.15.7 · Chrome 130.0", "Windows 10"] {
            XCTAssertEqual(KernelJournalDevice.label(for: served), served)
            XCTAssertEqual(KernelJournalLine(try row("KERNEL_UNLOCKED", device: served)).place, "Douala · \(served)")
        }
    }

    /// Au plus grand texte, un appareil au nom long se lit en entier : la ligne grandit avec lui au lieu de le couper.
    func test_aLongDevice_isNeverCut_atTheLargestText() throws {
        let long = "Samsung Galaxy Tab S10 Ultra 5G Enterprise Edition · Android 16 · Meeshy 3.4.12"
        func height(_ device: String) throws -> CGFloat {
            let attempt = try row("KERNEL_UNLOCKED", device: device)
            let line = KernelJournalRow(line: KernelJournalLine(attempt), at: attempt.at).dynamicTypeSize(.accessibility5)
            return UIHostingController(rootView: line).sizeThatFits(in: CGSize(width: 320, height: 5_000)).height
        }
        XCTAssertGreaterThan(try height("\(long) · \(long)"), try height(long))
    }

    /// VoiceOver lit la ligne d'un bloc, l'appareil compris.
    func test_theServedDevice_isReadByVoiceOver() throws {
        let served = "iPhone 14 Pro · iOS 18.2 · Meeshy 3.4"
        let attempt = try row("KERNEL_UNLOCKED", device: served)
        let screen = RenderedScreen(KernelJournalRow(line: KernelJournalLine(attempt), at: attempt.at))
        defer { screen.dismount() }

        XCTAssertTrue(screen.labels.contains { $0.contains(KernelJournalEvent.opened.title) && $0.contains(served) }, "\(screen.labels)")
    }

    /// L'app nomme tout : elle demande tout le journal.
    func test_theJournal_isAskedWhole() {
        XCTAssertEqual(KernelService.wholeJournal, [URLQueryItem(name: "all", value: "1")])
    }
}
