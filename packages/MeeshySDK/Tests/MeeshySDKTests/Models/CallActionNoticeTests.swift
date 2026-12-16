import Testing
import Foundation
@testable import MeeshySDK

/// #24124 — une action faite pendant un appel (capture d'écran, enregistrement
/// d'écran, partage d'écran, enregistrement consenti de l'appel) laisse un avis
/// `call-action` dans la conversation. La phrase se compose chez le lecteur,
/// dans sa langue ; `content` n'est qu'un repli français. Les cas reprennent
/// ceux du témoin TS (`packages/shared/__tests__/call-action-notice.test.ts`).
@Suite("CallActionNoticeMetadata — l'action d'un appel se dit dans la conversation (#24124)")
struct CallActionNoticeTests {

    private static func metadataJSON(action: String = "screenshot", callId: String = "call-1", actor: String = #"{"participantId":"p-karim","displayName":"Karim"}"#) -> String {
        #"{"kind":"call-action","actor":\#(actor),"action":"\#(action)","callId":"\#(callId)"}"#
    }

    private static func notice(_ json: String = metadataJSON()) throws -> CallActionNoticeMetadata {
        try JSONDecoder().decode(CallActionNoticeMetadata.self, from: Data(json.utf8))
    }

    private static func notice(action: CallActionNoticeMetadata.Action, name: String = "Karim") -> CallActionNoticeMetadata {
        CallActionNoticeMetadata(actor: .init(participantId: "p-karim", displayName: name), action: action, callId: "call-1")
    }

    @Test("un avis bien formé se lit : acteur, action, appel")
    func validNoticeParses() throws {
        let parsed = try Self.notice()
        #expect(parsed.actor == CallActionNoticeMetadata.Actor(participantId: "p-karim", displayName: "Karim"))
        #expect(parsed.action == .screenshot)
        #expect(parsed.callId == "call-1")
        let again = try JSONDecoder().decode(CallActionNoticeMetadata.self, from: JSONEncoder().encode(parsed))
        #expect(again == parsed)
    }

    @Test("les sept actions se lisent sous leur nom de fil")
    func everyActionParses() throws {
        for action in CallActionNoticeMetadata.Action.allCases {
            #expect(try Self.notice(Self.metadataJSON(action: action.rawValue)).action == action)
        }
        #expect(CallActionNoticeMetadata.Action.allCases.count == 7)
        #expect(try Self.notice(Self.metadataJSON(action: "screen-share-stopped")).action == .screenShareStopped)
        #expect(try Self.notice(Self.metadataJSON(action: "screen-recording-stopped")).action == .screenRecordingStopped)
    }

    @Test("une autre famille, une action inconnue, un appel sans identifiant ou un acteur illisible ne sont pas un avis")
    func invalidShapesAreRejected() {
        #expect(throws: (any Error).self) { try Self.notice(#"{"kind":"content-capture","actor":{"participantId":"p","displayName":"A"},"action":"screenshot","callId":"c"}"#) }
        #expect(throws: (any Error).self) { try Self.notice(Self.metadataJSON(action: "screen-photo")) }
        #expect(throws: (any Error).self) { try Self.notice(Self.metadataJSON(callId: "")) }
        #expect(throws: (any Error).self) { try Self.notice(Self.metadataJSON(actor: #"{"participantId":"","displayName":"Karim"}"#)) }
        #expect(throws: (any Error).self) { try Self.notice(Self.metadataJSON(actor: #"{"participantId":"p-karim","displayName":""}"#)) }
        #expect(throws: (any Error).self) { try Self.notice(Self.metadataJSON(actor: #""Karim""#)) }
        #expect(throws: (any Error).self) { try Self.notice(#"{"kind":"call-action","actor":{"participantId":"p","displayName":"A"},"action":"screenshot"}"#) }
    }

    @Test("la phrase française de chaque action, mot pour mot")
    func frenchSentences() {
        #expect(CallActionNoticeText.compose(Self.notice(action: .screenshot), language: "fr") == "Karim a fait une capture d’écran de l’appel")
        #expect(CallActionNoticeText.compose(Self.notice(action: .screenRecording), language: "fr") == "Karim a lancé un enregistrement d’écran de l’appel")
        #expect(CallActionNoticeText.compose(Self.notice(action: .screenShare), language: "fr") == "Karim a partagé son écran")
        #expect(CallActionNoticeText.compose(Self.notice(action: .screenShareStopped), language: "fr") == "Karim a arrêté le partage d’écran")
        #expect(CallActionNoticeText.compose(Self.notice(action: .screenRecordingStopped), language: "fr") == "Karim a arrêté l’enregistrement d’écran de l’appel")
        #expect(CallActionNoticeText.compose(Self.notice(action: .callRecordingStarted), language: "fr") == "Karim a lancé l’enregistrement de l’appel")
        #expect(CallActionNoticeText.compose(Self.notice(action: .callRecordingStopped), language: "fr") == "Karim a arrêté l’enregistrement de l’appel")
    }

    @Test("la langue du lecteur, région comprise ; hors catalogue ⇒ français")
    func readerLanguage() {
        let shot = Self.notice(action: .screenshot)
        #expect(CallActionNoticeText.compose(shot, language: "en-US") == "Karim took a screenshot of the call")
        #expect(CallActionNoticeText.compose(shot, language: "es") == "Karim hizo una captura de pantalla de la llamada")
        #expect(CallActionNoticeText.compose(shot, language: "pt-BR") == "Karim fez uma captura de tela da chamada")
        #expect(CallActionNoticeText.compose(shot, language: "de_DE") == "Karim hat einen Screenshot des Anrufs gemacht")
        #expect(CallActionNoticeText.compose(shot, language: "it") == "Karim ha fatto uno screenshot della chiamata")
        #expect(CallActionNoticeText.compose(shot, language: "ar") == "التقط Karim لقطة شاشة للمكالمة")
        #expect(CallActionNoticeText.compose(shot, language: "ja") == "Karim a fait une capture d’écran de l’appel")
        #expect(CallActionNoticeText.compose(shot, language: nil) == "Karim a fait une capture d’écran de l’appel")
    }

