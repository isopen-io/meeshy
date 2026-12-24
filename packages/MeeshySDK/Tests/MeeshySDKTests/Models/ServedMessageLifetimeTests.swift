import Testing
import Foundation
@testable import MeeshySDK

/// #26334 — la durée de vie qu'un message porte, et ce que l'appareil en garde
/// quand une charge arrive par-dessus la ligne qu'il tient.
@Suite("ServedMessageLifetime — la durée gravée et son échéance commune (#26334)")
struct ServedMessageLifetimeTests {

    private static let hour = 3_600
    private static let sent = Date(timeIntervalSince1970: 1_798_000_000)

    private static func lifetime(_ seconds: Int = hour, endsAt: Date? = nil) throws -> ServedMessageLifetime {
        try #require(ServedMessageLifetime(seconds: seconds, endsAt: endsAt))
    }

    @Test("une échéance sans durée n'est pas une durée de vie, ni une durée nulle ou négative")
    func nothingWithoutADuration() {
        #expect(ServedMessageLifetime(seconds: nil, endsAt: Self.sent) == nil)
        #expect(ServedMessageLifetime(seconds: 0, endsAt: Self.sent) == nil)
        #expect(ServedMessageLifetime(seconds: -60, endsAt: nil) == nil)
        #expect(ServedMessageLifetime(seconds: 60, endsAt: nil)?.seconds == 60)
    }

    @Test("à l'instant de l'échéance le message est parti ; sans échéance, il reste")
    func endsAtItsDeadline() throws {
        let deadline = Self.sent.addingTimeInterval(3_600)
        #expect(try Self.lifetime(endsAt: deadline).hasEnded(at: deadline))
        #expect(try Self.lifetime(endsAt: deadline).hasEnded(at: deadline.addingTimeInterval(-1)) == false)
        #expect(try Self.lifetime().hasEnded(at: Self.sent.addingTimeInterval(10 * 365 * 86_400)) == false)
    }

    @Test("tant que la commune n'est pas servie, l'échéance se compte depuis la réception")
    func countsFromTheReception() throws {
        let received = Self.sent.addingTimeInterval(120)
        #expect(try Self.lifetime().counted(from: received).endsAt == received.addingTimeInterval(3_600))
        #expect(try Self.lifetime().counted(from: nil).endsAt == nil)
        let served = Self.sent.addingTimeInterval(600)
        #expect(try Self.lifetime(endsAt: served).counted(from: received).endsAt == served, "une échéance servie ne se recompte pas")
    }

    @Test("une charge qui tait la durée n'y touche pas")
    func aSilentPayloadKeepsWhatIsHeld() throws {
        let held = try Self.lifetime(endsAt: Self.sent)
        #expect(ServedMessageLifetime.adopted(nil, over: held, rewritten: false) == held)
        #expect(ServedMessageLifetime.adopted(nil, over: nil, rewritten: false) == nil)
    }

    @Test("une échéance servie remplace celle qu'on tenait")
    func aServedDeadlineWins() throws {
        let counted = try Self.lifetime(endsAt: Self.sent.addingTimeInterval(4_000))
        let served = try Self.lifetime(endsAt: Self.sent.addingTimeInterval(3_600))
        #expect(ServedMessageLifetime.adopted(served, over: counted, rewritten: false) == served)
        #expect(ServedMessageLifetime.adopted(served, over: nil, rewritten: false) == served)
    }

    @Test("une échéance encore attendue n'efface pas celle de la même durée")
    func anAwaitedDeadlineErasesNothing() throws {
        let held = try Self.lifetime(endsAt: Self.sent.addingTimeInterval(3_600))
        #expect(ServedMessageLifetime.adopted(try Self.lifetime(), over: held, rewritten: false) == held)
        let other = try Self.lifetime(7_200)
        #expect(ServedMessageLifetime.adopted(other, over: held, rewritten: false) == other, "une autre durée repart de zéro")
    }

    @Test("une ligne que le serveur réécrit fait foi, durée retirée comprise")
    func aRewrittenLineIsAuthoritative() throws {
        let held = try Self.lifetime(endsAt: Self.sent.addingTimeInterval(3_600))
        let served = try Self.lifetime()
        #expect(ServedMessageLifetime.adopted(served, over: held, rewritten: true) == served)
        #expect(ServedMessageLifetime.adopted(nil, over: held, rewritten: true) == nil)
    }

    @Test("le cache la rend telle qu'il l'a prise")
    func survivesTheCache() throws {
        for lifetime in [try Self.lifetime(), try Self.lifetime(endsAt: Self.sent)] {
            let again = try JSONDecoder().decode(ServedMessageLifetime.self, from: JSONEncoder().encode(lifetime))
            #expect(again == lifetime)
        }
    }
}
