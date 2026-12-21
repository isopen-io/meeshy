import Combine
import MeeshySDK
import MeeshyUI
import XCTest
@testable import Meeshy

/// Chaque voix du talkie a ses propres bandes (#20531) : le registre les garde par personne ET par sens, lissées
/// bande par bande, et ne publie que qui parle et dans quel sens.
@MainActor
final class TalkieVoiceStageTests: XCTestCase {

    private static let startedAt = Date(timeIntervalSince1970: 1_800_000_000)
    private static let zeros = [Float](repeating: 0, count: TalkieSpectrumAnalyzer.bandCount)
    private static let full = [Float](repeating: 1, count: TalkieSpectrumAnalyzer.bandCount)

    func test_bands_twoSpeakers_stayPerPerson() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        stage.begin(userId: "b", direction: .incoming, at: Self.startedAt)

        stage.push(userId: "a", direction: .incoming, bands: Self.full)
        stage.push(userId: "b", direction: .incoming, bands: Self.zeros)

        XCTAssertEqual(stage.bands(for: "b"), Self.zeros)
        XCTAssertTrue(stage.bands(for: "a").allSatisfy { $0 > 0 })
    }

    func test_push_bothDirectionsSamePerson_doNotOverwrite() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "bob", direction: .outgoing, at: Self.startedAt)
        stage.begin(userId: "bob", direction: .incoming, at: Self.startedAt.addingTimeInterval(1))

        stage.push(userId: "bob", direction: .outgoing, bands: Self.full)
        stage.push(userId: "bob", direction: .incoming, bands: Self.zeros)

        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "bob", direction: .outgoing).first), 0.55, accuracy: 1e-6)
        XCTAssertEqual(stage.bands(for: "bob", direction: .incoming), Self.zeros)
        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "bob").first), 0.55, accuracy: 1e-6, "max des deux sens")
        XCTAssertEqual(stage.direction(for: "bob"), .outgoing)
        XCTAssertEqual(stage.startedAt(for: "bob"), Self.startedAt)
    }

    func test_end_oneDirection_keepsTheOther() {
        let stage = TalkieVoiceStage()
        let heard = Self.startedAt.addingTimeInterval(2)
        stage.begin(userId: "bob", direction: .outgoing, at: Self.startedAt)
        stage.begin(userId: "bob", direction: .incoming, at: heard)
        stage.push(userId: "bob", direction: .incoming, bands: Self.full)

        stage.end(userId: "bob", direction: .outgoing)

        XCTAssertEqual(stage.direction(for: "bob"), .incoming)
        XCTAssertEqual(stage.startedAt(for: "bob"), heard)
        XCTAssertTrue(stage.bands(for: "bob").allSatisfy { $0 > 0 })
        XCTAssertEqual(stage.bands(for: "bob", direction: .outgoing), Self.zeros)
    }

    func test_end_clearsBandsAndDirection() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .outgoing, at: Self.startedAt)
        stage.push(userId: "a", direction: .outgoing, bands: Self.full)

        stage.end(userId: "a", direction: .outgoing)

        XCTAssertEqual(stage.bands(for: "a"), Self.zeros)
        XCTAssertNil(stage.direction(for: "a"))
        XCTAssertNil(stage.startedAt(for: "a"))
    }

    func test_push_smoothing_attackFastReleaseSlow() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)

        stage.push(userId: "a", direction: .incoming, bands: Self.full)
        let attacked = try XCTUnwrap(stage.bands(for: "a").first)
        stage.push(userId: "a", direction: .incoming, bands: Self.zeros)
        let released = try XCTUnwrap(stage.bands(for: "a").first)

        XCTAssertEqual(attacked, 0.55, accuracy: 1e-6)
        XCTAssertEqual(released, 0.55 * (1 - 0.12), accuracy: 1e-6)
    }

    func test_bands_unknownUser_returns120Zeros() {
        let stage = TalkieVoiceStage()

        XCTAssertEqual(stage.bands(for: "personne"), Self.zeros)
        XCTAssertEqual(stage.bands(for: "personne", direction: .incoming), Self.zeros)
        XCTAssertEqual(stage.bands(for: "personne").count, 120)
    }

    func test_begin_recordsDirectionAndStart() {
        let stage = TalkieVoiceStage()

        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)

        XCTAssertEqual(stage.direction(for: "a"), .incoming)
        XCTAssertEqual(stage.startedAt(for: "a"), Self.startedAt)
    }

    /// Un tampon du fil audio qui arrive après la fin ne rouvre pas la voix.
    func test_push_afterEnd_isIgnored() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        stage.end(userId: "a", direction: .incoming)

        stage.push(userId: "a", direction: .incoming, bands: Self.full)

        XCTAssertEqual(stage.bands(for: "a"), Self.zeros)
        XCTAssertNil(stage.direction(for: "a"))
    }

    func test_push_otherDirection_isIgnored() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "bob", direction: .incoming, at: Self.startedAt)

        stage.push(userId: "bob", direction: .outgoing, bands: Self.full)

        XCTAssertEqual(stage.bands(for: "bob"), Self.zeros)
    }

    func test_bands_beforeFrameTime_returnsPreviousFrame() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        stage.push(userId: "a", direction: .incoming, bands: Self.full, at: 1)
        stage.push(userId: "a", direction: .incoming, bands: Self.zeros, at: 2)

        XCTAssertEqual(stage.bands(for: "a", now: 0.5), Self.zeros, "aucune trame n'est encore due")
        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "a", now: 1.5).first), 0.55, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "a", direction: .incoming, now: 1.9).first), 0.55, accuracy: 1e-6)
        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "a", now: 2).first), 0.55 * (1 - 0.12), accuracy: 1e-6)
    }

    func test_bands_afterAllFrames_returnsLatest() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        [1.0, 2.0, 3.0].forEach { stage.push(userId: "a", direction: .incoming, bands: Self.full, at: $0) }

        let latest = try XCTUnwrap(stage.bands(for: "a", now: 10).first)

        let expected: Float = [Float](repeating: 1, count: 3).reduce(0) { TalkieWaveLaw.smoothed(previous: $0, target: $1) }
        XCTAssertEqual(latest, expected, accuracy: 1e-6)
        XCTAssertEqual(stage.frameTimes(for: "a", direction: .incoming), [])
    }

    func test_ring_overflow_keepsTheNewestFrames() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        let capacity = TalkieVoiceStage.ringCapacity

        (1...capacity + 2).forEach { stage.push(userId: "a", direction: .incoming, bands: Self.full, at: TimeInterval($0)) }

        XCTAssertEqual(stage.frameTimes(for: "a", direction: .incoming), (3...capacity + 2).map(TimeInterval.init))
        XCTAssertEqual(stage.receivedFrames(for: "a", direction: .incoming), capacity + 2)
    }

    /// Une rafale plus longue que l'anneau ne perd aucun spectre : les trames écrasées ont été lissées d'avance.
    func test_ring_overflow_smoothsTheOverwrittenFramesFirst() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        let capacity = TalkieVoiceStage.ringCapacity
        stage.push(userId: "a", direction: .incoming, bands: Self.full, at: 1)
        (2...capacity + 1).forEach { stage.push(userId: "a", direction: .incoming, bands: Self.zeros, at: TimeInterval($0)) }

        let after = try XCTUnwrap(stage.bands(for: "a", now: 1_000).first)

        XCTAssertEqual(after, 0.55 * pow(1 - 0.12, Float(capacity)), accuracy: 1e-6)
    }

    /// Une voix reçue en Bluetooth se date 250 ms dans le futur : une rafale de trames à venir, plus longue que huit
    /// fenêtres, ne doit pas faire lire avant l'heure une trame qui n'a pas encore sonné.
    func test_ring_futureFramesUnderAnOutputDelay_areNotServedBeforeTheyAreDue() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        let window = 1024.0 / 48_000
        let now = 100.0
        stage.push(userId: "a", direction: .incoming, bands: Self.zeros, at: now - window)
        (0..<16).forEach { stage.push(userId: "a", direction: .incoming, bands: Self.full, at: now + 0.25 + Double($0) * window) }

        XCTAssertEqual(stage.bands(for: "a", now: now), Self.zeros, "aucune trame dont l'heure est passée n'est pleine")
        XCTAssertEqual(stage.frameTimes(for: "a", direction: .incoming).count, 16)
    }

    func test_ring_capacityCoversTheLongestOutputDelayAndTheReadLag() {
        let window = 1024.0 / 48_000
        let needed = (TalkieVoiceProcessor.maxOutputDelay + TalkieVoiceStage.readLag) / window
        XCTAssertGreaterThan(Double(TalkieVoiceStage.ringCapacity), needed)
    }

    func test_observer_beginAndEnd_publishesWhoSpeaksAndWhichWay() {
        let stage = TalkieVoiceStage()
        let observer = TalkieVoiceStageObserver(stage: stage)
        XCTAssertEqual(observer.voices, [])

        stage.begin(userId: "a", direction: .outgoing, at: Self.startedAt)
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        stage.begin(userId: "b", direction: .incoming, at: Self.startedAt)
        XCTAssertEqual(observer.voices, [
            TalkieVoiceKey(userId: "a", direction: .outgoing),
            TalkieVoiceKey(userId: "a", direction: .incoming),
            TalkieVoiceKey(userId: "b", direction: .incoming),
        ])

        stage.end(userId: "a", direction: .outgoing)
        XCTAssertEqual(observer.voices, [
            TalkieVoiceKey(userId: "a", direction: .incoming),
            TalkieVoiceKey(userId: "b", direction: .incoming),
        ])
    }

    /// Le bouton du talkie d'une personne ne se redessine pas quand une autre parle.
    func test_observerOfOnePerson_publishesNothingWhenSomeoneElseSpeaks() {
        let stage = TalkieVoiceStage()
        let observer = TalkieVoiceStageObserver(stage: stage, userId: "a")
        var publications = 0
        let subscription = observer.objectWillChange.sink { publications += 1 }

        stage.begin(userId: "b", direction: .incoming, at: Self.startedAt)
        XCTAssertEqual(publications, 0)

        stage.begin(userId: "a", direction: .outgoing, at: Self.startedAt)
        XCTAssertEqual(observer.voices, [TalkieVoiceKey(userId: "a", direction: .outgoing)])
        XCTAssertEqual(publications, 1)
        subscription.cancel()
    }

    func test_observer_startsFromTheVoicesAlreadyInProgress() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)

        let observer = TalkieVoiceStageObserver(stage: stage)

        XCTAssertEqual(observer.voices, [TalkieVoiceKey(userId: "a", direction: .incoming)])
    }

    func test_observer_push_publishesNothing() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "a", direction: .incoming, at: Self.startedAt)
        let observer = TalkieVoiceStageObserver(stage: stage)
        var publications = 0
        let subscription = observer.objectWillChange.sink { publications += 1 }

        stage.push(userId: "a", direction: .incoming, bands: Self.full)
        stage.push(userId: "a", direction: .incoming, bands: Self.zeros)

        XCTAssertEqual(publications, 0)
        XCTAssertEqual(observer.voices, [TalkieVoiceKey(userId: "a", direction: .incoming)])
        subscription.cancel()
    }

    // MARK: - Deux talkies du même expéditeur se chevauchent

    /// Le second talkie d'Alice commence avant que le premier ait fini de sonner : la fin du premier ne coupe pas le
    /// second, et la voix garde l'heure de son premier début.
    func test_end_afterTwoBegins_keepsTheVoiceUntilTheSecondEnd() throws {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt)
        stage.push(userId: "alice", direction: .incoming, bands: Self.full, at: 1)
        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt.addingTimeInterval(3))

        stage.end(userId: "alice", direction: .incoming)

        XCTAssertEqual(stage.direction(for: "alice"), .incoming)
        XCTAssertEqual(stage.startedAt(for: "alice"), Self.startedAt)
        XCTAssertEqual(try XCTUnwrap(stage.bands(for: "alice", now: 2).first), 0.55, accuracy: 1e-6, "l'anneau est gardé")

        stage.end(userId: "alice", direction: .incoming)

        XCTAssertNil(stage.direction(for: "alice"))
        XCTAssertEqual(stage.bands(for: "alice"), Self.zeros)
    }

    func test_end_moreEndsThanBegins_staysClosed() {
        let stage = TalkieVoiceStage()
        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt)
        stage.end(userId: "alice", direction: .incoming)
        stage.end(userId: "alice", direction: .incoming)

        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt)
        stage.end(userId: "alice", direction: .incoming)

        XCTAssertNil(stage.direction(for: "alice"))
    }

    func test_overlappingVoices_publishOnlyOnFirstBeginAndLastEnd() {
        let stage = TalkieVoiceStage()
        let casts = Locked<[TalkieVoiceStage.Cast]>([])
        stage.subscribe(UUID()) { cast in casts.mutate { $0.append(cast) } }
        let observer = TalkieVoiceStageObserver(stage: stage)
        var publications = 0
        let subscription = observer.objectWillChange.sink { publications += 1 }

        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt)
        stage.begin(userId: "alice", direction: .incoming, at: Self.startedAt)
        stage.end(userId: "alice", direction: .incoming)
        stage.end(userId: "alice", direction: .incoming)

        XCTAssertEqual(casts.read { $0.map(\.voices) }, [[TalkieVoiceKey(userId: "alice", direction: .incoming)], []])
        XCTAssertEqual(publications, 2)
        XCTAssertEqual(observer.voices, [])
        subscription.cancel()
    }
}
