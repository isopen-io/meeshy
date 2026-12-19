import XCTest
@testable import Meeshy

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
}

@MainActor
private extension KernelNewCodeFlow {
    func receivingOnce(_ code: String) -> Step {
        var flow = self
        return flow.receive(code)
    }
}
