import Foundation
import Testing
@testable import MeeshySDK

/// Le défi de groupe de la semaine (#21073, iso de la tranche web #21069) : la semaine se lit sans tomber, et la loi
/// d'affichage est celle de `apps/web/src/lib/view/group-challenge.ts`.
@Suite("Jeu Meeshy — le défi de groupe de la semaine")
struct GameGroupChallengeTests {

    private static func decode(_ json: String) throws -> GroupChallengeWeek {
        try JSONDecoder().decode(GroupChallengeWeek.self, from: Data(json.utf8))
    }

    private static let messages = GroupChallengeOffer(key: "group-messages", partTarget: 20, commonTarget: 60)
    private static let voice = GroupChallengeOffer(key: "group-voice", partTarget: 3, commonTarget: 9)

    private static func week(eligible: Bool = true, proposals: [GroupChallengeOffer] = [messages, voice],
                             chosen: GroupChallengeOffer? = nil) -> GroupChallengeWeek {
        GroupChallengeWeek(weekKey: "2026-11-30", eligible: eligible, proposals: proposals, chosen: chosen)
    }

    @Test("la semaine servie se lit : proposés et choisi nul")
    func decodesTheServedWeek() throws {
        let week = try Self.decode(#"{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60},{"key":"group-voice","partTarget":3,"commonTarget":9}],"chosen":null}"#)
        #expect(week == Self.week())
    }

    @Test("une proposition illisible est écartée, la semaine reste lisible")
    func dropsAnUnreadableProposal() throws {
        let week = try Self.decode(#"{"weekKey":"2026-11-30","eligible":true,"proposals":[{"key":"group-messages","partTarget":20,"commonTarget":60},{"key":"","partTarget":3,"commonTarget":9},{"key":"group-voice","partTarget":-1,"commonTarget":9},{"oups":1}],"chosen":null}"#)
        #expect(week.proposals == [Self.messages])
    }

    @Test("une semaine sans clé, sans drapeau ou au choix illisible est illisible")
    func refusesAnUnreadableWeek() {
        #expect(throws: (any Error).self) { try Self.decode(#"{"eligible":true,"proposals":[],"chosen":null}"#) }
        #expect(throws: (any Error).self) { try Self.decode(#"{"weekKey":"2026-11-30","proposals":[],"chosen":null}"#) }
        #expect(throws: (any Error).self) { try Self.decode(#"{"weekKey":"2026-11-30","eligible":true,"proposals":[],"chosen":{"key":7}}"#) }
    }

    @Test("un serveur plus récent peut ajouter l'avancée sans rien casser")
    func toleratesTheProgressField() throws {
        let week = try Self.decode(#"{"weekKey":"2026-11-30","eligible":false,"proposals":[],"chosen":{"key":"group-voice","partTarget":3,"commonTarget":9},"progress":{"total":4,"mine":1,"commonTarget":9,"done":false,"sign":null}}"#)
        #expect(week.chosen == Self.voice)
    }

    @Test("on ne demande la semaine qu'à un membre inscrit, jeu visible, dans un groupe")
    func mayAsk() {
        #expect(GameGroupChallengeLaw.mayAsk(type: .group, signedIn: true, gameHidden: false))
        #expect(GameGroupChallengeLaw.mayAsk(type: .public, signedIn: true, gameHidden: false))
        #expect(!GameGroupChallengeLaw.mayAsk(type: .direct, signedIn: true, gameHidden: false), "un tête-à-tête n'en a pas")
        #expect(!GameGroupChallengeLaw.mayAsk(type: .community, signedIn: true, gameHidden: false))
        #expect(!GameGroupChallengeLaw.mayAsk(type: .group, signedIn: true, gameHidden: true), "« Jeu masqué » le tait")
        #expect(!GameGroupChallengeLaw.mayAsk(type: .group, signedIn: false, gameHidden: false))
    }

    @Test("rien tant qu'aucune semaine n'est lue, ni pour un groupe inéligible ou sans proposition")
    func viewNone() {
        #expect(GameGroupChallengeLaw.view(of: nil) == .hidden)
        #expect(GameGroupChallengeLaw.view(of: Self.week(eligible: false)) == .hidden)
        #expect(GameGroupChallengeLaw.view(of: Self.week(proposals: [])) == .hidden)
    }

    @Test("le groupe n'a pas choisi : ses défis proposés ; il a choisi : ce défi, même passé sous trois membres")
    func viewChooseAndChosen() {
        #expect(GameGroupChallengeLaw.view(of: Self.week()) == .choose([Self.messages, Self.voice]))
        #expect(GameGroupChallengeLaw.view(of: Self.week(eligible: false, proposals: [], chosen: Self.voice)) == .chosen(Self.voice))
    }

    @Test("le choix appliqué avant la réponse prend les cibles servies ; une clé hors des proposés ne change rien")
    func withChosen() {
        #expect(GameGroupChallengeLaw.withChosen(Self.week(), templateKey: "group-voice").chosen == Self.voice)
        #expect(GameGroupChallengeLaw.withChosen(Self.week(), templateKey: "group-unknown").chosen == nil)
    }

    @Test("les défis et les refus connus sont ceux du contrat partagé")
    func knownKeys() {
        #expect(GameGroupChallengeLaw.namedTemplates == ["group-messages", "group-voice", "group-reactions", "group-prism"])
        #expect(GroupChallengeRefusal.allCases.map(\.rawValue) == ["not-member", "not-a-group", "already-chosen", "not-offered"])
        #expect(GameGroupChallengeLaw.namedTemplate("group-prism") == "group-prism")
        #expect(GameGroupChallengeLaw.namedTemplate("group-dance") == nil)
    }

    @Test("un refus du défi dit sa raison ; un autre échec n'en est pas un")
    func choiceFailure() {
        let refused = MeeshyError.rejected(APIRejection(statusCode: 409, code: "GROUP_CHALLENGE_NOT_ALLOWED", message: "x", reason: "already-chosen"))
        #expect(GroupChallengeChoiceFailure(refused) == .refused(.alreadyChosen))
        let unknown = MeeshyError.rejected(APIRejection(statusCode: 409, code: "GROUP_CHALLENGE_NOT_ALLOWED", message: "x", reason: "too-late"))
        #expect(GroupChallengeChoiceFailure(unknown) == .refused(nil))
        let other = MeeshyError.rejected(APIRejection(statusCode: 409, code: "FLAME_GOAL_NOT_ALLOWED", message: "x", reason: "no-flame"))
        #expect(GroupChallengeChoiceFailure(other) == .other)
        #expect(GroupChallengeChoiceFailure(URLError(.notConnectedToInternet)) == .other)
    }
}
