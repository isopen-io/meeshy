import Foundation
import Testing
@testable import MeeshySDK

/// Les trois avis que la conversation porte sur elle-même : une trace (#26335),
/// la durée de vie réglée (#26334) et le fond commun changé (#26356). Lus depuis
/// `Message.metadata`, comme `parseConversationTrace` et `parseConversationNotice`.
@Suite("ThreadNotice — une seule lecture pour les trois avis du fil (#26333)")
struct ThreadNoticeTests {

    private static func notice(_ json: String) -> ThreadNotice? {
        try? JSONDecoder().decode(ThreadNotice.self, from: Data(json.utf8))
    }

    private static let actor = #"{"participantId":"p-awa","displayName":"Awa"}"#

    private static let strings = ConversationPreviewStrings(language: "fr") { key in
        switch key {
        case .systemLifetimeSet: return "{actor} a réglé la durée de vie sur {duration}"
        case .systemLifetimeOff: return "{actor} a désactivé la durée de vie des messages"
        case .systemBackgroundSet: return "{actor} a changé le fond"
        case .systemBackgroundReset: return "{actor} a rétabli le fond d’origine"
        default: return "?"
        }
    }

    @Test("chaque famille se lit par son `kind`, et par elle seule")
    func everyKindReads() {
        let trace = Self.notice(#"{"kind":"conversation-trace","actor":{"participantId":"p-awa","displayName":"Awa","isAnonymous":false},"action":"peek","count":3}"#)
        #expect(trace == .trace(.init(actor: .init(participantId: "p-awa", displayName: "Awa", isAnonymous: false), action: .peek, count: 3)))
        #expect(Self.notice(#"{"kind":"message-lifetime","actor":\#(Self.actor),"seconds":3600}"#)
            == .lifetime(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), seconds: 3_600)))
        #expect(Self.notice(#"{"kind":"message-lifetime","actor":\#(Self.actor),"seconds":null}"#)
            == .lifetime(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), seconds: nil)))
        #expect(Self.notice(#"{"kind":"conversation-background","actor":\#(Self.actor),"change":"reset"}"#)
            == .background(.init(actor: .init(participantId: "p-awa", displayName: "Awa"), change: .reset)))
        #expect(Self.notice(#"{"kind":"call-action","actor":\#(Self.actor),"action":"screenshot","callId":"c"}"#) == nil)
        #expect(Self.notice("null") == nil)
    }

    @Test("un avis de réglage illisible ne se lit pas : durée absente ou bancale, changement inconnu, acteur vide", arguments: [
        #"{"kind":"message-lifetime","actor":{"participantId":"p","displayName":"Awa"}}"#,
        #"{"kind":"message-lifetime","actor":{"participantId":"p","displayName":"Awa"},"seconds":0}"#,
        #"{"kind":"message-lifetime","actor":{"participantId":"p","displayName":"Awa"},"seconds":61}"#,
        #"{"kind":"message-lifetime","actor":{"participantId":"p","displayName":"Awa"},"seconds":"3600"}"#,
        #"{"kind":"message-lifetime","actor":{"participantId":"","displayName":"Awa"},"seconds":3600}"#,
        #"{"kind":"conversation-background","actor":{"participantId":"p","displayName":"Awa"},"change":"photo"}"#,
        #"{"kind":"conversation-background","actor":{"participantId":"p","displayName":""},"change":"set"}"#,
        #"{"kind":"conversation-background","change":"set"}"#,
    ])
    func unreadableSettings(_ json: String) {
        #expect(Self.notice(json) == nil)
    }

    @Test("les phrases de réglage, avec la durée dite dans la langue du lecteur")
    func settingSentences() throws {
        let lifetime = try #require(Self.notice(#"{"kind":"message-lifetime","actor":\#(Self.actor),"seconds":604800}"#))
        #expect(lifetime.text(Self.strings) == "Awa a réglé la durée de vie sur 7\u{00A0}jours")
        let off = try #require(Self.notice(#"{"kind":"message-lifetime","actor":\#(Self.actor),"seconds":null}"#))
        #expect(off.text(Self.strings) == "Awa a désactivé la durée de vie des messages")
        let set = try #require(Self.notice(#"{"kind":"conversation-background","actor":\#(Self.actor),"change":"set"}"#))
        #expect(set.text(Self.strings) == "Awa a changé le fond")
        let reset = try #require(Self.notice(#"{"kind":"conversation-background","actor":\#(Self.actor),"change":"reset"}"#))
        #expect(reset.text(Self.strings) == "Awa a rétabli le fond d’origine")
    }

    @Test("le nom d'un acteur est nettoyé dans la phrase, et la trace parle la langue des libellés")
    func namesAreCleaned() throws {
        let set = try #require(Self.notice(#"{"kind":"conversation-background","actor":{"participantId":"p","displayName":"Bo\u202eb  Diop"},"change":"set"}"#))
        #expect(set.text(Self.strings) == "Bob Diop a changé le fond")
        let trace = try #require(Self.notice(#"{"kind":"conversation-trace","actor":{"participantId":"p","displayName":"Bob","isAnonymous":true},"action":"screenshot"}"#))
        #expect(trace.text(Self.strings) == "Bob (invité) a fait une capture d’écran")
    }

    @Test("ce qui s'écrit se relit : la colonne et le cache gardent l'avis entier")
    func roundTrip() throws {
        let notices: [ThreadNotice] = [
            .trace(.init(actor: .init(participantId: "p", displayName: "Awa", isAnonymous: true), action: .screenshot, count: 2)),
            .lifetime(.init(actor: .init(participantId: "p", displayName: "Awa"), seconds: 3_600)),
            .lifetime(.init(actor: .init(participantId: "p", displayName: "Awa"), seconds: nil)),
            .background(.init(actor: .init(participantId: "p", displayName: "Awa"), change: .set)),
        ]
        for notice in notices {
            #expect(try JSONDecoder().decode(ThreadNotice.self, from: JSONEncoder().encode(notice)) == notice)
        }
    }

    @Test("seule une trace compte pour une trace")
    func onlyATraceIsATrace() {
        let trace = ThreadNotice.trace(.init(actor: .init(participantId: "p", displayName: "Awa", isAnonymous: false), action: .peek))
        #expect(trace.isTrace)
        #expect(!ThreadNotice.background(.init(actor: .init(participantId: "p", displayName: "Awa"), change: .set)).isTrace)
    }
}
