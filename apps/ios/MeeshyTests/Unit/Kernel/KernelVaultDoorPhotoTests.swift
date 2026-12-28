import Combine
import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// Les photos du coffre qui s'ouvre (#26080) : les vrais écrans, le vrai modèle, le code tapé sur le vrai pavé. Seul le
/// serveur est joué, et retenu à chaque étape.
@MainActor
final class KernelVaultDoorPhotoTests: XCTestCase {
    private static let code = ["2", "5", "8", "0", "1", "4"]
    private static let exportKey = Data((0..<64).map { UInt8($0) })

    private struct Look {
        var suffix = ""
        var style = UIUserInterfaceStyle.light
        var size = CGSize(width: 402, height: 874)
        var type = DynamicTypeSize.large

        static let all = [Look(), Look(suffix: "-sombre", style: .dark), Look(suffix: "-petit", size: CGSize(width: 375, height: 667)),
                          Look(suffix: "-texte-geant", type: .accessibility3)]
        var isSmall: Bool { size.height < 700 }
    }

    /// Les écrans qui demandent le code.
    private enum Host: String, CaseIterable {
        case entree, reglages, feuille, dossier
    }

    private struct Scene {
        let model: KernelVaultModel
        let service: MockKernelService
        let screen: RenderedScreen
    }

    // MARK: - Chaque écran, à chaque étape

    func test_photo_entree() async throws { try await everyStage(.entree) }
    func test_photo_reglages() async throws { try await everyStage(.reglages) }
    func test_photo_feuille() async throws { try await everyStage(.feuille) }
    func test_photo_dossier() async throws { try await everyStage(.dossier) }

    private func everyStage(_ host: Host) async throws {
        try await opening(host, look: Look())
        try await wrongCode(host, look: Look())
    }

    func test_photo_looks() async throws {
        for look in Look.all.dropFirst() {
            try await opening(.entree, look: look)
            try await wrongCode(.entree, look: look)
            try await opening(.feuille, look: look)
        }
    }

    func test_photo_pause() async throws {
        for look in Look.all {
            let screen = mount(KernelLockoutView(until: Date().addingTimeInterval(3_600), failures: 3, onElapsed: {}, onDestroyRequest: {})
                .frame(maxWidth: .infinity, maxHeight: .infinity), look: look)
            try await settle()
            photograph(screen, "pause", look)
            screen.dismount()
        }
    }

    private func opening(_ host: Host, look: Look) async throws {
        let scene = try await staged(host, look: look)
        photograph(scene.screen, "\(host.rawValue)-1-ferme", look)
        if !look.isSmall, !look.type.isAccessibilitySize {
            XCTAssertTrue(scene.screen.says(KernelVaultDoor.closed.spoken), "\(host.rawValue) demande le code sans montrer le coffre")
        }
        await scene.service.hold(.unlockFinish)
        await scene.service.hold(.items)
        try await enter(on: scene.screen)
        await scene.service.untilUnlockFinishWaits()
        try await settle()
        XCTAssertEqual(scene.model.door, .checking)
        photograph(scene.screen, "\(host.rawValue)-2-verification", look)

        await scene.service.releaseUnlockFinish()
        if [.entree, .reglages].contains(host) {
            await scene.service.untilWaiting(at: .items)
            try await settle()
            XCTAssertEqual(scene.model.door, .ajar)
            photograph(scene.screen, "\(host.rawValue)-3-entrouvert", look)
            // Le dernier dossier lu, l'accueil remplace le pavé : la porte se photographie un dossier avant.
            let folders = await scene.service.waiting(at: .items)
            for _ in 1..<max(folders, 1) { await scene.service.releaseOne(.items) }
            try await settle()
            XCTAssertEqual(scene.model.door, .reading(folders - 1, of: folders))
            photograph(scene.screen, "\(host.rawValue)-4-presque-ouvert", look)
        } else {
            try await settle()
            // La feuille se ferme dès le code accepté : ce qu'on voit d'elle pendant ce geste.
            if host == .dossier { XCTAssertEqual(scene.model.door, .opening(1)) }
            photograph(scene.screen, "\(host.rawValue)-\(host == .feuille ? "3-entrouvert" : "4-ouvert")", look)
        }
        scene.screen.dismount()
        await scene.service.release(.items)
    }

    private func wrongCode(_ host: Host, look: Look) async throws {
        let scene = try await staged(host, look: look)
        await scene.service.rejectNextUnlock(with: try Self.firstFailure())
        try await enter(on: scene.screen)
        try await settle()
        XCTAssertEqual(scene.model.door, .closed)
        photograph(scene.screen, "\(host.rawValue)-5-code-faux", look)
        scene.screen.dismount()
    }

    // MARK: - La secousse d'un refus

