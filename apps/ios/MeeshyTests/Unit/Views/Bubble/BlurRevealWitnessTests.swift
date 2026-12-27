import Combine
import XCTest
@testable import Meeshy

/// #22908 — le témoin des flous levés À L'ÉCRAN. La mémoire de la session (`BlurRevealMemory`) dit qu'un flou a
/// été levé une fois ; ce témoin dit qu'il l'est ENCORE : il oublie le message dès que le voile revient ou que la
/// bulle quitte l'écran. C'est lui que les réponses suggérées lisent, pour qu'un flou re-voilé sorte du contexte.
@MainActor
final class BlurRevealWitnessTests: XCTestCase {

    private func makeSUT() -> (controller: BubbleBlurRevealController, witness: BlurRevealWitness) {
        let witness = BlurRevealWitness()
        let controller = BubbleBlurRevealController(
            reveals: BlurRevealMemory(currentAccountId: { "64f0c0ffee0000000000b002" }),
            witness: witness
        )
        return (controller, witness)
    }

    private func reveal(_ messageId: String, on controller: BubbleBlurRevealController) {
        controller.requestReveal(
            request: .init(messageId: messageId, isViewOnce: false),
            consumeViewOnce: nil,
            reduceMotion: true
        )
    }

    func test_requestReveal_blurredMessage_witnessesTheReveal() {
        let (controller, witness) = makeSUT()

        reveal("m1", on: controller)

        XCTAssertEqual(witness.revealed.value, ["m1"])
        controller.cancel()
    }

    func test_requestReveal_veilComesBack_witnessForgetsTheMessage() {
        let (controller, witness) = makeSUT()
        controller.setVisibilityDuration(0.01)
        let veiled = expectation(description: "le voile revient")
        reveal("m1", on: controller)
        let token = witness.revealed.dropFirst().filter(\.isEmpty).sink { _ in veiled.fulfill() }

        wait(for: [veiled], timeout: 5)

        XCTAssertFalse(controller.isRevealed)
        token.cancel()
    }

    func test_cancel_bubbleLeavesTheScreen_witnessForgetsTheMessage() {
        let (controller, witness) = makeSUT()
        reveal("m1", on: controller)

        controller.cancel()

        XCTAssertEqual(witness.revealed.value, [])
    }

    func test_cancel_anotherBubbleStillRevealed_keepsItsWitness() {
        let witness = BlurRevealWitness()
        let memory = BlurRevealMemory(currentAccountId: { "64f0c0ffee0000000000b002" })
        let first = BubbleBlurRevealController(reveals: memory, witness: witness)
        let second = BubbleBlurRevealController(reveals: memory, witness: witness)
        reveal("m1", on: first)
        reveal("m2", on: second)

        first.cancel()

        XCTAssertEqual(witness.revealed.value, ["m2"])
        second.cancel()
    }

    func test_cancel_neverRevealed_publishesNothing() {
        let (controller, witness) = makeSUT()
        var publications = 0
        let token = witness.revealed.dropFirst().sink { _ in publications += 1 }

        controller.cancel()

        XCTAssertEqual(publications, 0)
        token.cancel()
    }
}
