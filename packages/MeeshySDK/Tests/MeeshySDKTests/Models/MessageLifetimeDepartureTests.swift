import Testing
import Foundation
@testable import MeeshySDK

/// #26334 — un message au bout de sa durée de vie quitte l'appareil sans
/// laisser de trace ; une flamme ou une vue unique garde sa propre fin.
@Suite("MessageLifetimeDeparture — quand un message s'en va, et comment (#26334)")
struct MessageLifetimeDepartureTests {

    private static let now = Date(timeIntervalSince1970: 1_798_000_000)
    private static let past = now.addingTimeInterval(-1)
    private static let later = now.addingTimeInterval(60)

    private static func lifetime(endsAt: Date? = nil) throws -> ServedMessageLifetime {
        try #require(ServedMessageLifetime(seconds: 3_600, endsAt: endsAt))
    }

    private static func hasLeft(
        _ lifetime: ServedMessageLifetime?, leavesAt: Date? = nil, deletedAt: Date? = nil, hasItsOwnEnd: Bool = false
    ) -> Bool {
        MessageLifetimeDeparture.hasLeft(
            lifetime: lifetime, leavesAt: leavesAt, deletedAt: deletedAt, hasItsOwnEnd: hasItsOwnEnd, at: now
        )
    }

    @Test("à son échéance, pile, le message est parti ; avant, il est là")
    func leavesAtItsDeadline() throws {
        let lifetime = try Self.lifetime()
        #expect(Self.hasLeft(lifetime, leavesAt: Self.now))
        #expect(Self.hasLeft(lifetime, leavesAt: Self.past))
        #expect(Self.hasLeft(lifetime, leavesAt: Self.later) == false)
        #expect(Self.hasLeft(lifetime) == false, "une réception est attendue")
    }

    @Test("annoncé expiré ou supprimé avant l'heure, il part aussi")
    func leavesWhenAnnounced() throws {
        #expect(Self.hasLeft(try Self.lifetime(), leavesAt: Self.later, deletedAt: Self.past))
        #expect(Self.hasLeft(try Self.lifetime(), deletedAt: Self.past))
    }

    @Test("une flamme ou une vue unique annoncée garde sa fin à elle, jusqu'à ce que la durée de vie passe")
    func aFlameKeepsItsOwnEnd() throws {
        let lifetime = try Self.lifetime()
        #expect(Self.hasLeft(lifetime, leavesAt: Self.later, deletedAt: Self.past, hasItsOwnEnd: true) == false)
        #expect(Self.hasLeft(lifetime, leavesAt: Self.past, deletedAt: Self.past, hasItsOwnEnd: true))
        #expect(MessageLifetimeDeparture.leavesInSilence(lifetime, hasItsOwnEnd: false))
        #expect(MessageLifetimeDeparture.leavesInSilence(lifetime, hasItsOwnEnd: true) == false)
    }

    @Test("un message d'avant le réglage ne change en rien")
    func anOldMessageIsUntouched() {
        #expect(Self.hasLeft(nil, leavesAt: Self.past, deletedAt: Self.past) == false)
        #expect(MessageLifetimeDeparture.leavesInSilence(nil, hasItsOwnEnd: false) == false)
    }

    @Test("sa propre fin ne se cherche que pour un message annoncé à durée de vie")
    func theOwnEndIsReadLast() throws {
        var reads = 0
        func ownEnd() -> Bool { reads += 1; return false }
        let lifetime = try Self.lifetime()
        _ = MessageLifetimeDeparture.hasLeft(lifetime: nil, leavesAt: nil, deletedAt: Self.past, hasItsOwnEnd: ownEnd(), at: Self.now)
        _ = MessageLifetimeDeparture.hasLeft(lifetime: lifetime, leavesAt: Self.past, deletedAt: Self.past, hasItsOwnEnd: ownEnd(), at: Self.now)
        _ = MessageLifetimeDeparture.hasLeft(lifetime: lifetime, leavesAt: Self.later, deletedAt: nil, hasItsOwnEnd: ownEnd(), at: Self.now)
        #expect(reads == 0)
        _ = MessageLifetimeDeparture.hasLeft(lifetime: lifetime, leavesAt: Self.later, deletedAt: Self.past, hasItsOwnEnd: ownEnd(), at: Self.now)
        #expect(reads == 1)
    }

    @Test("le réveil est borné : une durée va jusqu'à cinq ans, l'heure de l'appareil peut changer")
    func theWaitIsBounded() {
        func wait(_ seconds: TimeInterval) -> TimeInterval? {
            MessageLifetimeDeparture.wait(until: Self.now.addingTimeInterval(seconds), from: Self.now)
        }
        #expect(wait(90) == 90)
        #expect(wait(5 * 365 * 86_400) == MessageLifetimeDeparture.longestWait)
        #expect(wait(-10) == 0, "une échéance déjà passée ne fait pas attendre")
        #expect(MessageLifetimeDeparture.wait(until: nil, from: Self.now) == nil, "rien à attendre")
    }

    @Test("la citation d'un message échu a la forme d'une flamme morte, sans sa marque")
    func aSealedQuoteWithoutAFlame() {
        func seals(deletedAt: Date?, expiresAt: Date?, isFlame: Bool) -> Bool {
            MessageLifetimeDeparture.sealsQuote(deletedAt: deletedAt, expiresAt: expiresAt, isFlame: isFlame)
        }
        #expect(seals(deletedAt: Self.past, expiresAt: Self.past, isFlame: false))
        #expect(seals(deletedAt: Self.past, expiresAt: Self.past, isFlame: true) == false, "une flamme morte se dit")
        #expect(seals(deletedAt: Self.past, expiresAt: nil, isFlame: false) == false, "une suppression se dit")
        #expect(seals(deletedAt: nil, expiresAt: Self.later, isFlame: false) == false, "le cité vit encore")
    }
}
