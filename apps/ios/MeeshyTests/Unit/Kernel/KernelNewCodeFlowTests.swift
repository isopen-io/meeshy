import Combine
import SwiftUI
import XCTest
@testable import Meeshy
@testable import MeeshySDK

/// #22695 — choisir puis confirmer un code au pavé, comme le fait l'utilisateur.
/// La création du coffre (`KernelCreateView`) et les réglages (« Nouveau code »,
/// « Code de … », `KernelNewCodeSheet`) partagent ce pavé et cette loi : ce qui
/// rougit ici rougit sur les deux hôtes.
@MainActor
final class KernelNewCodeFlowTests: XCTestCase {

    private func typed(_ code: String, into entry: inout KernelPinEntry, minimumLength: Int = 6) -> [String] {
        code.compactMap { entry.tap(String($0), minimumLength: minimumLength) }
    }

    private func chooseThenConfirm(_ first: String, _ second: String) -> [KernelNewCodeFlow.Step] {
        var entry = KernelPinEntry()
        var flow = KernelNewCodeFlow()
        let submitted = typed(first, into: &entry) + typed(second, into: &entry)
        return submitted.map { flow.receive($0) }
    }

    func test_sameCodeTwiceAtThePad_isSaved() {
        XCTAssertEqual(chooseThenConfirm("284917", "284917"), [.confirm, .save("284917")])
    }

    func test_aSubmittedCode_leavesAnEmptyPad() {
        var entry = KernelPinEntry()
        XCTAssertEqual(typed("284917", into: &entry), ["284917"])
        XCTAssertEqual(entry.code, "")
    }

    func test_twoDifferentCodes_areRefused_andTheNextTryStartsOver() {
        var entry = KernelPinEntry()
        var flow = KernelNewCodeFlow()
        let steps = (typed("284917", into: &entry) + typed("591736", into: &entry)).map { flow.receive($0) }
        XCTAssertEqual(steps.first, .confirm)
        guard case .rejected = steps.last else { return XCTFail("deux codes différents doivent être refusés, reçu \(steps)") }
        XCTAssertNil(flow.first)
        XCTAssertEqual(typed("591736", into: &entry).map { flow.receive($0) }, [.confirm])
    }

    func test_aTrivialCode_isRefused_beforeAnyConfirmation() {
        var flow = KernelNewCodeFlow()
        guard case .rejected = flow.receive("123456") else { return XCTFail("une suite doit être refusée") }
        XCTAssertNil(flow.first)
    }

    func test_alphanumericCode_isSubmittedOnce_andCleared() {
        var entry = KernelPinEntry(code: "correct-horse")
        XCTAssertEqual(entry.submit(minimumLength: 6), "correct-horse")
        XCTAssertEqual(entry.code, "")
        XCTAssertNil(entry.submit(minimumLength: 6))
    }

    func test_backspace_neverSubmits() {
        var entry = KernelPinEntry(code: "28491")
        XCTAssertNil(entry.tap("⌫", minimumLength: 6))
        XCTAssertEqual(entry.code, "2849")
    }

    // MARK: - #22449 N1 : une date se devine (date de naissance, anniversaire)

    func test_aDateShapedCode_isRefused() {
        for code in ["150389", "031589", "890315", "15031989", "03151989", "19890315"] {
            guard case .rejected = KernelNewCodeFlow().receivingOnce(code) else { return XCTFail("\(code) a la forme d'une date") }
        }
    }

    func test_aCodeThatIsNoDate_isAccepted() {
        XCTAssertEqual(KernelNewCodeFlow().receivingOnce("284917"), .confirm)
        XCTAssertEqual(KernelNewCodeFlow().receivingOnce("99887766"), .confirm)
    }

    // MARK: - Le pavé s'ouvre dans la forme du code (#22929)

