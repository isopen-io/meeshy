import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos des écrans du mode Sang (#25874), sur des personnes inventées et sans réseau. Le fichier ne nomme que ce
/// qui existe avant comme après la passe : joué sur les deux arbres, il rend les captures avant et après de la PR.
@MainActor
final class SangScreensPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)

    private func attach(_ image: UIImage, named name: String) {
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width * image.size.height, 0)
    }

    private func photograph<Content: View>(_ content: Content, named name: String, style: UIUserInterfaceStyle) throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = style == .dark ? .dark : .light
        defer { theme.mode = before }
        let window = UIWindow(windowScene: scene)
        window.frame = CGRect(origin: .zero, size: Self.screen)
        window.overrideUserInterfaceStyle = style
        let host = UIHostingController(rootView: content)
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        attach(image, named: name)
    }

    /// Monte l'écran, touche le contrôle qui annonce `label`, puis photographie ce qui en résulte.
    private func photograph<Content: View>(_ content: Content, afterTapping label: String, named name: String) throws {
        let screen = RenderedScreen(content)
        defer { screen.dismount() }
        XCTAssertTrue(screen.activate(labeled: label), "« \(label) » introuvable sur \(name)")
        RunLoop.main.run(until: Date().addingTimeInterval(2))
        let data = try XCTUnwrap(screen.snapshotPNG())
        attach(try XCTUnwrap(UIImage(data: data)), named: name)
    }

    private func page<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            content()
            Spacer(minLength: 0)
        }
        .padding(MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xxl)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Color(uiColor: .systemBackground))
    }

    // MARK: - Ce qui est photographié

    private func fallBanner() -> some View {
        page { OwnFallBanner(answer: { false }) }
    }

    private func batteryAsk() -> some View {
        let asker = BatteryAsker(id: "awa", username: "awa", displayName: "Awa Diallo")
        return BatteryAskSheet(ask: BatteryAsked(askId: "demande", askedAt: Date(), asker: asker),
                               answer: { _ in .failed }, close: {})
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color(uiColor: .systemBackground))
    }

    private func batteryPulls() -> some View {
        let inbox = BatteryPullInbox()
        inbox.hold(BatteryPullRequested(requestedAt: Date(),
                                        requestedBy: BatteryPullRequester(id: "awa", displayName: "Awa Diallo", circle: .blood)))
        return page { BatteryPullRequestsCard(inbox: inbox, send: { _ in false }) }
    }

    private func bringRing() -> some View {
        let ring = BringRing(bringId: "bring", fromUserId: "awa", toUserId: "moi", sentAt: "", expiresAt: "")
        return BringRingView(incoming: BringIncoming(ring: ring, name: "Awa Diallo", avatarURL: nil,
                                                     deadline: Date().addingTimeInterval(120)),
                             onStop: {})
    }

    private func kernelKind() -> some View {
        KernelSetupKindChoice(kind: .alphanumeric, choose: { _ in }, onContinue: {})
            .padding(.top, MeeshySpacing.xxl)
            .background(Color(uiColor: .systemBackground))
    }

    /// Un coffre sans session ni réseau : lire un élément y échoue, comme après un verrouillage.
    private func lockedVault() throws -> KernelVaultModel {
        KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)), opaque: nil)
    }

    private func kernelViewer() throws -> some View {
        let row = try KernelVaultModelTests.entry(id: "document").row
        let manifest = KernelManifest(name: "vacances.jpg", mimeType: "image/jpeg", plainSize: 2_400_000)
        return KernelViewerView(model: try lockedVault(), entry: KernelEntry(id: "document", row: row, manifest: manifest))
    }

    private func kernelSetup() throws -> some View {
        let model = try lockedVault()
        model.setupFlow.start()
        return KernelSetupView(model: model, onClose: {})
            .padding(.top, MeeshySpacing.xxl)
            .background(Color(uiColor: .systemBackground))
    }

    private func kernelTiles() throws -> some View {
        let row = try KernelVaultModelTests.entry(id: "video").row
        let entries = [7_000, 42_000, 185_000].map { duration in
            KernelEntry(id: "video-\(duration)", row: row,
                        manifest: KernelManifest(name: "video.mov", mimeType: "video/quicktime", plainSize: 10,
                                                 durationMs: duration))
        }
        return page {
            KernelSettingsEntry()
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(entries) { KernelSealedTile(entry: $0) }
            }
        }
    }

    // MARK: - Au repos, en clair et en sombre

    func test_chute() throws {
        try photograph(fallBanner(), named: "sang-chute-clair", style: .light)
        try photograph(fallBanner(), named: "sang-chute-sombre", style: .dark)
    }

    func test_sonnerie() throws {
        try photograph(bringRing(), named: "sang-sonnerie-clair", style: .light)
        try photograph(bringRing(), named: "sang-sonnerie-sombre", style: .dark)
    }

    func test_kernel_typeDeCode() throws {
        try photograph(kernelKind(), named: "sang-kernel-code-clair", style: .light)
        try photograph(kernelKind(), named: "sang-kernel-code-sombre", style: .dark)
    }

    func test_kernel_entreeEtTuiles() throws {
        try photograph(try kernelTiles(), named: "sang-kernel-tuiles-clair", style: .light)
        try photograph(try kernelTiles(), named: "sang-kernel-tuiles-sombre", style: .dark)
    }

    func test_kernel_lectureEchouee() throws {
        try photograph(try kernelViewer(), named: "sang-kernel-echec-clair", style: .light)
        try photograph(try kernelViewer(), named: "sang-kernel-echec-sombre", style: .dark)
    }

    // MARK: - Ce que répond un geste

    func test_chute_echecDeLaReponse() throws {
        try photograph(fallBanner(), afterTapping: FallDetectionWording.imOk, named: "sang-chute-echec")
    }

    func test_batterie_echecDeLaReponse() throws {
        try photograph(batteryAsk(), afterTapping: BatteryAskWording.answerLabel(.yes), named: "sang-batterie-echec")
    }

    func test_batterieDemandee_echecDeLEnvoi() throws {
        try photograph(batteryPulls(), afterTapping: BatteryPullWording.send, named: "sang-batterie-envoi-echec")
    }

    func test_kernel_explication() throws {
        try photograph(try kernelSetup(), afterTapping: KernelSetupCopy.info, named: "sang-kernel-explication")
    }
}
