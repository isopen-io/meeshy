import Foundation
import Testing
@testable import MeeshySDK

/// #17253 — LA VOIX ARRIVE EN MOINS DE 250 MS APRÈS L'APPUI. Le fragmenter
/// iOS attendait ~120 ms de voix avant de rien émettre : le premier son
/// attendait donc un fragment complet. Attendu : un PREMIER fragment court dès
/// la première trame AAC (~21 ms), les suivants reprenant le rythme de 120 ms
/// (`TalkieContract.fragmentDuration`, inchangé).
struct TalkieFirstFragmentLatency17253Tests {

    private static let start = Date(timeIntervalSince1970: 1_000)
    private static let frameDuration: TimeInterval = 1024.0 / 48_000

    @Test func laPremiereTrame_emetDejaUnFragmentCourt() {
        var fragmenter = TalkieFragmenter()

        let completed = fragmenter.append(Data(repeating: 7, count: 10), duration: Self.frameDuration, at: Self.start)

        #expect(completed.count == 1)
        #expect(completed.first?.data.count == 10)
        #expect(completed.first?.duration == Self.frameDuration)
        #expect(completed.first?.capturedAt == Self.start)
        #expect(fragmenter.flush() == nil)
    }

    @Test func apresLePremierFragmentCourt_leSuivantAttend120MsDeVoix() {
        var fragmenter = TalkieFragmenter()
        _ = fragmenter.append(Data(repeating: 1, count: 10), duration: Self.frameDuration, at: Self.start)

        // 5 trames : 5 × 21,33 ms ≈ 106,7 ms — pas encore un fragment.
        let early = (0..<5).map { index in
            fragmenter.append(Data(repeating: UInt8(index), count: 10), duration: Self.frameDuration, at: Self.start.addingTimeInterval(1 + Double(index)))
        }
        #expect(early.allSatisfy(\.isEmpty))

        // La 6e trame porte le fragment à ≈ 128 ms : il part, horodaté de sa première trame.
        let sixth = fragmenter.append(Data(repeating: 9, count: 10), duration: Self.frameDuration, at: Self.start.addingTimeInterval(6))
        #expect(sixth.count == 1)
        #expect(sixth.first?.data.count == 60)
        #expect(abs((sixth.first?.duration ?? 0) - 6 * Self.frameDuration) < 0.000_001)
        #expect(sixth.first?.capturedAt == Self.start.addingTimeInterval(1))
        #expect(fragmenter.flush() == nil)
    }

    @Test func uneTrameVide_neConsommePasLePremierFragment() {
        var fragmenter = TalkieFragmenter()

        #expect(fragmenter.append(Data(), duration: Self.frameDuration, at: Self.start).isEmpty)

        let completed = fragmenter.append(Data(repeating: 3, count: 10), duration: Self.frameDuration, at: Self.start)
        #expect(completed.count == 1)
        #expect(completed.first?.data.count == 10)
    }

    @Test func lePremierFragmentCourt_neFaitPasDepasserLePlafondDOctetsDesSuivants() {
        var fragmenter = TalkieFragmenter(maxChunkBytes: 25, fragmentDuration: 1_000)

        let first = fragmenter.append(Data(count: 10), duration: 0.01, at: Self.start)
        #expect(first.map(\.data.count) == [10])

        #expect(fragmenter.append(Data(count: 10), duration: 0.01, at: Self.start).isEmpty)
        #expect(fragmenter.append(Data(count: 10), duration: 0.01, at: Self.start.addingTimeInterval(1)).isEmpty)
        #expect(fragmenter.flush()?.data.count == 20)
    }
}
