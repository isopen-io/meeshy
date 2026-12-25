import Foundation
import Testing
@testable import MeeshySDK

/// La ligne de liste dit qui a réglé la durée de vie (#26334) ou le fond commun
/// (#26356), comme `SYSTEM_KEYS` de `packages/shared/utils/conversation-preview.ts`.
/// Une trace n'y vient jamais : le serveur ne la sert pas en dernier message.
@Suite("ConversationPreview — les réglages communs se disent sur la ligne de liste")
struct ConversationPreviewSettingNoticeTests {

    private static let strings = ConversationPreviewStrings(language: "fr") { key in
        switch key {
        case .systemLifetimeSet: return "{actor} a réglé la durée de vie sur {duration}"
        case .systemLifetimeOff: return "{actor} a désactivé la durée de vie des messages"
        case .systemBackgroundSet: return "{actor} a changé le fond"
        case .systemBackgroundReset: return "{actor} a rétabli le fond d’origine"
        default: return key.rawValue
        }
    }

    private static func line(_ key: String, _ params: [String: PreviewParam]) -> [ConversationPreviewSegment] {
        let now = Date(timeIntervalSince1970: 1_790_000_000)
        var row = MeeshyConversation(id: "conv-1", identifier: "conv-1", type: .group, lastMessageAt: now,
                                     lastMessagePreview: "repli français", lastMessageId: "m-1")
        row.lastMessageNature = LastMessageNature(messageType: "system", systemEvent: LastMessageSystemEvent(key: key, params: params))
        let input = ConversationPreviewInput(conversation: row, viewerId: "u-me", language: "fr", preferredLanguages: ["fr"], now: now)
        return ConversationPreviewComposer.compose(input, strings: strings).segments
    }

    @Test("la durée se dit dans la langue du lecteur, depuis ses secondes")
    func lifetimeSet() {
        #expect(Self.line("system.message-lifetime", ["actor": .text("Awa"), "seconds": .number(3_600)])
            == [.label("Awa a réglé la durée de vie sur 1\u{202F}h")])
    }

    @Test("sans seconde, la durée est désactivée", arguments: [
        ["actor": PreviewParam.text("Awa")],
        ["actor": PreviewParam.text("Awa"), "seconds": PreviewParam.number(0)],
    ])
    func lifetimeOff(_ params: [String: PreviewParam]) {
        #expect(Self.line("system.message-lifetime", params) == [.label("Awa a désactivé la durée de vie des messages")])
    }

    @Test("le fond commun changé ou rétabli")
    func background() {
        #expect(Self.line("system.conversation-background", ["actor": .text("Awa"), "state": .text("set")]) == [.label("Awa a changé le fond")])
        #expect(Self.line("system.conversation-background", ["actor": .text("Awa"), "state": .text("reset")]) == [.label("Awa a rétabli le fond d’origine")])
    }
}
