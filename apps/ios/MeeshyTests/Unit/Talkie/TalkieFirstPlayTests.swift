import XCTest
@testable import Meeshy

/// Le premier son d'un talkie reçu (#17094) : la gigue n'est due qu'à un moteur froid. Un moteur déjà chaud
/// joue sans attendre ; un moteur qu'il faut lever garde le tampon de 80 ms.
@MainActor
final class TalkieFirstPlayTests: XCTestCase {

    func test_firstPlayDelay_engineWarm_playsWithoutWaiting() {
        XCTAssertEqual(TalkieVoicePlayer.firstPlayDelay(engineWarm: true), 0)
    }

    func test_firstPlayDelay_engineCold_keepsTheJitterBuffer() {
        XCTAssertEqual(TalkieVoicePlayer.firstPlayDelay(engineWarm: false), 0.08)
    }
}
