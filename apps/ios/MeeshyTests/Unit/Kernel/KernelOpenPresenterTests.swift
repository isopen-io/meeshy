import MeeshySDK
import MeeshyUI
import SwiftUI
import XCTest
@testable import Meeshy

/// Le Kernel ouvert depuis le toast passe devant la story : elle attend, au lieu de finir dessous et de le refermer (#26059).
@MainActor
final class KernelOpenPresenterTests: XCTestCase {

    private final class Refusing: UIViewController {
        override func present(_ controller: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {}
    }

    private func window(_ root: UIViewController) throws -> UIWindow {
        let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
        let window = UIWindow(windowScene: scene)
        window.rootViewController = root
        window.makeKeyAndVisible()
        return window
    }

    private func wait(until condition: () -> Bool) async throws {
        for _ in 0..<100 where !condition() { try await Task.sleep(for: .milliseconds(30)) }
    }

    func test_open_holdsPlayback_untilClosed() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        sut.open { Text(verbatim: "Kernel") }
        XCTAssertTrue(interruption.isActive, "la story se fige dès que le Kernel passe devant")
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }

        sut.close()
        try await wait { !interruption.isActive }
        XCTAssertFalse(interruption.isActive, "la story repart une fois le Kernel refermé")
    }

    /// Un glissé vers le bas ne passe pas par « Fermer ».
    func test_dismissedWithoutClose_releasesPlayback() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })
        sut.open { Text(verbatim: "Kernel") }
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }

        root.dismiss(animated: false)
        try await wait { !interruption.isActive }

        XCTAssertFalse(interruption.isActive)
    }

    /// Réglages ou visionneuse ouverts par-dessus : « Fermer » emporte tout, le Kernel compris.
    func test_close_withAScreenOnTop_closesTheKernelToo() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })
        sut.open { Text(verbatim: "Kernel") }
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }
        let kernel = try XCTUnwrap(root.presentedViewController), cover = UIViewController()
        kernel.present(cover, animated: false)
        try await wait { cover.viewIfLoaded?.window != nil && !cover.isBeingPresented }

        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }

        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    /// Deux touchers sur « Fermer » : le second ne ferme pas la fiche posée dessous.
    func test_closingTwice_leavesTheScreenBelow() async throws {
        let root = UIViewController(), below = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        root.present(below, animated: false)
        try await wait { below.viewIfLoaded?.window != nil && !below.isBeingPresented }
        let sut = KernelOpenPresenter(interruption: interruption, top: { below })
        sut.open { Text(verbatim: "Kernel") }
        try await wait { below.presentedViewController?.viewIfLoaded?.window != nil && below.presentedViewController?.isBeingPresented == false }

        sut.close()
        sut.close()
        try await wait { !interruption.isActive }
        try await Task.sleep(for: .milliseconds(600))

        XCTAssertNil(below.presentedViewController)
        XCTAssertTrue(root.presentedViewController === below)
    }

    // MARK: - Les vrais écrans, montés puis libérés

    private func keep(_ image: UIImage, named name: String) {
        let attachment = XCTAttachment(image: image)
        attachment.name = "\(name)-iOS\(UIDevice.current.systemVersion)"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    private func lockedKernel() async throws -> KernelVaultModel {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try KernelKeptVaultTests.status(),
                                        grant: try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     thumbnails: KernelThumbnailCache(), backgroundTasks: RecordingBackgroundTasks(),
                                     keptService: FakeKeptGateway(), keptAvailability: KernelKeptVaultTests.availability(),
                                     account: { KernelKeptVaultTests.account })
        await model.refresh()
        return model
    }

    /// Le Kernel lui-même, et non un texte à sa place : présenté, vu, refermé, et son hôte rendu à la mémoire.
    func test_theRealKernel_opensCloses_andItsHostIsFreed() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        root.view.backgroundColor = .systemBackground
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        for turn in 1...3 {
            let model = try await lockedKernel()
            sut.open { NavigationStack { KernelRootView(model: model, onLeave: {}, hostOwnsExit: true) }.environment(\.scenePhase, .active) }
            try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }
            weak var host = root.presentedViewController
            XCTAssertNotNil(host, "tour \(turn) : le Kernel ne s'est pas présenté")
            try await Task.sleep(for: .seconds(1))
            if turn == 1 {
                keep(UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
                    window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
                }, named: "kernel-ouvert")
            }

            sut.close()
            try await wait { root.presentedViewController == nil && !interruption.isActive && host == nil }
            XCTAssertNil(root.presentedViewController)
            XCTAssertNil(host, "tour \(turn) : l'hôte du Kernel n'est pas libéré")
        }
    }

    /// Les quatre destinations se mesurent dans un `ViewThatFits`, que SwiftUI calcule hors du fil principal sous iOS 26.
    func test_theRealMeeshySpace_showsItsDestinations_eachTimeASelectionGrows() async throws {
        let folder = FileManager.default.temporaryDirectory
        func piece(_ id: String) throws -> URL {
            let raw = folder.appendingPathComponent(UUID().uuidString)
            let image = UIGraphicsImageRenderer(size: CGSize(width: 60, height: 80)).image { UIColor.systemIndigo.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 60, height: 80)) }
            try XCTUnwrap(image.jpegData(compressionQuality: 0.8)).write(to: raw)
            return try XCTUnwrap(SourceFiles.move(raw, name: "\(id).jpg", key: SourcePieceKey.attachment(id).rawValue))
        }
        let taking = MeeshySpaceTaking()
        let screen = RenderedScreen(MeeshySpaceScreen(onClose: {}, taking: taking).environmentObject(StoryViewModel()))
        for turn in 1...3 {
            taking.take([try piece("a\(turn)")])
            try await wait { screen.identifiers.contains("meeshySpace.exit.publish") }
            XCTAssertTrue(screen.identifiers.contains("meeshySpace.exit.send"), "tour \(turn)")
            XCTAssertTrue(screen.identifiers.contains("meeshySpace.exit.publish"), "tour \(turn)")
            if turn == 1 { keep(try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))), named: "espace-meeshy") }
            taking.take([try piece("b\(turn)")])
            try await wait { !screen.identifiers.contains("meeshySpace.exit.publish") }
            XCTAssertTrue(screen.identifiers.contains("meeshySpace.exit.send"), "deux pièces s'envoient encore")
            taking.cancel()
            try await wait { !screen.identifiers.contains("meeshySpace.exit.send") }
            XCTAssertFalse(screen.identifiers.contains("meeshySpace.exit.send"), "sans sélection, aucune destination")
        }
        screen.dismount()
    }

    func test_refusedPresentation_holdsNothing() {
        let root = Refusing(), interruption = PlaybackInterruption()
        KernelOpenPresenter(interruption: interruption, top: { root }).open { Text(verbatim: "Kernel") }
        XCTAssertFalse(interruption.isActive, "rien n'est passé devant : rien ne se fige")
    }

    /// « Réessayer » que le système refuse de montrer : l'appelant l'apprend, et la feuille ne passe pas pour affichée.
    func test_aRefusedRetrySheet_isSaid_andHoldsNoShare() {
        let root = Refusing(), sut = KernelKeepRetryPresenter(top: { root })
        var shared = KernelIncoming(data: Data([1]), name: "plage.jpg", mimeType: "image/jpeg", category: .image, source: "conversation")
        shared.sharedPiece = KernelSharedPiece(shareId: "partage-1", id: "0")

        XCTAssertFalse(sut.askCode(KernelKeepBatch(items: [shared], isRetry: true, owner: "compte-a")))
        XCTAssertFalse(sut.holds(share: "partage-1"))
    }

    func test_interruption_pausesTheStory_soItsEndNeverComes() {
        XCTAssertEqual(StoryPlaybackHold.resolve(StoryPlaybackCauses(interrupted: true)), .pause)
    }
}