    func test_kindLaw_theServedKindOnlyChoosesTheStart() {
        for served in [KernelCodeKind.digits, .alphanumeric] {
            XCTAssertEqual(KernelPinKindLaw.shown(served: served, chosen: nil), served)
            for chosen in [KernelCodeKind.digits, .alphanumeric] {
                XCTAssertEqual(KernelPinKindLaw.shown(served: served, chosen: chosen), chosen, "une forme servie peut être périmée")
            }
        }
    }

    func test_kindLaw_withoutAServedKind_opensOnDigits_andFollowsTheChoice() {
        XCTAssertEqual(KernelPinKindLaw.shown(served: nil, chosen: nil), .digits)
        for chosen in [KernelCodeKind.digits, .alphanumeric] {
            XCTAssertEqual(KernelPinKindLaw.shown(served: nil, chosen: chosen), chosen)
        }
    }

    private static let digitsSwitch = String(localized: "kernel.pin.useDigits", defaultValue: "Code à chiffres")
    private static let alphanumericSwitch = String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")

    func test_pad_servedAlphanumeric_showsTheField_andTheSwitch() {
        let screen = RenderedScreen(KernelPinPad(title: "Pave", kind: .alphanumeric) { _, _ in })
        XCTAssertNil(screen.frame(labeled: "5"), "aucune touche")
        XCTAssertTrue(screen.says(String(localized: "kernel.pin.submit", defaultValue: "Valider")))
        XCTAssertTrue(screen.says(Self.digitsSwitch))
        XCTAssertFalse(screen.says(Self.alphanumericSwitch))
        screen.dismount()
    }

    /// Le code est en lettres, la forme servie dit encore « chiffres » : le champ reste à un geste.
    func test_pad_servedDigits_stillOffersTheField() {
        let screen = RenderedScreen(KernelPinPad(title: "Pave", kind: .digits) { _, _ in })
        XCTAssertNotNil(screen.frame(labeled: "5"))
        XCTAssertTrue(screen.says(Self.alphanumericSwitch))
        screen.dismount()
    }

    func test_pad_withoutAServedKind_showsTheKeys_andTheSwitch() {
        let screen = RenderedScreen(KernelPinPad(title: "Pave") { _, _ in })
        XCTAssertNotNil(screen.frame(labeled: "5"))
        XCTAssertTrue(screen.says(Self.alphanumericSwitch))
        screen.dismount()
    }

    func test_theKindThatOpened_isRememberedPerAccount() throws {
        let defaults = try XCTUnwrap(UserDefaults(suiteName: "kernel.codeKind.\(UUID().uuidString)"))
        KernelCodeKindMemory.opened(with: .alphanumeric, for: "alice", in: defaults)
        KernelCodeKindMemory.opened(with: .digits, for: nil, in: defaults)
        XCTAssertEqual(KernelCodeKindMemory.remembered(for: "alice", in: defaults), .alphanumeric)
        XCTAssertNil(KernelCodeKindMemory.remembered(for: "bob", in: defaults))
        XCTAssertNil(KernelCodeKindMemory.remembered(for: nil, in: defaults))
    }

    func test_unlock_onlyTheVaultReadsTheServedKind() throws {
        let status = try JSONDecoder().decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE","codeKind":"alphanumeric"}"#.utf8))
        XCTAssertEqual(KernelUnlockView.codeKind(of: status, category: nil), .alphanumeric)
        XCTAssertNil(KernelUnlockView.codeKind(of: status, category: .image))
        XCTAssertNil(KernelUnlockView.codeKind(of: nil, category: nil))
        XCTAssertEqual(KernelUnlockView.codeKind(of: status, category: nil, remembered: .digits), .alphanumeric, "le serveur l'emporte")
        XCTAssertEqual(KernelUnlockView.codeKind(of: nil, category: nil, remembered: .alphanumeric), .alphanumeric)
        XCTAssertNil(KernelUnlockView.codeKind(of: nil, category: .image, remembered: .alphanumeric), "le code d'un dossier est un autre code")
    }