    @Test("dans chaque langue, les sept actions ont sept phrases distinctes — la capture d'écran n'est jamais l'enregistrement d'écran")
    func distinctSentencesInEveryLanguage() {
        for language in CallActionNoticeText.languages {
            let texts = CallActionNoticeMetadata.Action.allCases.map { CallActionNoticeText.compose(Self.notice(action: $0), language: language) }
            #expect(Set(texts).count == CallActionNoticeMetadata.Action.allCases.count, "\(language)")
            #expect(texts.allSatisfy { $0.contains("Karim") }, "\(language)")
            #expect(
                CallActionNoticeText.compose(Self.notice(action: .screenshot), language: language)
                    != CallActionNoticeText.compose(Self.notice(action: .screenRecording), language: language),
                "\(language)"
            )
        }
    }

    @Test("les deux arrêts se disent dans la langue du lecteur, mot pour mot (#24124)")
    func stopSentencesInEveryLanguage() {
        let share = Self.notice(action: .screenShareStopped)
        let recording = Self.notice(action: .screenRecordingStopped)
        #expect(CallActionNoticeText.compose(share, language: "en") == "Karim stopped sharing their screen")
        #expect(CallActionNoticeText.compose(share, language: "es") == "Karim dejó de compartir su pantalla")
        #expect(CallActionNoticeText.compose(share, language: "pt") == "Karim parou de compartilhar a tela")
        #expect(CallActionNoticeText.compose(share, language: "de") == "Karim hat die Bildschirmfreigabe beendet")
        #expect(CallActionNoticeText.compose(share, language: "it") == "Karim ha interrotto la condivisione dello schermo")
        #expect(CallActionNoticeText.compose(share, language: "ar") == "أوقف Karim مشاركة شاشته")
        #expect(CallActionNoticeText.compose(recording, language: "en") == "Karim stopped the screen recording of the call")
        #expect(CallActionNoticeText.compose(recording, language: "es") == "Karim detuvo la grabación de pantalla de la llamada")
        #expect(CallActionNoticeText.compose(recording, language: "pt") == "Karim parou a gravação de tela da chamada")
        #expect(CallActionNoticeText.compose(recording, language: "de") == "Karim hat die Bildschirmaufnahme des Anrufs beendet")
        #expect(CallActionNoticeText.compose(recording, language: "it") == "Karim ha interrotto la registrazione dello schermo della chiamata")
        #expect(CallActionNoticeText.compose(recording, language: "ar") == "أوقف Karim تسجيل شاشة المكالمة")
    }

    @Test("le nom de l'acteur perd ses contrôles de direction")
    func actorNameIsSanitized() {
        let notice = Self.notice(action: .screenShare, name: "Ka\u{202E}rim")
        #expect(CallActionNoticeText.compose(notice, language: "fr") == "Karim a partagé son écran")
    }

    @Test("le repli stocké est la phrase française")
    func fallbackIsFrench() {
        #expect(CallActionNoticeText.fallback(Self.notice(action: .callRecordingStopped)) == "Karim a arrêté l’enregistrement de l’appel")
    }

    @Test("le message système porte l'avis depuis metadata, et la colonne d'avis du cache le rend tel quel")
    func apiMessageAndCacheColumnCarryTheNotice() throws {
        let json = #"{"id":"6720aa00000000000000c002","conversationId":"conv-1","senderId":"p-karim","content":"Karim a fait une capture d’écran de l’appel","messageType":"system","messageSource":"system","createdAt":"2026-12-16T10:00:00.000Z","metadata":\#(Self.metadataJSON())}"#
        let api = try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
        #expect(api.callActionNotice == Self.notice(action: .screenshot))
        #expect(api.captureNotice == nil)
        #expect(api.joinNotice == nil)
        #expect(api.toMessage(currentUserId: "me").callActionNotice == api.callActionNotice)

        let column = try #require(api.systemNoticeJson(encoder: JSONEncoder()))
        let relu = SystemNoticeColumn.decode(column, decoder: JSONDecoder(), id: "x")
        #expect(relu.callAction == api.callActionNotice)
        #expect(relu.capture == nil)
    }

    @Test("une action inconnue laisse le message sans avis : le content se rend tel quel")
    func unknownActionKeepsContent() throws {
        let json = #"{"id":"6720aa00000000000000c003","conversationId":"conv-1","senderId":"p-karim","content":"Karim a fait quelque chose","messageType":"system","messageSource":"system","createdAt":"2026-12-16T10:00:00.000Z","metadata":\#(Self.metadataJSON(action: "teleport"))}"#
        let api = try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
        #expect(api.callActionNotice == nil)
        #expect(api.toMessage(currentUserId: "me").content == "Karim a fait quelque chose")
    }

    @Test("le message relu de son encodage garde l'avis")
    func meeshyMessageRoundTripKeepsTheNotice() throws {
        let notice = Self.notice(action: .screenRecording)
        let message = MeeshyMessage(conversationId: "c", content: "x", messageSource: .system, callActionNotice: notice)
        let relu = try JSONDecoder().decode(MeeshyMessage.self, from: try JSONEncoder().encode(message))
        #expect(relu.callActionNotice == notice)
    }
}
