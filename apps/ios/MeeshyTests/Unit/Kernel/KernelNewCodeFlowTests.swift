import Combine
import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK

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

    func test_kindLaw_theServedKindWins_andHidesTheSwitch() {
        for served in [KernelCodeKind.digits, .alphanumeric] {
            let shown = KernelPinKindLaw.shown(served: served, chosen: .digits, typed: "")
            XCTAssertEqual(shown, served)
            XCTAssertFalse(KernelPinKindLaw.offersSwitch(served: served, shown: shown))
        }
    }

    func test_kindLaw_withoutAServedKind_theChoiceAndItsSwitchStay() {
        for chosen in [KernelCodeKind.digits, .alphanumeric] {
            XCTAssertEqual(KernelPinKindLaw.shown(served: nil, chosen: chosen, typed: "28"), chosen)
            XCTAssertTrue(KernelPinKindLaw.offersSwitch(served: nil, shown: chosen))
        }
    }

    /// La forme arrive après le pavé : un code en lettres commencé au champ y reste, avec de quoi en sortir.
    func test_kindLaw_digitsServedWhileTypingLetters_keepsTheFieldUntilItIsEmpty() {
        XCTAssertEqual(KernelPinKindLaw.shown(served: .digits, chosen: .alphanumeric, typed: "ab1"), .alphanumeric)
        XCTAssertTrue(KernelPinKindLaw.offersSwitch(served: .digits, shown: .alphanumeric))
        XCTAssertEqual(KernelPinKindLaw.shown(served: .digits, chosen: .alphanumeric, typed: "28491736"), .alphanumeric)
        XCTAssertEqual(KernelPinKindLaw.shown(served: .digits, chosen: .alphanumeric, typed: "28"), .digits)
        XCTAssertEqual(KernelPinKindLaw.shown(served: .digits, chosen: .alphanumeric, typed: ""), .digits)
    }

    private static let digitsSwitch = String(localized: "kernel.pin.useDigits", defaultValue: "Code à chiffres")
    private static let alphanumericSwitch = String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")

    func test_pad_servedAlphanumeric_showsTheField_withoutASwitch() {
        let screen = RenderedScreen(KernelPinPad(title: "Pave", kind: .alphanumeric) { _, _ in })
        XCTAssertNil(screen.frame(labeled: "5"), "aucune touche")
        XCTAssertTrue(screen.says(String(localized: "kernel.pin.submit", defaultValue: "Valider")))
        XCTAssertFalse(screen.says(Self.digitsSwitch))
        XCTAssertFalse(screen.says(Self.alphanumericSwitch))
        screen.dismount()
    }

    func test_pad_withoutAServedKind_showsTheKeys_andTheSwitch() {
        let screen = RenderedScreen(KernelPinPad(title: "Pave") { _, _ in })
        XCTAssertNotNil(screen.frame(labeled: "5"))
        XCTAssertTrue(screen.says(Self.alphanumericSwitch))
        screen.dismount()
    }

    func test_unlock_onlyTheVaultReadsTheServedKind() throws {
        let status = try JSONDecoder().decode(KernelStatus.self, from: Data(#"{"state":"ACTIVE","codeKind":"alphanumeric"}"#.utf8))
        XCTAssertEqual(KernelUnlockView.codeKind(of: status, category: nil), .alphanumeric)
        XCTAssertNil(KernelUnlockView.codeKind(of: status, category: .image))
        XCTAssertNil(KernelUnlockView.codeKind(of: nil, category: nil))
    }

    @MainActor private final class ServedKind: ObservableObject {
        @Published var kind: KernelCodeKind?
        nonisolated deinit {}
    }

    private struct PadHost: View {
        @ObservedObject var served: ServedKind
        var body: some View { KernelPinPad(title: "Pave", kind: served.kind) { _, _ in } }
    }

    /// Le statut relu arrive après le pavé : il change de forme, et la bascule s'en va.
    func test_pad_theKindArrivesAfterThePad_thePadFollows() {
        let served = ServedKind()
        let screen = RenderedScreen(PadHost(served: served))
        XCTAssertNotNil(screen.frame(labeled: "5"))

        served.kind = .alphanumeric

        XCTAssertTrue(waits { screen.says(String(localized: "kernel.pin.submit", defaultValue: "Valider")) })
        XCTAssertFalse(screen.says(Self.digitsSwitch))
        screen.dismount()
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