    /// Mesurée sur l'image peinte : le coffre et le pavé partent de côté puis reviennent à leur place.
    func test_wrongCode_theVaultAndThePadShake_thenComeBack() async throws {
        for host in [Host.entree, .reglages, .dossier] {
            let sway = try await swayAfterAWrongCode(host, reduceMotion: false)

            XCTAssertGreaterThan(sway.vault, 6, "\(host.rawValue) : le coffre reste immobile")
            XCTAssertGreaterThan(sway.pad, 6, "\(host.rawValue) : le pavé reste immobile")
            XCTAssertLessThan(sway.left, 1, "\(host.rawValue) : la secousse laisse l'écran décalé")
        }
    }

    func test_wrongCode_withReducedMotion_nothingMoves() async throws {
        let sway = try await swayAfterAWrongCode(.entree, reduceMotion: true)

        XCTAssertLessThan(sway.vault, 1)
        XCTAssertLessThan(sway.pad, 1)
    }

    private struct Sway {
        var vault: CGFloat = 0
        var pad: CGFloat = 0
        /// Le décalage qui reste une fois la secousse finie.
        var left: CGFloat = 0
    }

    /// La secousse dure moins d'une seconde : un Mac lent peut n'en photographier que les passages au centre. Le même
    /// refus se rejoue alors ; un coffre immobile le reste à chaque essai.
    private func swayAfterAWrongCode(_ host: Host, reduceMotion: Bool) async throws -> Sway {
        let scene = try await staged(host, look: Look(), reduceMotion: reduceMotion)
        defer { scene.screen.dismount() }
        var sway = Sway()
        for _ in 0..<(reduceMotion ? 1 : 5) where sway.vault <= 6 || sway.pad <= 6 {
            let seen = try await swayOfOneRefusal(on: scene, host, reduceMotion: reduceMotion)
            sway = Sway(vault: max(sway.vault, seen.vault), pad: max(sway.pad, seen.pad), left: seen.left)
        }
        XCTAssertEqual(scene.model.door, .closed)
        return sway
    }

    private func swayOfOneRefusal(on scene: Scene, _ host: Host, reduceMotion: Bool) async throws -> Sway {
        await scene.service.rejectNextUnlock(with: try Self.firstFailure())
        await scene.service.holdUnlockFinish()
        let vaultRow = try XCTUnwrap(scene.screen.nodes.first { $0.label == KernelVaultDoor.closed.spoken }).frame.midY
        let titleRow = try XCTUnwrap(scene.screen.nodes.first { $0.label == KernelUnlockView.title(category: host == .dossier ? .image : nil) }).frame.midY
        try await enter(on: scene.screen)
        await scene.service.untilUnlockFinishWaits()
        // Comme la vraie passerelle : l'état relu après le refus compte déjà l'échec.
        await scene.service.serveStatus(try KernelVaultModelTests.status(failures: 1, before: 2))
        let rest = try edges(of: scene.screen, rows: [vaultRow, titleRow])
        await scene.service.releaseUnlockFinish()

        // Sur une machine lente, la secousse commence et finit plus tard : on la suit jusqu'à son retour.
        func isOver(_ sway: Sway) -> Bool { reduceMotion || (sway.vault > 1 && sway.pad > 1 && sway.left < 1) }
        var sway = Sway()
        let start = Date()
        while Date().timeIntervalSince(start) < (isOver(sway) ? 1.5 : 10) {
            let now = try edges(of: scene.screen, rows: [vaultRow, titleRow])
            let offsets = zip(now, rest).map { abs($0 - $1) }
            sway = Sway(vault: max(sway.vault, offsets[0]), pad: max(sway.pad, offsets[1]), left: offsets.max() ?? 0)
            try await Task.sleep(for: .milliseconds(8))
        }
        return sway
    }

    /// Le bord gauche de ce qui est peint sur chaque ligne, en points.
    private func edges(of screen: RenderedScreen, rows: [CGFloat]) throws -> [CGFloat] {
        let view = screen.root.window ?? screen.root
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        format.preferredRange = .standard
        let image = UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        let width = Int(view.bounds.width), band = 12
        return try rows.map { row in
            var pixels = [UInt8](repeating: 0, count: width * band)
            let context = try XCTUnwrap(CGContext(data: &pixels, width: width, height: band, bitsPerComponent: 8, bytesPerRow: width,
                                                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue))
            let strip = try XCTUnwrap(image.cgImage?.cropping(to: CGRect(x: 0, y: Int(row) - band / 2, width: width, height: band)))
            context.draw(strip, in: CGRect(x: 0, y: 0, width: width, height: band))
            let edge = (0..<width).first { x in (0..<band).contains { abs(Int(pixels[$0 * width + x]) - Int(pixels[$0 * width])) > 40 } }
            return CGFloat(try XCTUnwrap(edge, "rien de peint sur la ligne \(row)"))
        }
    }

