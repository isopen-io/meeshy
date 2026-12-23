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

    /// Le mot ET le mot de passe : tant qu'il en manque un, le bouton ne fait rien.
    func test_confirm_withoutTheWordOrThePassword_sendsNothing() async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3),
                                        grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
        let screen = mount(KernelDestroyConfirmView(model: model, accountHasPassword: { true }), look: Look())
        defer { screen.dismount() }
        try await settle()
        let confirm = String(localized: "kernel.destroy.confirm")

        screen.activate(labeled: confirm)
        try await settle()
        var sent = await service.erasePasswords
        XCTAssertEqual(sent, [], "champs vides")

        let password = try XCTUnwrap(Self.fields(in: screen.root.window ?? screen.root).last)
        password.becomeFirstResponder()
        password.insertText("mot-de-passe-du-compte")
        password.resignFirstResponder()
        try await settle()
        screen.activate(labeled: confirm)
        try await settle()
        sent = await service.erasePasswords
        XCTAssertEqual(sent, [], "le mot à taper manque")
    }

    private func password(_ name: String, refusal: KernelServiceError?, hasPassword: Bool, look: Look) async throws {
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 5, before: 2),
                                        grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
        await service.refuseErase(with: refusal)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
        let screen = mount(KernelDestroyConfirmView(model: model, accountHasPassword: { hasPassword }), look: look)
        try await settle()
        if refusal != nil {
            let fields = Self.fields(in: screen.root.window ?? screen.root)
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

    /// Les champs, de haut en bas.
    private static func fields(in view: UIView) -> [UITextField] {
        let own = (view as? UITextField).map { [$0] } ?? []
        return (own + view.subviews.flatMap { fields(in: $0) })
            .sorted { $0.convert($0.bounds, to: nil).minY < $1.convert($1.bounds, to: nil).minY }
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
