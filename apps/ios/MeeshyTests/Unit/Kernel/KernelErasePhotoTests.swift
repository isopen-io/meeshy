import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// Les photos de #26091 : la pause avant et après le seuil, l'écran du mot de passe et ses refus. Les vrais écrans ;
/// seul le serveur est joué. Sur la pause, elles prouvent aussi l'absence de la proposition avant le seuil.
@MainActor
final class KernelErasePhotoTests: XCTestCase {
    private struct Look {
        var suffix = ""
        var style = UIUserInterfaceStyle.light
        var size = CGSize(width: 402, height: 874)
        var type = DynamicTypeSize.large

        static let all = [Look(), Look(suffix: "-sombre", style: .dark), Look(suffix: "-petit", size: CGSize(width: 375, height: 667)),
                          Look(suffix: "-texte-geant", type: .accessibility3)]
    }

    private static let proposal = String(localized: "kernel.pause.notMe")

    func test_pause_beforeTheThreshold_offersNothingToErase() async throws {
        for look in Look.all {
            let screen = pause(failures: 3, look: look)
            try await settle()
            XCTAssertFalse(screen.activate(labeled: Self.proposal, borne: 0.3))
            photograph(screen, "pause-3-echecs", look)
            screen.dismount()
        }
    }

    func test_pause_fromTheThreshold_offersToErase() async throws {
        for look in Look.all {
            var asked = 0
            let screen = pause(failures: 5, look: look) { asked += 1 }
            try await settle()
            photograph(screen, "pause-5-echecs", look)
            XCTAssertTrue(screen.activate(labeled: Self.proposal))
            XCTAssertEqual(asked, 1)
            screen.dismount()
        }
    }

    func test_password_andItsRefusals() async throws {
        for look in Look.all {
            try await password("mot-de-passe", refusal: nil, hasPassword: true, look: look)
            try await password("mot-de-passe-faux", refusal: .invalidPassword, hasPassword: true, look: look)
            try await password("trop-d-essais", refusal: .tooManyPasswordAttempts(retryAfter: 1_800), hasPassword: true, look: look)
            try await password("sans-mot-de-passe", refusal: nil, hasPassword: false, look: look)
        }
    }

    /// Depuis les réglages, la même fenêtre d'effacement (#26100) : la ligne, puis la fenêtre.
    func test_settings_theDestroyRowOpensTheSameWindow() async throws {
        for look in Look.all {
            let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3),
                                            grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
            let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
            let screen = mount(NavigationStack { KernelSettingsView(model: model, accountHasPassword: { true }) }, look: look)
            defer { screen.dismount() }
            try await settle()
            let window = try XCTUnwrap(screen.root.window)
            Self.scrolls(in: window).forEach { $0.setContentOffset(CGPoint(x: 0, y: max(0, $0.contentSize.height - $0.bounds.height + $0.adjustedContentInset.bottom)), animated: false) }
            try await settle()
            photograph(screen, "reglages-1-ligne", look)

            XCTAssertTrue(screen.activate(labeled: String(localized: "kernel.settings.destroyAll")), look.suffix)
            try await Task.sleep(for: .milliseconds(1_200))

            XCTAssertNotNil(screen.root.window?.rootViewController?.presentedViewController, look.suffix)
            XCTAssertEqual(KernelEraseTests.fields(in: window).count, 2, "\(look.suffix) : le mot et le mot de passe")
            XCTAssertTrue(screen.says(String(localized: "kernel.destroy.confirm")), look.suffix)
            photograph(screen, "reglages-2-fenetre", look)
        }
    }

    private static func scrolls(in view: UIView) -> [UIScrollView] {
        ((view as? UIScrollView).map { [$0] } ?? []) + view.subviews.flatMap { scrolls(in: $0) }
    }

    private func password(_ name: String, refusal: KernelServiceError?, hasPassword: Bool, look: Look) async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 5, before: 2),
                                        grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
        await service.refuseErase(with: refusal)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
        let screen = mount(KernelDestroyConfirmView(model: model, accountHasPassword: { hasPassword }), look: look)
        try await settle()
        if refusal != nil {
            let fields = KernelEraseTests.fields(in: screen.root.window ?? screen.root)
            XCTAssertEqual(fields.count, 2)
            for (field, text) in zip(fields, [String(localized: "kernel.destroy.word"), "un-mot-de-passe-faux"]) {
                field.becomeFirstResponder()
                field.insertText(text)
            }
            fields.last?.resignFirstResponder()
            try await settle()
            XCTAssertTrue(screen.activate(labeled: String(localized: "kernel.destroy.confirm")))
            try await settle()
            let sent = await service.erasePasswords
            XCTAssertEqual(sent, ["un-mot-de-passe-faux"])
        }
        photograph(screen, name, look)
        screen.dismount()
    }

    private func pause(failures: Int, look: Look, onDestroy: @escaping () -> Void = {}) -> RenderedScreen {
        mount(KernelLockoutView(until: Date().addingTimeInterval(KernelAttemptPolicy.outcome(afterFailures: failures).lockFor), failures: failures, onElapsed: {}, onDestroyRequest: onDestroy)
            .frame(maxWidth: .infinity, maxHeight: .infinity), look: look)
    }

    private func mount(_ content: some View, look: Look) -> RenderedScreen {
        RenderedScreen(content
            .background(MeeshyColors.backgroundPrimary(isDark: look.style == .dark).ignoresSafeArea())
            .environment(\.scenePhase, .active)
            .environment(\.colorScheme, look.style == .dark ? .dark : .light)
            .preferredColorScheme(look.style == .dark ? .dark : .light)
            .dynamicTypeSize(look.type), size: look.size, hostSafeArea: look.size.height > 700)
    }

    private func settle() async throws { try await Task.sleep(for: .milliseconds(700)) }

    private func photograph(_ screen: RenderedScreen, _ name: String, _ look: Look) {
        guard let image = screen.snapshotPNG().flatMap(UIImage.init(data:)) else { return XCTFail("photo \(name) vide") }
        let attachment = XCTAttachment(image: image)
        attachment.name = "kernel-effacer-\(name)\(look.suffix)-\(Bundle.main.preferredLocalizations.first ?? "fr")"
        attachment.lifetime = .keepAlways
        add(attachment)
    }
}