    private static func firstFailure() throws -> KernelUnlockFailure {
        try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
        {"consecutiveFailures":1,"destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}
        """.utf8))
    }

    // MARK: - Le film de l'ouverture

    /// Le serveur joué répond avec des délais choisis pour se voir ; les gestes et les animations sont ceux de l'app.
    func test_film_ouverture() async throws {
        let look = Look()
        let scene = try await staged(.entree, look: look)
        await scene.service.hold(.unlockFinish)
        await scene.service.hold(.items)
        let start = Date()
        let service = scene.service
        let playing = Task { @MainActor in
            try await Task.sleep(for: .milliseconds(500))
            for key in Self.code {
                scene.screen.activate(labeled: key)
                try await Task.sleep(for: .milliseconds(130))
            }
            await service.untilUnlockFinishWaits()
            try await Task.sleep(for: .milliseconds(900))
            await service.releaseUnlockFinish()
            await service.untilWaiting(at: .items)
            try await Task.sleep(for: .milliseconds(450))
            for _ in KernelCategory.allCases {
                await service.releaseOne(.items)
                try await Task.sleep(for: .milliseconds(260))
            }
            await service.release(.items)
        }
        while Date().timeIntervalSince(start) < 6 {
            film(scene.screen, at: Int(Date().timeIntervalSince(start) * 1_000))
            try await Task.sleep(for: .milliseconds(20))
        }
        try await playing.value
        scene.screen.dismount()
    }

    private func film(_ screen: RenderedScreen, at milliseconds: Int) {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1.5
        let view = screen.root.window ?? screen.root
        let image = UIGraphicsImageRenderer(bounds: view.bounds, format: format).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        keep(image, named: String(format: "kernel-coffre-film-%05d", milliseconds))
    }

    // MARK: - Fabriques

    private func staged(_ host: Host, look: Look, reduceMotion: Bool = false) async throws -> Scene {
        let masterKey = KernelCrypto.randomKey()
        let service = MockKernelService(status: try KernelKeptVaultTests.status(),
                                        grant: try KernelVaultModelTests.grant(exportKey: Self.exportKey, masterKey: masterKey))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: Self.exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptService: FakeKeptGateway(), keptAvailability: KernelKeptVaultTests.availability(),
                                     account: { KernelKeptVaultTests.account })
        await model.refresh()
        if host == .dossier {
            _ = await model.unlock(code: "code-du-kernel-1")
            await service.serveCategoryGrant(try Self.folderGrant(masterKey: masterKey))
        }
        let screen = mount(try hosted(host, model: model).environment(\.meeshyForceReduceMotion, reduceMotion), look: look)
        try await settle()
        return Scene(model: model, service: service, screen: screen)
    }

    @ViewBuilder private func hosted(_ host: Host, model: KernelVaultModel) throws -> some View {
        switch host {
        case .entree:
            KernelRootView(model: model, onLeave: {})
        case .reglages:
            NavigationStack {
                KernelRootView(model: model, onLeave: {}, hostOwnsExit: true)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close")) {} } }
            }
            // La feuille des Réglages est une surface présentée : elle porte la racine du mouvement.
            .meeshyMotionRoot()
        case .feuille:
            KernelKeepSheet(batch: KernelKeepBatch(items: [], message: try KernelKeptVaultTests.parcel(), owner: nil), model: model, accounts: KernelKeptVaultTests.noAccountChange, onClose: {})
        case .dossier:
            VStack(spacing: 0) {
                KernelHomeChipsBar(selected: .images, onShow: { _ in }, onSettings: {}, servesMessages: true)
                KernelUnlockView(model: model, info: model.lockInfo, category: .image, onCancel: {})
            }
        }
    }

    private func mount(_ content: some View, look: Look) -> RenderedScreen {
        RenderedScreen(content
            .padding(.top, look.isSmall ? 20 : 0)
            .background(MeeshyColors.backgroundPrimary(isDark: look.style == .dark).ignoresSafeArea())
            .environment(\.scenePhase, .active)
            .environment(\.colorScheme, look.style == .dark ? .dark : .light)
            .preferredColorScheme(look.style == .dark ? .dark : .light)
            .dynamicTypeSize(look.type), size: look.size, hostSafeArea: !look.isSmall)
    }

    private func enter(on screen: RenderedScreen) async throws {
        for key in Self.code {
            XCTAssertTrue(screen.activate(labeled: key), "la touche \(key) ne répond pas")
            try await Task.sleep(for: .milliseconds(60))
        }
    }

    private func settle() async throws { try await Task.sleep(for: .seconds(1)) }

    private func photograph(_ screen: RenderedScreen, _ name: String, _ look: Look) {
        guard let image = screen.snapshotPNG().flatMap(UIImage.init(data:)) else { return XCTFail("photo \(name) vide") }
        keep(image, named: "kernel-coffre-\(name)\(look.suffix)-\(Bundle.main.preferredLocalizations.first ?? "fr")")
    }

    private func keep(_ image: UIImage, named name: String) {
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private static func folderGrant(masterKey: SymmetricKey) throws -> KernelSessionGrant {
        let folder = KernelCategory.image.rawValue
        let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: exportKey, category: folder)
        let wrapped = try KernelCrypto.wrapCategoryKey(KernelCrypto.randomKey(), with: wrapping, category: folder)
        return try MeeshyCoders.decoder(.api).decode(KernelSessionGrant.self, from: Data("""
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"\(folder)",
         "categories":[{"category":"\(folder)","mode":"OWN_CODE","wrappedKey":"\(wrapped)"}]}
        """.utf8))
    }
}
