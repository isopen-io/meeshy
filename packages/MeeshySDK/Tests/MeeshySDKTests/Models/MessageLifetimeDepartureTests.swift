import Testing
import Foundation
@testable import MeeshySDK

/// #26334 — un message au bout de sa durée de vie quitte l'appareil sans
/// laisser de trace ; une flamme garde sa propre fin, qui se voit.
@Suite("MessageLifetimeDeparture — quand un message s'en va, et comment (#26334)")
struct MessageLifetimeDepartureTests {

    private static let now = Date(timeIntervalSince1970: 1_798_000_000)
    private static let past = now.addingTimeInterval(-1)
    private static let later = now.addingTimeInterval(60)

    private static func lifetime(endsAt: Date? = nil) throws -> ServedMessageLifetime {
        try #require(ServedMessageLifetime(seconds: 3_600, endsAt: endsAt))
    }

    private static func endsSilently(
        _ lifetime: ServedMessageLifetime?, isFlame: Bool = false, holdsViewOnce: Bool = false, diesWithItsQuote: Bool = false
    ) -> Bool {
        MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            lifetime, isFlame: isFlame, holdsViewOnce: holdsViewOnce, at: now, diesWithItsQuote: diesWithItsQuote
        )
    }

    // MARK: - Annoncé expiré

    @Test("annoncé expiré, il part sans trace, même quand rien ici ne dit sa durée")
    func endsSilentlyWhenAnnounced() throws {
        #expect(Self.endsSilently(try Self.lifetime()))
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.later)))
        #expect(Self.endsSilently(nil), "la bulle pré-enregistrée par l'extension ignore la sienne")
    }

    @Test("une flamme garde sa fin à elle, jusqu'à ce que la durée de vie passe")
    func aFlameKeepsItsOwnEnd() throws {
        #expect(Self.endsSilently(nil, isFlame: true) == false)
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.later), isFlame: true) == false)
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.now), isFlame: true), "à l'heure, pile, il est parti")
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.past), isFlame: true))
    }

    @Test("une vue unique ne part sans trace que si sa durée de vie est connue")
    func aViewOnceNeedsAKnownLifetime() throws {
        #expect(Self.endsSilently(nil, holdsViewOnce: true) == false)
        #expect(Self.endsSilently(try Self.lifetime(), holdsViewOnce: true))
    }

    @Test("une réponse que la flamme citée emporte n'est pas au bout de sa durée de vie")
    func aReplyThatDiesWithItsQuote() throws {
        #expect(Self.endsSilently(nil, diesWithItsQuote: true) == false)
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.later), diesWithItsQuote: true) == false)
        #expect(Self.endsSilently(try Self.lifetime(endsAt: Self.past), diesWithItsQuote: true))
    }

    @Test("ce que la citation emporte se cherche en dernier : c'est une remontée de la chaîne")
    func theQuoteIsReadLast() throws {
        var reads = 0
        func dies() -> Bool { reads += 1; return false }
        let lifetime = try Self.lifetime(), over = try Self.lifetime(endsAt: Self.past)
        _ = MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            over, isFlame: false, holdsViewOnce: false, at: Self.now, diesWithItsQuote: dies())
        _ = MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            lifetime, isFlame: true, holdsViewOnce: false, at: Self.now, diesWithItsQuote: dies())
        _ = MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            nil, isFlame: false, holdsViewOnce: true, at: Self.now, diesWithItsQuote: dies())
        #expect(reads == 0)
        _ = MessageLifetimeDeparture.endsSilentlyWhenAnnounced(
            lifetime, isFlame: false, holdsViewOnce: false, at: Self.now, diesWithItsQuote: dies())
        #expect(reads == 1)
    }

    // MARK: - Au fil

    private static func message(_ id: String = "m-1", _ set: (inout MeeshyMessage) -> Void = { _ in }) -> MeeshyMessage {
        var message = MeeshyMessage(id: id, conversationId: "c-1", content: "Bonjour", createdAt: now)
        set(&message)
        return message
    }

    private static func endsSilently(_ message: MeeshyMessage, among thread: [MeeshyMessage] = []) -> Bool {
        let thread = QuoteCascade.MessageThread(thread + [message], ledger: NoLedger(), now: now)
        return message.endsSilentlyWhenAnnounced(in: thread, at: now)
    }

    private struct NoLedger: EphemeralReceiptRecording {
        func firstReception(of messageId: String) -> Date? { nil }
        func noteReception(of messageId: String, at date: Date) -> Date { date }
        func destruction(of messageId: String) -> Date? { nil }
        func noteDestruction(of messageId: String, at date: Date) {}
    }

    @Test("une flamme se reconnaît à sa marque, à sa durée ou à son échéance")
    func whatAFlameIs() {
        let flames = [
            Self.message { $0.effects.flags = .ephemeral }, Self.message { $0.effects.flags = .ephemeralAfterRead },
            Self.message { $0.effects.ephemeralDuration = 30 }, Self.message { $0.expiresAt = Self.later }
        ]
        for flame in flames {
            #expect(flame.isFlame)
            #expect(Self.endsSilently(flame) == false)
        }
        #expect(Self.message().isFlame == false)
        #expect(Self.endsSilently(Self.message()))
    }

    @Test("une réponse à une flamme finie part avec elle ; la réponse à un message ordinaire s'en va sans trace")
    func theThreadSaysWhatTheQuoteTakes() {
        let flame = Self.message("m-flamme") { $0.effects.flags = .ephemeral; $0.expiresAt = Self.past }
        let ordinary = Self.message("m-cite")
        let toTheFlame = Self.message("m-2") { $0.replyToId = "m-flamme" }
        let toTheOther = Self.message("m-3") { $0.replyToId = "m-cite" }
        #expect(Self.endsSilently(toTheFlame, among: [flame]) == false)
        #expect(Self.endsSilently(toTheOther, among: [ordinary]))
    }

    @Test("à son échéance, pile, aucune surface ne montre plus le message ; avant, et sans échéance, il est là")
    func leavesAtItsDeadline() throws {
        let over = try Self.lifetime(endsAt: Self.now), awaited = try Self.lifetime()
        let left = Self.message { $0.lifetime = over }
        #expect(left.hasLeftWithItsLifetime(at: Self.now))
        #expect(left.hasLeftWithItsLifetime(at: Self.past) == false)
        #expect(Self.message { $0.lifetime = awaited }.hasLeftWithItsLifetime(at: Self.now) == false, "une réception est attendue")
        #expect(Self.message { $0.deletedAt = Self.past }.hasLeftWithItsLifetime(at: Self.now) == false, "un message d'avant le réglage")
        #expect(Self.message { $0.lifetime = awaited; $0.deletedAt = Self.past }.hasLeftWithItsLifetime(at: Self.now) == false,
                "supprimé par son auteur avant l'heure, il se dit supprimé")
    }

    // MARK: - Le réveil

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
}
