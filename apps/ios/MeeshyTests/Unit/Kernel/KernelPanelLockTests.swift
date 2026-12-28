import CryptoKit
import XCTest
@testable import Meeshy
import MeeshySDK

/// #22450 — dans l'onglet Meeshy du panneau : quitter la page verrouille le
/// Kernel, et un dossier à code propre reste ouvert UNE minute après qu'on en
/// est sorti, tant qu'on est encore dans le Kernel (K3).
@MainActor
final class KernelPanelLockTests: XCTestCase {

    // MARK: - La page du panneau quitte l'écran

    func test_aPageCenteredOnScreen_isOnScreen() {
        let screen = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertTrue(KernelPageVisibility.isOnScreen(CGRect(x: 0, y: 500, width: 390, height: 300), in: screen))
    }

    func test_aPageSwipedAwayForTheNextTab_isOffScreen() {
        let screen = CGRect(x: 0, y: 0, width: 390, height: 844)
        XCTAssertFalse(KernelPageVisibility.isOnScreen(CGRect(x: 390, y: 500, width: 390, height: 300), in: screen))
        XCTAssertFalse(KernelPageVisibility.isOnScreen(CGRect(x: -250, y: 500, width: 390, height: 300), in: screen),
                       "plus de la moitié de la page partie : on a changé d'onglet")
    }

    func test_aPageWithoutWidth_isOffScreen() {
        XCTAssertFalse(KernelPageVisibility.isOnScreen(.zero, in: CGRect(x: 0, y: 0, width: 390, height: 844)))
    }

    // MARK: - La minute d'un dossier à code (loi)

    func test_grace_keepsAFolderOpenForOneMinute_thenExpiresIt() {
        let left = ContinuousClock.now
        var grace = KernelCategoryGrace()

        grace.left(.video, at: left)

        XCTAssertEqual(grace.expired(at: left + .seconds(59)), [])
        XCTAssertEqual(grace.expired(at: left + .seconds(60)), [.video])
    }

    func test_grace_comingBackBeforeTheMinute_forgetsTheDeadline() {
        let left = ContinuousClock.now
        var grace = KernelCategoryGrace()
        grace.left(.video, at: left)

        grace.entered(.video)

        XCTAssertEqual(grace.expired(at: left + .seconds(600)), [])
    }

    // MARK: - La minute d'un dossier à code (coffre)

    func test_anOwnCodeFolder_leftMoreThanAMinuteAgo_asksForItsCodeAgain_theVaultStaysOpen() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        let left = ContinuousClock.now
        XCTAssertTrue(model.isReadable(.video))

        model.categoryLeft(.video, now: left)
        model.expireCategoryGrace(now: left + .seconds(30))
        XCTAssertTrue(model.isReadable(.video), "avant la minute : pas de code")

