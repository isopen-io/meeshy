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

    /// Remet la présentation à plus tard au lieu de la refuser.
    private final class Deferring: UIViewController {
        override func present(_ controller: UIViewController, animated: Bool, completion: (() -> Void)? = nil) {
            Task {
                try? await Task.sleep(for: .milliseconds(200))
                presentNow(controller)
            }
        }

        private func presentNow(_ controller: UIViewController) { super.present(controller, animated: false, completion: nil) }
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

    /// Un appui long sur « Chats protégés » : plein écran, refermé par « < » ou par le bord.
    func test_fullScreen_coversTheList_andClosesLikeTheSheet() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        sut.open(as: .fullScreen) { Text(verbatim: "Kernel") }
        try await wait { root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false }
        let kernel = try XCTUnwrap(root.presentedViewController)
        XCTAssertEqual(kernel.modalPresentationStyle, .fullScreen)
        XCTAssertTrue(kernel.view.gestureRecognizers?.contains { $0 is UIScreenEdgePanGestureRecognizer } ?? false)

        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }
        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    func test_theEdgeSwipe_goesBackWhenFarOrFast_notWhenTheFingerGivesUp() {
        XCTAssertTrue(KernelEdgeBack.goesBack(travel: 80, velocity: 0))
        XCTAssertTrue(KernelEdgeBack.goesBack(travel: 20, velocity: 900))
        XCTAssertFalse(KernelEdgeBack.goesBack(travel: 20, velocity: 100))
        XCTAssertFalse(KernelEdgeBack.goesBack(travel: 120, velocity: -300))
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

    // MARK: - #26521 — « Réessayer » ne perd rien, « Fermer » ferme toujours

    private func isShown(on root: UIViewController) -> Bool {
        root.presentedViewController?.viewIfLoaded?.window != nil && root.presentedViewController?.isBeingPresented == false
    }

    /// La feuille « Réessayer » d'un téléphone de témoin. Montrée pour de vrai, elle suit le compte de l'app hôte : tout autre la
    /// refermerait dès son montage.
    private func retrying(on root: UIViewController, as account: String?,
                          released: @escaping @MainActor (KernelIncoming) -> Void = { _ in }) -> (KernelKeepRetryPresenter, KernelPhone) {
        let phone = KernelPhone(KernelGatewayDouble(), released: released)
        phone.around.account = account
        let sut = KernelKeepRetryPresenter(top: { root }, keeper: { phone.keeper }, model: { phone.model() })
        phone.around.onTheirWay = { [weak sut] in sut?.onTheirWay ?? [] }
        return (sut, phone)
    }

    /// Rien n'a été gardé et personne n'a renoncé : le lot attend de nouveau, et son « Réessayer » rend le même.
    func test_aRetryThatCannotShow_offersItsMediaAgain() async throws {
        let (sut, phone) = retrying(on: Refusing(), as: KernelKeptVaultTests.account)
        for mayBeKept in [false, true] {
            var photo = KernelIncoming.photo("plage.jpg")
            photo.mayBeKept = mayBeKept
            let said = phone.said.stops.count

            sut.present([photo])
            try await wait { phone.said.stops.count > said }

            XCTAssertEqual(phone.said.stops.count, said + 1)
            XCTAssertEqual(phone.said.stops.last, mayBeKept ? KernelKeepCopy.maybeKept : KernelErrorWords.generic)
            try await phone.retry()
            XCTAssertEqual(phone.asked.last?.items.map(\.clientItemId), [photo.clientItemId], "le même élément : la passerelle ne le double pas")
        }
        XCTAssertEqual(phone.gateway.items.count, 0)
    }

    func test_aRetryThatCannotShow_offersItsMessageAgain() async throws {
        let (sut, phone) = retrying(on: Refusing(), as: KernelKeptVaultTests.account)
        let parcel = try KernelKeptVaultTests.parcel()

        sut.present(parcel)
        try await wait { !phone.said.stops.isEmpty }

        XCTAssertEqual(phone.said.stops, [KernelErrorWords.generic])
        try await phone.retry()
        XCTAssertEqual(phone.asked.last?.message?.messageId, parcel.messageId)
        XCTAssertTrue(phone.asked.last?.message?.draft === parcel.draft, "le même brouillon")
    }

    /// Le compte a changé entre le toucher et le refus : rien ne se dit, rien ne se propose à l'autre.
    func test_aBatchThatCannotShow_isNeverOfferedToAnotherAccount() throws {
        let phone = KernelPhone(KernelGatewayDouble())

        phone.keeper.offerAgain(KernelKeepBatch(items: [.photo("plage.jpg")], isRetry: true, owner: "compte-b"))
        phone.keeper.offerAgain(KernelKeepBatch(items: [], message: try KernelKeptVaultTests.parcel(), isRetry: true, owner: "compte-b"))
        phone.keeper.offerAgain(KernelKeepBatch(items: [.photo("plage.jpg")], isRetry: true, owner: nil))

        XCTAssertEqual(phone.said.stops, [])
    }

    /// Un lot en route vers sa feuille tient son partage : l'app ne le sert pas une seconde fois à cet instant.
    func test_aRetryOnItsWay_holdsItsShare_untilItIsGivenBack() async throws {
        let (sut, phone) = retrying(on: Refusing(), as: KernelKeptVaultTests.account)
        var shared = KernelIncoming.photo("plage.jpg")
        shared.sharedPiece = KernelSharedPiece(shareId: "partage-1", id: "partage-1/plage.jpg")

        sut.present([shared])
        XCTAssertTrue(sut.holds(share: "partage-1"))
        try await wait { !phone.said.stops.isEmpty && !sut.holds(share: "partage-1") }

        XCTAssertFalse(sut.holds(share: "partage-1"))
        XCTAssertTrue(phone.keeper.holds(share: "partage-1"), "de nouveau en attente")
    }

    /// Le geste refait sur un message que « Réessayer » emmène déjà : pas de second brouillon. Rendu, il peut se reprendre.
    func test_aMessageOnItsWay_isKnownToTheGestureMadeAgain() async throws {
        let (sut, phone) = retrying(on: Refusing(), as: KernelKeptVaultTests.account)
        let parcel = try KernelKeptVaultTests.parcel()

        sut.present(parcel)
        guard case .inProgress = phone.keeper.pending(messageId: parcel.messageId) else { return XCTFail("un second brouillon partirait") }
        try await wait { !phone.said.stops.isEmpty && sut.onTheirWay.isEmpty }

        guard case .none = phone.keeper.pending(messageId: parcel.messageId) else { return XCTFail("rendu, il se tient ailleurs") }
    }

    /// Le geste refait sur un média ou un message que « Réessayer » emmène déjà : aucun second pavé, et le premier essai suit son cours.
    func test_aBatchOnItsWay_isNotAddedTwice() async throws {
        let (sut, phone) = retrying(on: Refusing(), as: KernelKeptVaultTests.account)

        sut.present([.photo("plage.jpg", piece: "1")])
        await phone.add([.photo("plage.jpg", piece: "1")])
        try await wait { phone.said.stops.count == 1 && sut.onTheirWay.isEmpty }
        sut.present(try KernelKeptVaultTests.parcel())
        await phone.add(try KernelKeptVaultTests.parcel())
        try await wait { phone.said.stops.count == 2 }

        XCTAssertEqual(phone.asked.count, 0)
        XCTAssertEqual(phone.said.adds, 2)
        XCTAssertEqual(phone.said.stops.count, 2, "chaque essai qui n'a pas pu se montrer se redit")
    }

    /// « Réessayer » touché pendant qu'une autre feuille se ferme : la sienne paraît ensuite, et « Fermer » la ferme.
    func test_retryTouched_whileAnotherSheetCloses_showsItsSheet_whichCloses() async throws {
        let root = UIViewController(), other = UIViewController()
        let window = try window(root)
        defer { window.isHidden = true }
        root.present(other, animated: false)
        try await wait { isShown(on: root) }
        let (sut, phone) = retrying(on: root, as: AuthManager.shared.activeAccountId)

        root.dismiss(animated: true)
        sut.present([.photo("plage.jpg")])
        try await wait { root.presentedViewController !== other && isShown(on: root) }

        XCTAssertNotNil(root.presentedViewController)
        XCTAssertFalse(root.presentedViewController === other)
        XCTAssertEqual(phone.said.stops, [], "montré, le lot n'attend plus ailleurs")

        sut.close()
        try await wait { root.presentedViewController == nil }
        XCTAssertNil(root.presentedViewController)
    }

    /// Le compte sort pendant que « Réessayer » interroge la passerelle : ni ajout, ni feuille, ni bandeau.
    func test_theAccountLeaves_whileARetryAsksTheGateway_nothingStartsNorShows() async throws {
        let root = UIViewController()
        let window = try window(root)
        defer { window.isHidden = true }
        let (sut, phone) = retrying(on: root, as: KernelKeptVaultTests.account)
        try await phone.openOnce()
        phone.gateway.during("GET /me/kernel") { DispatchQueue.main.sync { MainActor.assumeIsolated { sut.close() } } }

        sut.present([.photo("plage.jpg")])
        try await wait { phone.gateway.tape.contains("GET /me/kernel") }
        try await Task.sleep(for: .milliseconds(500))
        await phone.depositsAreOver()

        XCTAssertEqual(phone.gateway.tape, ["GET /me/kernel"], "rien ne part après la sortie")
        XCTAssertNil(root.presentedViewController)
        XCTAssertEqual(phone.said.adds, 0)
        XCTAssertEqual(phone.said.stops, [])
    }

    /// Le compte sort pendant que « Réessayer » attend qu'une autre feuille se ferme : la sienne ne paraît plus.
    func test_theAccountLeaves_whileARetryWaitsForTheScreen_showsNothing() async throws {
        let root = UIViewController(), other = UIViewController()
        let window = try window(root)
        defer { window.isHidden = true }
        root.present(other, animated: false)
        try await wait { isShown(on: root) }
        let (sut, phone) = retrying(on: root, as: AuthManager.shared.activeAccountId)
        var shared = KernelIncoming.photo("plage.jpg")
        shared.sharedPiece = KernelSharedPiece(shareId: "partage-1", id: "partage-1/plage.jpg")

        root.dismiss(animated: true)
        sut.present([shared])
        XCTAssertTrue(sut.holds(share: "partage-1"))
        try await Task.sleep(for: .milliseconds(100))
        sut.close()

        XCTAssertFalse(sut.holds(share: "partage-1"), "sa fiche se sert de nouveau au retour du compte")
        try await wait { root.presentedViewController == nil }
        try await Task.sleep(for: .milliseconds(600))
        XCTAssertNil(root.presentedViewController)
        XCTAssertEqual(phone.said.stops, [])
    }

    /// La feuille refermée par la sortie du compte n'a fait renoncer personne : le partage garde sa copie, et le doute ne se redit
    /// pas à celui qui part. Refermée par un glissé, elle y renonce.
    func test_theSheetClosedByTheAccountsExit_givesUpNothing() async throws {
        for (leaves, mayBeKept) in [(true, false), (true, true), (false, false)] {
            let root = UIViewController()
            let window = try window(root)
            defer { window.isHidden = true }
            var released: [String] = []
            let (sut, phone) = retrying(on: root, as: AuthManager.shared.activeAccountId, released: { released.append($0.name) })
            var shared = KernelIncoming.photo("plage.jpg")
            shared.sharedPiece = KernelSharedPiece(shareId: "partage-1", id: "partage-1/plage.jpg")
            shared.mayBeKept = mayBeKept
            XCTAssertTrue(sut.askCode(KernelKeepBatch(items: [shared], isRetry: true, owner: phone.around.account)))
            try await wait { isShown(on: root) }

            if leaves { sut.close() } else { root.dismiss(animated: true) }
            try await wait { root.presentedViewController == nil }
            try await Task.sleep(for: .milliseconds(300))

            XCTAssertNil(root.presentedViewController)
            XCTAssertEqual(released, leaves ? [] : ["plage.jpg"])
            XCTAssertEqual(phone.said.stops + phone.said.refusals, [])
        }
    }

    /// Touché pendant que l'écran arrive encore, « Fermer » n'est pas perdu.
    func test_close_whileTheScreenIsStillComing_closesIt() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        sut.open { Text(verbatim: "Kernel") }
        XCTAssertNotNil(root.presentedViewController)
        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }

        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    /// « Ouvrir » touché pendant qu'une autre feuille se ferme : le Kernel paraît ensuite, une seule fois, et la story se fige avec lui.
    func test_openTouched_whileAnotherSheetCloses_showsTheKernel() async throws {
        let root = UIViewController(), other = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        root.present(other, animated: false)
        try await wait { isShown(on: root) }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        root.dismiss(animated: true)
        try await Task.sleep(for: .milliseconds(50))
        sut.open { Text(verbatim: "Kernel") }
        sut.open { Text(verbatim: "Kernel") }
        XCTAssertFalse(interruption.isActive, "rien n'est encore devant")
        try await wait { root.presentedViewController !== other && isShown(on: root) }

        XCTAssertNotNil(root.presentedViewController)
        XCTAssertFalse(root.presentedViewController === other)
        XCTAssertNil(root.presentedViewController?.presentedViewController)
        XCTAssertTrue(interruption.isActive)

        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }
        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    /// Notification touchée depuis l'écran verrouillé : la fenêtre n'est pas encore devant. Le Kernel l'attend (#26802).
    func test_open_beforeAnyWindowIsInFront_showsTheKernelOnceThereIsOne() async throws {
        let root = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        var isInFront = false
        let sut = KernelOpenPresenter(interruption: interruption, top: { isInFront ? root : nil })

        sut.open { Text(verbatim: "Kernel") }
        try await Task.sleep(for: .milliseconds(120))
        XCTAssertNil(root.presentedViewController)
        isInFront = true
        try await wait { isShown(on: root) }

        XCTAssertNotNil(root.presentedViewController)
        sut.close()
        try await wait { root.presentedViewController == nil }
    }

    /// Le compte sort pendant que le Kernel attend sa place : il ne paraît plus.
    func test_close_whileTheKernelWaitsForTheScreen_showsNothing() async throws {
        let root = UIViewController(), other = UIViewController(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        root.present(other, animated: false)
        try await wait { isShown(on: root) }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        root.dismiss(animated: true)
        try await Task.sleep(for: .milliseconds(50))
        sut.open { Text(verbatim: "Kernel") }
        sut.close()
        try await wait { root.presentedViewController == nil }
        try await Task.sleep(for: .milliseconds(600))

        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    /// Un écran que UIKit montre plus tard que demandé fige la story en paraissant, et se ferme comme un autre.
    func test_aKernelShownLate_holdsPlayback_andStillCloses() async throws {
        let root = Deferring(), interruption = PlaybackInterruption()
        let window = try window(root)
        defer { window.isHidden = true }
        let sut = KernelOpenPresenter(interruption: interruption, top: { root })

        sut.open { Text(verbatim: "Kernel") }
        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
        try await wait { isShown(on: root) }
        XCTAssertNotNil(root.presentedViewController)
        XCTAssertTrue(interruption.isActive, "la story ne finit pas sous le Kernel")

        sut.close()
        try await wait { root.presentedViewController == nil && !interruption.isActive }
        XCTAssertNil(root.presentedViewController)
        XCTAssertFalse(interruption.isActive)
    }

    /// Le lot rendu attend déjà ailleurs : sa feuille tardive repart sans le montrer ni l'oublier.
    func test_aRetrySheetShownLate_leavesWithoutTouchingItsBatch() async throws {
        let root = Deferring()
        let window = try window(root)
        defer { window.isHidden = true }
        var released: [String] = []
        let (sut, phone) = retrying(on: root, as: AuthManager.shared.activeAccountId, released: { released.append($0.name) })

        XCTAssertFalse(sut.askCode(KernelKeepBatch(items: [.photo("plage.jpg")], isRetry: true, owner: phone.around.account)))
        try await wait { root.presentedViewController != nil }
        XCTAssertNotNil(root.presentedViewController, "remise à plus tard, pas refusée")
        try await wait { root.presentedViewController == nil }

        XCTAssertNil(root.presentedViewController)
        XCTAssertEqual(released, [], "personne n'a renoncé à ce lot")
    }

    func test_interruption_pausesTheStory_soItsEndNeverComes() {
        XCTAssertEqual(StoryPlaybackHold.resolve(StoryPlaybackCauses(interrupted: true)), .pause)
    }
}
