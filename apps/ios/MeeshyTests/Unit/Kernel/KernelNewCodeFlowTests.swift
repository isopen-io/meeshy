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
        }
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
        await service.failStatusReads()
        // À la seconde : la date voyage en ISO 8601.
        let until = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + 3_600).rounded())
        await service.rejectNextUnlock(with: try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
        {"consecutiveFailures":3,"lockedUntil":"\(until.ISO8601Format())","destroyed":false,"attemptsBeforeNextConsequence":1,"nextFailureDestroys":false}
        """.utf8)))

        let outcome = await model.unlock(code: "123456")

        XCTAssertEqual(outcome, .paused(until))
        XCTAssertEqual(model.phase, .pausedUntil(until, failures: 3))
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

        XCTAssertTrue(screen.activate(labeled: KernelHomeCopy.cancel), "« Annuler » se touche")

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
