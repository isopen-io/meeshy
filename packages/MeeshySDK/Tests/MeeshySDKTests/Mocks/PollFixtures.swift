import Foundation
@testable import MeeshySDK

/// Les charges du sondage telles que la passerelle les SERT (#12640) :
/// `tallyPoll` / `pollResultsForViewer` (`packages/shared/types/poll.ts`), dans
/// l'enveloppe de `sendSuccess` et de `sendError`.
enum PollFixtures {

    static let openNamed = #"""
    {"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où dîne-t-on ?",
     "multipleChoice":false,"anonymous":false,"closesAt":"2026-12-10T18:00:00.000Z","closedAt":null,"totalVoters":3,
     "options":[{"id":"o1","text":"Italien","votes":2,"voterParticipantIds":["pa","pb"]},
                {"id":"o2","text":"Japonais","votes":1,"voterParticipantIds":["pc"]},
                {"id":"o3","text":"Libanais","votes":0,"voterParticipantIds":[]}],
     "myOptionIds":["o1"]}
    """#

    static let anonymousMultiple = #"""
    {"pollId":"p2","messageId":"m2","conversationId":"c1","question":"Quels soirs ?",
     "multipleChoice":true,"anonymous":true,"closesAt":null,"closedAt":null,"totalVoters":2,
     "options":[{"id":"o1","text":"Lundi","votes":2},{"id":"o2","text":"Mardi","votes":1},{"id":"o3","text":"Jeudi","votes":0}],
     "myOptionIds":["o1","o2"]}
    """#

    static let closed = #"""
    {"pollId":"p3","messageId":"m3","conversationId":"c1","question":"On valide ?",
     "multipleChoice":false,"anonymous":false,"closesAt":null,"closedAt":"2026-12-04T09:30:00.000Z","totalVoters":1,
     "options":[{"id":"o1","text":"Oui","votes":1,"voterParticipantIds":["pa"]},{"id":"o2","text":"Non","votes":0,"voterParticipantIds":[]}],
     "myOptionIds":[]}
    """#

    static let broadcast = #"""
    {"pollId":"p1","messageId":"m1","conversationId":"c1","question":"Où dîne-t-on ?",
     "multipleChoice":false,"anonymous":false,"closesAt":"2026-12-10T18:00:00.000Z","closedAt":null,"totalVoters":4,
     "options":[{"id":"o1","text":"Italien","votes":2,"voterParticipantIds":["pa","pb"]},
                {"id":"o2","text":"Japonais","votes":2,"voterParticipantIds":["pc","pd"]},
                {"id":"o3","text":"Libanais","votes":0,"voterParticipantIds":[]}]}
    """#

    static func success(_ data: String) -> String {
        #"{"success":true,"data":\#(data)}"#
    }

    static func refusal(_ code: String) -> Data {
        Data(#"{"success":false,"error":"\#(code)","message":"\#(code)","code":"\#(code)"}"#.utf8)
    }

    static func viewer(_ json: String) throws -> PollViewerResults {
        try MeeshyCoders.decoder(.api).decode(PollViewerResults.self, from: Data(json.utf8))
    }

    static func date(_ iso: String) -> Date {
        WireDate.date(from: iso) ?? .distantPast
    }
}