        model.expireCategoryGrace(now: left + .seconds(61))
        XCTAssertFalse(model.isReadable(.video))
        XCTAssertFalse(model.openedCategories.contains(.video))
        XCTAssertTrue(model.isOpen)
        XCTAssertTrue(model.isReadable(.image))
    }

    func test_anOwnCodeFolder_reenteredWithinTheMinute_staysOpen() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        let left = ContinuousClock.now

        model.categoryLeft(.video, now: left)
        model.categoryEntered(.video)
        model.expireCategoryGrace(now: left + .seconds(120))

        XCTAssertTrue(model.isReadable(.video))
    }

    func test_anInheritedFolder_neverExpiresWhileTheKernelIsOpen() async throws {
        let model = try await Self.openedModel(ownCode: [])
        let left = ContinuousClock.now

        model.categoryLeft(.image, now: left)
        model.expireCategoryGrace(now: left + .seconds(3_600))

        XCTAssertTrue(model.isReadable(.image))
    }

    func test_leavingTheKernel_dropsEveryPendingMinute() async throws {
        let model = try await Self.openedModel(ownCode: [.video])
        model.categoryLeft(.video, now: ContinuousClock.now)

        await model.leave().value

        XCTAssertNil(model.categoryGrace.nextDeadline)
    }

    // MARK: - La page quitte l'écran : une sortie, un verrou

    func test_departure_firesOnce_whenThePageLeavesTheScreen() {
        var departure = KernelPageDeparture()

        XCTAssertFalse(departure.observe(onScreen: true))
        XCTAssertTrue(departure.observe(onScreen: false))
        XCTAssertFalse(departure.observe(onScreen: false), "une seule fois par sortie")
        XCTAssertFalse(departure.observe(onScreen: true))
        XCTAssertTrue(departure.observe(onScreen: false))
    }

    func test_departure_aPageStillSlidingIn_hasNotLeft_thenLeavesLikeAnother() {
        var departure = KernelPageDeparture()

        XCTAssertFalse(departure.observe(onScreen: false, arriving: true), "choisie, elle glisse encore vers l'écran")
        XCTAssertFalse(departure.observe(onScreen: true, arriving: true))
        XCTAssertTrue(departure.observe(onScreen: false, arriving: true), "ensuite, en sortir la verrouille")

        var neighbour = KernelPageDeparture()
        XCTAssertTrue(neighbour.observe(onScreen: false, arriving: false), "une page qui n'est pas choisie ne garde rien d'ouvert")
    }

    /// Le câblage, que les lois ci-dessus ne voient pas : la page du panneau
    /// verrouille en sortant, et l'hôte remet chaque `kernel:state` au modèle.
    func test_wiring_thePanelPageLocksOnLeave_andTheRootHandsEveryStateEventToTheModel() throws {
        let kernel = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Kernel")
        let sheet = try String(contentsOf: kernel.appendingPathComponent("SourcesSheet.swift"), encoding: .utf8)
        let root = try String(contentsOf: kernel.appendingPathComponent("KernelRootView.swift"), encoding: .utf8)
        XCTAssertTrue(sheet.contains(".modifier(KernelLeavesWithThePage"), "quitter l'onglet Meeshy doit verrouiller le Kernel")
        XCTAssertTrue(root.contains("model.stateChanged(notification.object as? KernelStateEvent)"),
                      "chaque kernel:state passe par le filtre d'origine du modèle")
    }

    // MARK: - « Sortir » quitte vraiment : verrou, puis l'onglet d'où l'on venait (#23117)

    func test_return_goesBackToTheTabWeCameFrom() {
        XCTAssertEqual(ComposerPanelReturn.target(leaving: .kernel, previous: .gallery,
                                                  tabs: [.recents, .gallery, .meeshy, .kernel, .stickers]), .gallery)
    }

    func test_return_withoutAPreviousTab_goesToTheTabBeforeTheKernel() {
        XCTAssertEqual(ComposerPanelReturn.target(leaving: .kernel, previous: nil, tabs: [.recents, .meeshy, .kernel]), .meeshy)
        XCTAssertEqual(ComposerPanelReturn.target(leaving: .kernel, previous: .kernel, tabs: [.kernel, .stickers]), .stickers,
                       "premier onglet : le suivant")
    }

    func test_return_aPreviousTabNoLongerServed_isIgnored() {
        XCTAssertEqual(ComposerPanelReturn.target(leaving: .kernel, previous: .poll, tabs: [.recents, .kernel]), .recents)
    }

    func test_return_aloneInThePanel_hasNowhereToGo() {
        XCTAssertNil(ComposerPanelReturn.target(leaving: .kernel, previous: nil, tabs: [.kernel]))
    }

    /// Le câblage : « Sortir » (et « Annuler » du pavé) de l'onglet My Kernel verrouille PUIS rend l'onglet précédent.
    func test_wiring_myKernelExit_locksThenReturnsToThePreviousTab() throws {
        let kernel = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        let sheet = try String(contentsOf: kernel.appendingPathComponent("Features/Kernel/SourcesSheet.swift"), encoding: .utf8)
        let panel = try String(contentsOf: kernel.appendingPathComponent("Features/Main/Components/ComposerAddPanelView.swift"),
                               encoding: .utf8)
        XCTAssertTrue(sheet.contains("KernelLingering.shared.hostClosed(kernel)\n        panelReturn?()"), "Sortir verrouille, puis rend l'onglet")
        XCTAssertTrue(panel.contains(".environment(\\.composerPanelReturn"), "le panneau sait où revenir")
    }

    /// « Voir dans la conversation » depuis le (+) : le panneau se ferme, sinon il revient à un onglet et couvre le fil (#26056).
    func test_wiring_goingToTheConversation_closesThePanel_whileLeavingKeepsIt() throws {
        let app = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy")
        func source(_ path: String) throws -> String { try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8) }
        XCTAssertTrue(try source("Features/Kernel/SourcesSheet.swift").contains("onLeave: leave, onGoToChats: panelClose"))
        XCTAssertTrue(try source("Features/Kernel/KernelRootView.swift").contains(".environment(\\.kernelHostLeave, onGoToChats ?? onLeave)"))
        XCTAssertTrue(try source("Features/Main/Components/ComposerAddPanelView.swift").contains(".environment(\\.composerPanelClose, onClosePanel)"))
    }

    // MARK: - L'écho de ses propres actions ne verrouille pas ; celui d'un autre appareil, si

    func test_ownEcho_isAbsorbedOnce_onlyWithItsOrigin_withinItsWindow() {
        let now = Date(timeIntervalSince1970: 1_000)
        var echoes = KernelOwnEchoes()
        echoes.expect("created", origin: "origin-ici-0000000001", at: now)

        XCTAssertFalse(echoes.absorb("created", origin: "origin-ailleurs-000001", at: now), "même raison, autre appareil")
        XCTAssertFalse(echoes.absorb("created", origin: nil, at: now), "sans origine : à personne")
        XCTAssertTrue(echoes.absorb("created", origin: "origin-ici-0000000001", at: now.addingTimeInterval(2)))
        XCTAssertFalse(echoes.absorb("created", origin: "origin-ici-0000000001", at: now.addingTimeInterval(3)),
                       "une seule fois : un rejeu vient d'ailleurs")
    }

    func test_ownEcho_expires_andACancelledOneIsNeverAbsorbed() {
        let now = Date(timeIntervalSince1970: 1_000)
        var echoes = KernelOwnEchoes()
        echoes.expect("category-code-changed", origin: "a-0000000000000001", at: now)
        echoes.expect("category-code-changed", origin: "b-0000000000000002", at: now)

        echoes.cancel(origin: "b-0000000000000002")

        XCTAssertFalse(echoes.absorb("category-code-changed", origin: "b-0000000000000002", at: now))
        XCTAssertFalse(echoes.absorb("category-code-changed", origin: "a-0000000000000001",
                                     at: now.addingTimeInterval(KernelOwnEchoes.window + 1)))
    }

    func test_origins_areRandomAndWellFormed() {
        let a = KernelOwnEchoes.newOrigin()
        let b = KernelOwnEchoes.newOrigin()
        XCTAssertNotEqual(a, b)
        XCTAssertEqual(a.count, 22)
        XCTAssertNil(a.rangeOfCharacter(from: CharacterSet(charactersIn: "+/=")))
    }

    func test_creatingTheKernel_sendsAnOrigin_absorbsItsOwnEcho_andStaysOpen() async throws {
        let (model, service) = try Self.creatableModel()

        let outcome = await model.create(code: "soleil42mer")
        let sentOrigins = await service.origins
        let origin = try XCTUnwrap(sentOrigins.last ?? nil)

        XCTAssertEqual(outcome, .created)
        XCTAssertNil(model.stateChanged(Self.event("created", origin: origin)), "l'écho de sa propre création ne referme pas le coffre")
        XCTAssertTrue(model.isOpen)
        await model.stateChanged(Self.event("created", origin: origin))?.value
        XCTAssertFalse(model.isOpen, "un second « created » de même origine est un rejeu")
    }

    func test_anEventFromAnotherDevice_withTheSameReason_locksTheKernel() async throws {
        let (model, _) = try Self.creatableModel()
        _ = await model.create(code: "soleil42mer")

        await model.stateChanged(Self.event("created", origin: KernelOwnEchoes.newOrigin()))?.value

        XCTAssertFalse(model.isOpen)
        XCTAssertFalse(model.isReadable(.image), "les clés sont effacées")
    }

    func test_anEventWithoutOrigin_alwaysLocks() async throws {
        let model = try await Self.openedModel(ownCode: [])

        _ = await model.setOwnCode("482913", for: .video)
        await model.stateChanged(Self.event("category-code-changed", origin: nil))?.value

        XCTAssertFalse(model.isOpen, "ancien serveur ou action d'ailleurs : on verrouille")
    }

    func test_aFailedOwnCode_disarmsItsEcho_soAnotherDevicesChangeLocks() async throws {
        let (model, service) = try await Self.openedModelWithService(ownCode: [])
        await service.failCodeFinish(for: "VIDEO")

        let applied = await model.setOwnCode("482913", for: .video)
        let sentOrigins = await service.origins
        let sent = try XCTUnwrap(sentOrigins.last ?? nil)
        XCTAssertFalse(applied)

        await model.stateChanged(Self.event("category-code-changed", origin: sent))?.value
        XCTAssertFalse(model.isOpen, "une requête en échec n'attend plus d'écho")
    }

    func test_settingAnOwnCode_absorbsItsEcho_butNotALock() async throws {
        let (model, service) = try await Self.openedModelWithService(ownCode: [])

        _ = await model.setOwnCode("482913", for: .video)
        let sentOrigins = await service.origins
        let origin = try XCTUnwrap(sentOrigins.last ?? nil)

        XCTAssertNil(model.stateChanged(Self.event("category-code-changed", origin: origin)))
        XCTAssertTrue(model.isOpen)
        await model.stateChanged(Self.event("locked", origin: origin))?.value
        XCTAssertFalse(model.isOpen)
    }

    // MARK: - La création qui échoue ne se déclare jamais « créée par moi »

    func test_create_refusedBecauseAKernelAlreadyExists_isAFailure_notUnconfirmed() async throws {
        let (model, service) = try Self.creatableModel()
        await service.failSetupFinish(with: KernelServiceError.alreadyExists)

        let outcome = await model.create(code: "soleil42mer")

        XCTAssertEqual(outcome, .failed, "un Kernel créé ailleurs ne doit jamais passer pour le sien")
    }

    func test_create_whoseFinalResponseIsLost_isUnconfirmed() async throws {
        let (model, service) = try Self.creatableModel()
        await service.failSetupFinish(with: URLError(.networkConnectionLost))

        let outcome = await model.create(code: "soleil42mer")

        XCTAssertEqual(outcome, .unconfirmed)
    }

    func test_create_leftDuringTheFinalRequest_isCreatedButLocked() async throws {
        let (model, service) = try Self.creatableModel()
        await service.hold(.setupFinish)

        let creation = Task { await model.create(code: "soleil42mer") }
        await service.untilWaiting(at: .setupFinish)
        model.leave()
        await service.release(.setupFinish)

        let outcome = await creation.value
        XCTAssertEqual(outcome, .createdButLocked)
        XCTAssertFalse(model.isOpen)
    }

    // MARK: - Les codes de dossier choisis à la création

    func test_applyOwnCodes_returnsTheOnesThatFailed() async throws {
        let (model, service) = try await Self.openedModelWithService(ownCode: [])
        await service.failCodeFinish(for: "DOCUMENT")

        let remaining = await model.applyOwnCodes([.video: "482913", .document: "739104"])

        XCTAssertEqual(remaining, [.document: "739104"], "un échec reste à poser, jamais compté comme fait")
    }

    func test_applyOwnCodes_onALockedKernel_appliesNothing() async throws {
        let (model, _) = try await Self.openedModelWithService(ownCode: [])
        await model.leave().value

        let remaining = await model.applyOwnCodes([.video: "482913"])

        XCTAssertEqual(remaining, [.video: "482913"])
    }

    // MARK: - Fabrique

    private static func event(_ reason: String, origin: String?) -> KernelStateEvent {
        KernelStateEvent(reason: reason, epoch: 1, at: Date(), origin: origin)
    }

    private static func creatableModel() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try status(ownCode: []), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    static func openedModel(ownCode: Set<KernelCategory>) async throws -> KernelVaultModel {
        try await openedModelWithService(ownCode: ownCode).0
    }

    /// Un coffre ouvert comme le sert la passerelle : un dossier à code propre
    /// n'a PAS de clé dans la réponse du coffre (OWN_CODE, `wrappedKey` nul) ;
    /// il s'ouvre par son propre code (`unlock(category:)`), dont la réponse
    /// enveloppe sa clé sous HKDF(MK ‖ export_key du dossier).
    private static func openedModelWithService(ownCode: Set<KernelCategory>) async throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let masterKey = KernelCrypto.randomKey()
        let service = MockKernelService(status: try status(ownCode: ownCode),
                                        grant: try grant(exportKey: exportKey, masterKey: masterKey, ownCode: ownCode, target: "VAULT"))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        let outcome = await model.unlock(code: "code-du-kernel-1")
        XCTAssertEqual(outcome, .opened)
        for category in ownCode.sorted(by: { $0.rawValue < $1.rawValue }) {
            XCTAssertFalse(model.isReadable(category), "un dossier à code propre attend son code")
            await service.serveCategoryGrant(try grant(exportKey: exportKey, masterKey: masterKey, ownCode: [category], target: category.rawValue))
            let opened = await model.unlock(code: "code-du-dossier-1", category: category)
            XCTAssertEqual(opened, .opened)
        }
        return (model, service)
    }

    /// `folderKey` : la clé du dossier que `target` ouvre, pour y sceller des lignes.
    static func grant(exportKey: Data, masterKey: SymmetricKey, ownCode: Set<KernelCategory>, target: String,
                      folderKey: SymmetricKey = KernelCrypto.randomKey()) throws -> KernelSessionGrant {
        let wrappedMk = try KernelCrypto.wrapMasterKey(masterKey, kek: KernelCrypto.kek(exportKey: exportKey, target: "VAULT"))
        let categories = try KernelCategory.allCases.compactMap { category -> String? in
            if target == "VAULT" {
                let ck = KernelCrypto.randomKey()
                guard !ownCode.contains(category) else {
                    return "{\"category\":\"\(category.rawValue)\",\"mode\":\"OWN_CODE\",\"wrappedKey\":null}"
                }
                let wrapped = try KernelCrypto.wrapCategoryKey(ck, with: masterKey, category: category.rawValue)
                return "{\"category\":\"\(category.rawValue)\",\"mode\":\"INHERITED\",\"wrappedKey\":\"\(wrapped)\"}"
            }
            guard category.rawValue == target else { return nil }
            let wrapping = KernelCrypto.ownCategoryWrappingKey(masterKey: masterKey, categoryExportKey: exportKey, category: category.rawValue)
            let wrapped = try KernelCrypto.wrapCategoryKey(folderKey, with: wrapping, category: category.rawValue)
            return "{\"category\":\"\(category.rawValue)\",\"mode\":\"OWN_CODE\",\"wrappedKey\":\"\(wrapped)\"}"
        }
        let masterKeyField = target == "VAULT" ? ",\"wrappedMasterKey\":\"\(wrappedMk)\"" : ""
        let json = """
        {"sessionToken":"session-1","expiresAt":"2099-01-01T00:00:00.000Z","epoch":1,"target":"\(target)"\(masterKeyField),
         "categories":[\(categories.joined(separator: ","))]}
        """
        return try MeeshyCoders.decoder(.api).decode(KernelSessionGrant.self, from: Data(json.utf8))
    }

    static func status(ownCode: Set<KernelCategory>) throws -> KernelStatus {
        let categories = KernelCategory.allCases.map { category in
            "{\"category\":\"\(category.rawValue)\",\"mode\":\"\(ownCode.contains(category) ? "OWN_CODE" : "INHERITED")\",\"itemCount\":0}"
        }
        let json = """
        {"state":"ACTIVE","ready":true,"consecutiveFailures":0,"attemptsBeforeNextConsequence":3,
         "nextConsequence":"pause","nextPauseMs":3600000,"nextFailureDestroys":false,
         "categories":[\(categories.joined(separator: ","))]}
        """
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(json.utf8))
    }
}
