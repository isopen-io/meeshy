import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS de la loi de l'offre « Toujours traduire cette conversation » (#26427) sur
/// les vecteurs communs, lus DANS LE DÉPÔT. Sur divergence, c'est le TypeScript qui a
/// raison : le miroir bouge, jamais le vecteur.
struct ConversationTranslationOfferVectorTests {
    private struct Vector: Decodable {
        let label: String
        let input: Input
        let expected: Expected

        enum CodingKeys: String, CodingKey {
            case label = "_label"
            case input, expected
        }
    }

    private struct Input: Decodable {
        let state: WireState
        let event: WireEvent
    }

    private struct WireState: Decodable, Equatable {
        let kind: String
        let until: Double?
    }

    private struct WireEvent: Decodable {
        let kind: String
        let at: Double?
        let translatedSuites: Int?
        let conversationDisplay: String?
        let accountDisplay: String?
        let wasShown: Bool?
        let engine: WireEngine?
    }

    private struct WireEngine: Decodable {
        let use: String
        let asksDownload: Bool?
        let keepsResult: Bool?
        let reason: String?
    }

    /// `offers` n'existe que pour un événement `suite-translated`.
    private struct Expected: Decodable, Equatable {
        let offers: Bool?
        let state: WireState
        let write: String?
        let marksShown: Bool
    }

    private struct Unreadable: Error {
        let what: String
    }

    private static func vectors() throws -> [Vector] {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/reading-modes/conversation-translation-offer.vectors.json")
        return try JSONDecoder().decode(ActionPolicyVectorFile<Vector>.self, from: data).vectors
    }

    @Test func offerAndTransitions() throws {
        let vectors = try Self.vectors()
        #expect(vectors.count >= 50, "jamais de vert silencieux")
        for vector in vectors {
            let state = try Self.state(vector.input.state)
            let event = try Self.event(vector.input.event)
            let step = state.step(event)
            var offers: Bool?
            if case .suiteTranslated(let input) = event {
                offers = ConversationTranslationOffer.offers(input)
            }
            let write = try Self.wireWrite(step.write)
            let actual = Expected(offers: offers, state: Self.wireState(step.state), write: write, marksShown: step.marksShown)
            #expect(actual == vector.expected, "\(vector.label)")
        }
    }

    // MARK: Lecture

    private static func state(_ wire: WireState) throws -> ConversationTranslationOffer {
        switch wire.kind {
        case "none":
            return ConversationTranslationOffer.none
        case "offer":
            return ConversationTranslationOffer.offer
        case "confirmation":
            return ConversationTranslationOffer.confirmation(until: try Self.instant(wire.until))
        default:
            throw Unreadable(what: "état \(wire.kind)")
        }
    }

    private static func event(_ wire: WireEvent) throws -> ConversationTranslationOffer.Event {
        switch wire.kind {
        case "suite-translated":
            let translatedSuites = try #require(wire.translatedSuites)
            let wasShown = try #require(wire.wasShown as Bool?)
            let wireEngine = try #require(wire.engine)
            let input = ConversationTranslationOffer.Input(
                translatedSuites: translatedSuites,
                conversationDisplay: TranslationDisplay.Setting(rawValue: wire.conversationDisplay),
                accountDisplay: TranslationDisplay.Setting(rawValue: wire.accountDisplay),
                wasShown: wasShown,
                engine: try Self.engine(wireEngine)
            )
            return ConversationTranslationOffer.Event.suiteTranslated(input)
        case "settings-changed":
            return ConversationTranslationOffer.Event.settingsChanged(
                conversationDisplay: TranslationDisplay.Setting(rawValue: wire.conversationDisplay),
                accountDisplay: TranslationDisplay.Setting(rawValue: wire.accountDisplay)
            )
        case "activate":
            return ConversationTranslationOffer.Event.activate(at: try Self.instant(wire.at))
        case "undo":
            return ConversationTranslationOffer.Event.undo(at: try Self.instant(wire.at))
        case "typed":
            return ConversationTranslationOffer.Event.typed
        case "sent":
            return ConversationTranslationOffer.Event.sent
        case "left":
            return ConversationTranslationOffer.Event.left
        case "closed":
            return ConversationTranslationOffer.Event.closed
        case "tick":
            return ConversationTranslationOffer.Event.tick(at: try Self.instant(wire.at))
        default:
            throw Unreadable(what: "événement \(wire.kind)")
        }
    }

    private static func instant(_ wire: Double?) throws -> Date {
        let milliseconds = try #require(wire)
        return ActionPolicyVectorFixtures.instant(milliseconds: milliseconds)
    }

    private static func engine(_ wire: WireEngine) throws -> TranslationEngineDecision {
        switch wire.use {
        case "available":
            return TranslationEngineDecision.available
        case "device":
            let asksDownload = try #require(wire.asksDownload as Bool?)
            let keepsResult = try #require(wire.keepsResult as Bool?)
            return TranslationEngineDecision.device(asksDownload: asksDownload, keepsResult: keepsResult)
        case "meeshy":
            return TranslationEngineDecision.meeshy
        case "none":
            let reason = try #require(wire.reason)
            let refusal = try #require(TranslationEngineDecision.Refusal(rawValue: reason))
            return TranslationEngineDecision.none(refusal)
        default:
            throw Unreadable(what: "moteur \(wire.use)")
        }
    }

    // MARK: Écriture

    private static func wireState(_ state: ConversationTranslationOffer) -> WireState {
        switch state {
        case .none:
            return WireState(kind: "none", until: nil)
        case .offer:
            return WireState(kind: "offer", until: nil)
        case .confirmation(let until):
            return WireState(kind: "confirmation", until: ActionPolicyVectorFixtures.milliseconds(until).map { Double($0) })
        }
    }

    /// La valeur que le fil recevra : celle que porte la mutation, telle que `ConversationStore.apply` l'envoie.
    private static func wireWrite(_ write: UserStateMutation?) throws -> String? {
        guard let write else { return nil }
        guard case .setTranslationDisplay(let display) = write else { throw Unreadable(what: "écriture \(write)") }
        return display
    }
}