    /// #22846 : le type du code se lit sous le geste qui le change, et seulement si la passerelle le dit.
    @MainActor
    func test_settings_sayTheServedKind_andNothingWithoutIt() async throws {
        for (field, isSaid) in [(#","codeKind":"alphanumeric""#, true), ("", false)] {
            let status = try JSONDecoder().decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE"\#(field)}"#.utf8))
            let service = MockKernelService(status: status, grant: try KernelVaultModelTests.grant(exportKey: Data(count: 64), masterKey: KernelCrypto.randomKey()))
            let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: ""), backgroundTasks: RecordingBackgroundTasks())
            await model.refresh()
            let screen = RenderedScreen(NavigationStack { KernelSettingsView(model: model, accountHasPassword: { true }) }, size: CGSize(width: 402, height: 874))
            try await Task.sleep(for: .milliseconds(500))
            XCTAssertEqual(screen.says(KernelCodeKind.alphanumeric.title), isSaid)
            screen.dismount()
        }
    }

    /// #26081 : messages, publications et communautés s'ouvrent avec le code du Kernel. Les réglages le disent, sans interrupteur
    /// qui ne ferait rien, et seulement si le serveur en garde.
    func test_settings_nameWhatIsKept_andTheCodeThatOpensIt_onlyWhenServed() async throws {
        for keeps in [true, false] {
            let model = KernelVaultModel(service: MockKernelService(status: try KernelKeptVaultTests.bareStatus("ACTIVE", keeps: keeps)), opaque: MockKernelOpaque(),
                                         backgroundTasks: RecordingBackgroundTasks(), keptAvailability: KernelKeptVaultTests.availability())
            await model.refresh()
            // Assez haut pour que la liste pose toutes ses lignes.
            let screen = RenderedScreen(NavigationStack { KernelSettingsView(model: model, accountHasPassword: { true }) }, size: CGSize(width: 402, height: 1800))
            defer { screen.dismount() }
            XCTAssertTrue(waits { screen.says(KernelCategoryLabel.title(.document)) })

            for folder in KernelKeptShelf.Folder.allCases {
                XCTAssertEqual(screen.frame(labeledPrefix: KernelKeptLabel.title(folder)) != nil, keeps, "\(folder)")
            }
            if keeps { XCTAssertTrue(screen.says(KernelSetupCopy.kernelCode)) }
            XCTAssertEqual(screen.says(KernelKeptCopy.opensWithKernelCode), keeps, "un pied de section ne pose que sa première vue")
        }
    }

    /// Couper le code propre d'un dossier refermé demande ce code au lieu de ne rien faire ; le code tapé, il se retire.
    @MainActor
    func test_turningOffTheCodeOfAClosedFolder_asksForThatCode_thenRemovesIt() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video]))
        let model = try await phone.openKernel()
        phone.gateway.forgetTape()

        let closed = await model.turnOffOwnCode(of: .video)
        XCTAssertEqual(closed, .needsItsCode)
        XCTAssertEqual(phone.gateway.tape, [], "rien n'est parti")

        let opened = await model.unlock(code: KernelGatewayDouble.ownCode, category: .video)
        XCTAssertEqual(opened, .opened)
        phone.gateway.forgetTape()
        let removed = await model.turnOffOwnCode(of: .video)
        XCTAssertEqual(removed, .removed)
        XCTAssertEqual(model.mode(of: .video), .inherited, "\(phone.gateway.tape)")
    }

    /// « Annuler » pendant que le code se vérifie : le dossier s'est ouvert, son code ne se retire ni maintenant ni plus tard.
    func test_ownCodeRequest_cancelledWhileTheCodeIsChecked_removesNothing() {
        var request = KernelOwnCodeRequest(asked: .media(.video))
        request.asked = nil
        XCTAssertFalse(request.opened(.media(.video)))
        XCTAssertNil(request.takeReopened())
        request.asked = .media(.audio)
        XCTAssertFalse(request.opened(.media(.video)), "le code d'un autre dossier")
        XCTAssertTrue(request.opened(.media(.audio)))
        XCTAssertNil(request.asked)
        XCTAssertEqual(request.takeReopened(), .media(.audio))
        XCTAssertNil(request.takeReopened(), "une seule fois")
    }

    /// Un refus se dit : l'interrupteur resté allumé ne suffit pas.
    @MainActor
    func test_turningOffAFolderCode_refused_saysWhy() async throws {
        let phone = KernelPhone(KernelGatewayDouble(ownCodes: [.video]))
        let model = try await phone.openKernel(opening: .video)
        phone.gateway.cut("POST /me/kernel/code/finish")
        let refused = await model.turnOffOwnCode(of: .video)
        XCTAssertEqual(refused, .refused(try XCTUnwrap(model.lastError)))
        XCTAssertEqual(model.mode(of: .video), .ownCode)
    }

    @MainActor private final class ServedKind: ObservableObject {
        @Published var kind: KernelCodeKind?
        nonisolated deinit {}
    }

    private struct PadHost: View {
        @ObservedObject var served: ServedKind
        var body: some View { KernelPinPad(title: "Pave", kind: served.kind) { _, _ in } }
    }

    /// Le statut relu arrive après le pavé : il change de forme, et la bascule en propose l'autre.
    func test_pad_theKindArrivesAfterThePad_thePadFollows() {
        let served = ServedKind()
        let screen = RenderedScreen(PadHost(served: served))
        XCTAssertNotNil(screen.frame(labeled: "5"))

        served.kind = .alphanumeric

        XCTAssertTrue(waits { screen.says(String(localized: "kernel.pin.submit", defaultValue: "Valider")) })
        XCTAssertTrue(screen.says(Self.digitsSwitch))
        screen.dismount()
    }

    // MARK: - Une pause servie (#24587)

    /// Le refus porte son échéance : hors ligne juste après, l'écran de pause paraît quand même.
    func test_aServedPause_isShown_evenWhenTheRereadingFails() async throws {
        let service = MockKernelService(status: try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE","ready":true}"#.utf8)))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        // À la seconde : la date voyage en ISO 8601.
        let until = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + 3_600).rounded())
        await service.rejectNextUnlock(with: try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
        {"consecutiveFailures":3,"lockedUntil":"\(until.ISO8601Format())","destroyed":false,"attemptsBeforeNextConsequence":1,"nextFailureDestroys":false}
        """.utf8)))

        let outcome = await service.outcomeWhenTheStatusIsLostAfterTheCode { await model.unlock(code: "123456") }

        XCTAssertEqual(outcome, .paused(until))
        XCTAssertEqual(model.phase, .pausedUntil(until, failures: 3))
    }

    // MARK: - Des ouvertures interrompues (#26535)

    private static let generic = String(localized: "kernel.error.generic")

    private func interrupted(until: Date?, failures: Int = 0) throws -> KernelStatus {
        let retry = until.map { #","unlockRetryAt":"\#($0.ISO8601Format())""# } ?? ""
        return try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE","ready":true,"consecutiveFailures":\#(failures)\#(retry)}"#.utf8))
    }

    private static func inSeconds(_ seconds: TimeInterval) -> Date { Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + seconds).rounded()) }

    func test_interruptedOpenings_pauseTheKernel_untilTheServedHour_andNeverCloseAnOpenOne() throws {
        let until = Self.inSeconds(300)
        let status = try interrupted(until: until)
        XCTAssertEqual(KernelVaultModel.phase(for: status, isOpen: false), .pausedUntil(until, failures: 0, interrupted: true))
        XCTAssertEqual(KernelVaultModel.phase(for: status, isOpen: true), .open)
        guard case .locked = KernelVaultModel.phase(for: status, isOpen: false, now: until.addingTimeInterval(1)) else {
            return XCTFail("la pause finie rend le pavé, hors ligne compris")
        }
    }

    /// L'état a été lu avant la pause, et ne se relit plus ensuite : le refus la porte, il la montre.
    func test_aCodeRefusedByThatPause_showsIt_evenWhenTheRereadingFails() async throws {
        let service = MockKernelService(status: try interrupted(until: nil))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        let until = Self.inSeconds(290)
        await service.refuseNextUnlock(with: .attemptInProgress(until: until, interrupted: true))

        let outcome = await service.outcomeWhenTheStatusIsLostAfterTheCode { await model.unlock(code: "123456") }

        XCTAssertEqual(model.phase, .pausedUntil(until, failures: 0, interrupted: true))
        guard case .error(let line) = outcome else { return XCTFail("\(outcome)") }
        XCTAssertTrue(line.contains(MediaFormat.duration(300, style: .approximate)), line)
    }

    /// Une seule ouverture sans suite : le pavé reste, et dit d'attendre et combien.
    func test_oneOpeningLeftUnfinished_saysHowLongToWait() async throws {
        let service = MockKernelService(status: try interrupted(until: nil))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        for (until, wait) in [(Self.inSeconds(95), MediaFormat.duration(120, style: .approximate)), (nil, "")] {
            await service.refuseNextUnlock(with: .attemptInProgress(until: until, interrupted: false))
            guard case .error(let line) = await model.unlock(code: "123456") else { return XCTFail("un refus") }
            XCTAssertNotEqual(line, Self.generic)
            XCTAssertTrue(wait.isEmpty || line.contains(wait), line)
            guard case .locked = model.phase else { return XCTFail("\(model.phase)") }
        }
    }

    /// Le code d'un dossier attend : le Kernel ouvert reste ouvert.
    func test_aFolderThatMustWait_leavesTheOpenKernelOpen() async throws {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let service = MockKernelService(status: try interrupted(until: nil), grant: try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey()))
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()), backgroundTasks: RecordingBackgroundTasks())
        _ = await model.unlock(code: "123456")
        await service.refuseNextUnlock(with: .attemptInProgress(until: Self.inSeconds(300), interrupted: true))

        let outcome = await service.outcomeWhenTheStatusIsLostAfterTheCode { await model.unlock(code: "123456", category: .image) }
        guard case .error(let line) = outcome else { return XCTFail("un refus") }

        XCTAssertNotEqual(line, Self.generic)
        XCTAssertEqual(model.phase, .open)
    }

    func test_thePauseScreen_saysOpeningsWereInterrupted_andBlamesNobody() {
        let interrupted = String(localized: "kernel.pause.interrupted"), failed = String(localized: "kernel.pause.body", defaultValue: "\(7) essais ratés de suite. Un courriel t'a été envoyé avec l'heure, le lieu et l'appareil.")
        for isInterrupted in [true, false] {
            let screen = RenderedScreen(KernelLockoutView(until: Date().addingTimeInterval(300), failures: 7, isInterrupted: isInterrupted, onElapsed: {}, onDestroyRequest: {}))
            XCTAssertEqual(screen.says(interrupted), isInterrupted)
            XCTAssertEqual(screen.says(failed), !isInterrupted)
            XCTAssertEqual(screen.says(String(localized: "kernel.pause.notMe")), !isInterrupted)
            screen.dismount()
        }
    }

    // MARK: - Le code alphanumérique (#26080)

    /// Parti, le champ se vide et ne tient plus que ses points : le code n'est pas « trop court » pour autant.
    func test_aCodeBeingChecked_isNeverTooShort() {
        var entry = KernelPinEntry()
        XCTAssertTrue(entry.isTooShort(minimumLength: 6, holding: false))
        entry.code = "Tilleul4827"
        XCTAssertFalse(entry.isTooShort(minimumLength: 6, holding: false))
        XCTAssertEqual(entry.submit(minimumLength: 6), "Tilleul4827")
        XCTAssertFalse(entry.isTooShort(minimumLength: 6, holding: true))
        entry.clear()
        XCTAssertTrue(entry.isTooShort(minimumLength: 6, holding: true), "rien de parti : un pavé vide reste trop court")
    }

    /// Clavier ouvert, le coffre fermé est déjà là, et il tourne quand le code part.
    func test_alphanumericCode_theVaultIsThereFromTheStart() async throws {
        let status = try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE","ready":true,"codeKind":"alphanumeric"}"#.utf8))
        let service = MockKernelService(status: status)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(), backgroundTasks: RecordingBackgroundTasks())
        await model.refresh()
        await service.holdUnlockFinish()
        let screen = RenderedScreen(KernelUnlockView(model: model, info: model.lockInfo, onCancel: {}), size: CGSize(width: 402, height: 440), hostSafeArea: false)
        XCTAssertTrue(waits { screen.says(KernelVaultDoor.closed.spoken) }, "le coffre manque au-dessus du champ")
        let field = try XCTUnwrap(KernelEraseTests.fields(in: screen.root.window ?? screen.root).first)
        field.becomeFirstResponder()
        field.insertText("Tilleul4827")
        XCTAssertTrue(waits { screen.activate(labeled: String(localized: "kernel.pin.submit")) })
        await service.untilUnlockFinishWaits()

        XCTAssertTrue(waits { screen.says(KernelVaultDoor.checking.spoken) })
        await service.releaseUnlockFinish()
        screen.dismount()
    }

    // MARK: - Un Kernel effacé

    /// Une raison que cette version ne connaît pas ne se dit jamais « à ta demande ».
    func test_anErasedKernel_saysItsCause_andBlamesNobodyForAnUnknownOne() throws {
        let causes: [(json: String, cause: KernelErasureCause)] = [
            (#","reason":"FAILURES""#, .failures), (#","reason":"USER_REQUEST""#, .request), (#","reason":"EMAIL_LINK""#, .request),
            (#","reason":"AUTRE""#, .unknown), ("", .unknown),
        ]
        let at = Date(timeIntervalSince1970: 1_700_000_000)
        for (json, cause) in causes {
            let status = try MeeshyCoders.decoder(.api).decode(KernelStatus.self, from: Data(#"{"state":"DESTROYED"\#(json)}"#.utf8))
            XCTAssertEqual(KernelVaultModel.phase(for: status, isOpen: false), .destroyed(at: nil, cause: cause), json)
        }
        XCTAssertNotEqual(KernelDestroyedView.sentence(at: at, cause: .unknown), KernelDestroyedView.sentence(at: at, cause: .request))
    }

    // MARK: - « Annuler » (#22845)

    @MainActor private final class SavedCodes {
        var codes: [String] = []
        nonisolated deinit {}
    }

    private struct SheetHost: View {
        @State private var isShown = true
        let save: @MainActor (String, KernelCodeKind) async -> Bool

        var body: some View {
            Text(verbatim: "hote").sheet(isPresented: $isShown) { KernelNewCodeSheet(title: "Code-22845", save: save) }
        }
    }

    func test_cancel_leavesTheSheet_andSavesNothing() {
        let saved = SavedCodes()
        let screen = RenderedScreen(SheetHost { code, _ in saved.codes.append(code); return true })
        XCTAssertTrue(waits { screen.says("Code-22845") }, "la feuille du nouveau code est montée")

        XCTAssertTrue(screen.pressBarButton(labeled: KernelHomeCopy.cancel), "« Annuler » se touche : \(screen.labels)")

        XCTAssertTrue(waits { !screen.says("Code-22845") }, "la feuille s'est refermée")
        XCTAssertTrue(saved.codes.isEmpty)
        screen.dismount()
    }

    private func waits(_ condition: () -> Bool) -> Bool {
        let deadline = Date().addingTimeInterval(10)
        while !condition() {
            guard Date() < deadline else { return false }
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        return true
    }
}

@MainActor
private extension KernelNewCodeFlow {
    func receivingOnce(_ code: String) -> Step {
        var flow = self
        return flow.receive(code)
    }
}
