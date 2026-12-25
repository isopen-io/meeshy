import Testing
import Foundation
@testable import MeeshySDK

/// #26334 — ce qu'une charge dit de la citation d'une réponse : rien, qu'il n'y
/// en a plus, ou ce qu'elle est.
@Suite("ServedQuote — la citation qu'une charge tait, retire ou ressert (#26334)")
struct ServedQuoteTests {

    private static let at = Date(timeIntervalSince1970: 1_798_000_000)

    /// `keys` : ce qui voyage à côté du texte de la réponse, virgule comprise.
    private static func said(_ keys: String) throws -> ServedQuote {
        let reply = try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data("""
        {"id":"m-reponse","conversationId":"c-1","senderId":"u-awa","content":"J'arrive","messageType":"text",
         "createdAt":"2026-12-24T10:00:00.000Z"\(keys)}
        """.utf8))
        return reply.servedQuote(currentUserId: "u-lecteur", preferredLanguages: ["fr"])
    }

    private static func quote(_ text: String, of id: String = "m-cite") -> ReplyReference {
        ReplyReference(messageId: id, authorName: "Awa", previewText: text)
    }

    // MARK: - Ce que la charge dit

    @Test("« null » sous l'identifiant d'un message cité : la réponse n'a plus de citation")
    func nullUnderAQuotedMessageWithdrawsTheQuote() throws {
        #expect(try Self.said(#","replyToId":"m-cite","replyTo":null"#) == .withdrawn)
    }

    @Test("une charge qui tait la citation, ou qui ne cite aucun message, n'en retire pas", arguments: [
        "", #","replyToId":"m-cite""#, #","replyTo":null"#, #","replyToId":null,"replyTo":null"#,
        #","replyToId":"","replyTo":null"#, #","storyReplyToId":"post-1","replyTo":null"#,
        #","replyToId":"m-cite","storyReplyToId":"post-1","replyTo":null"#
    ])
    func silenceWithdrawsNothing(keys: String) throws {
        #expect(try Self.said(keys) == .untouched)
    }

    @Test("un objet est la citation, composée pour ce lecteur")
    func anObjectIsTheQuote() throws {
        let said = try Self.said(
            #","replyToId":"m-cite","replyTo":{"id":"m-cite","senderId":"p-awa","content":"Code 4521","attachments":[]}"#)
        guard case .served(let quote) = said else { Issue.record("\(said)"); return }
        #expect(quote.messageId == "m-cite")
        #expect(quote.previewText == "Code 4521")
    }

    // MARK: - Ce que la réponse porte ensuite

    @Test("taire garde la mienne, retirer l'enlève, servir la remplace")
    func theThreeStates() {
        let held = Self.quote("hier")
        #expect(ServedQuote.untouched.adopted(over: held) == held)
        #expect(ServedQuote.untouched.adopted(over: nil) == nil)
        #expect(ServedQuote.withdrawn.adopted(over: held) == nil)
        #expect(ServedQuote.served(Self.quote("demain")).adopted(over: held) == Self.quote("demain"))
        #expect(ServedQuote.served(held).adopted(over: nil) == held)
    }

    /// `message:edited` ressert la citation sans la nature ni la fin du message
    /// cité : les perdre laisserait la réponse d'une flamme lui survivre.
    @Test("du même message cité, ce que la charge tait reste : sa nature, sa fin, le contour de son auteur")
    func whatThePayloadKeepsSilentStays() {
        var held = Self.quote("hier")
        held.quotedExitNature = .timedFlame
        held.quotedExpiresAt = Self.at
        held.authorRing = ServedProfileDecorItem(pack: "contours-essentiels", item: "aurore", origin: .builtin)

        let next = ServedQuote.served(Self.quote("demain")).adopted(over: held)
        #expect(next?.previewText == "demain")
        #expect(next?.quotedExitNature == .timedFlame)
        #expect(next?.quotedExpiresAt == Self.at)
        #expect(next?.authorRing == held.authorRing)

        var declared = Self.quote("demain")
        declared.quotedExitNature = .ordinary
        #expect(ServedQuote.served(declared).adopted(over: held)?.quotedExitNature == .ordinary)

        let other = Self.quote("demain", of: "m-autre")
        #expect(ServedQuote.served(other).adopted(over: held) == other, "un autre message cité n'hérite de rien")
    }

    @Test("scellée ici, la citation ne se rouvre pas ; scellée par le serveur, elle l'est")
    func aSealHolds() {
        let sealed = Self.quote("hier").tombstoned(at: Self.at)
        #expect(ServedQuote.served(Self.quote("hier")).adopted(over: sealed) == sealed)
        #expect(ServedQuote.served(sealed).adopted(over: Self.quote("hier")) == sealed)
        #expect(ServedQuote.withdrawn.adopted(over: sealed) == nil, "au bout de sa durée de vie, plus rien ne s'en montre")
    }
}
