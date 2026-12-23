import Foundation
import Testing
@testable import MeeshySDK

enum KeptSample {
    static func message(_ content: String = "Bonjour", pieces: [KernelKeptPiece] = [], conversation: String = "c1", title: String? = nil) -> KernelKeptMessage {
        KernelKeptMessage(
            keptAt: "2026-12-23T10:00:00.000Z", sentAt: "2026-12-22T09:30:00.000Z", messageType: "text",
            text: KernelKeptText(content: content, language: "fr", translations: [.init(language: "en", text: "Hello")]),
            author: KernelKeptAuthor(displayName: "Awa", userId: "65f0c0c0c0c0c0c0c0c0c0c0"), pieces: pieces,
            ref: KernelKeptOrigin(conversationId: conversation, messageId: "m1", conversationTitle: title, wasE2EE: true)
        )
    }

    static func piece(_ name: String, preview: Data? = nil) -> KernelKeptPiece {
        KernelKeptPiece(mimeType: "application/octet-stream", name: name, preview: preview)
    }

    static func draft(_ message: KernelKeptMessage = message(), files: [Data] = []) throws -> KernelKeptDraft {
        guard case .ready(let draft) = KernelKeptDraft.compose(message, files: files.map(KernelDataSource.init), account: "me") else {
            throw KernelCrypto.Failure.malformed
        }
        return draft
    }

    static func reread(_ draft: KernelKeptDraft) throws -> KernelKeptMessage {
        let body = try #require(draft.body)
        guard case .message(let message, _) = KernelKept.read(body.manifestJSON, partCount: KernelCrypto.partCount(plainSize: body.content.size)) else {
            throw KernelCrypto.Failure.malformed
        }
        return message
    }
}

struct KernelKeptDraftTests {
    private struct Huge: KernelPlainSource {
        let size = KernelCrypto.maxPlainSize + 1
        func read(offset: Int, length: Int) throws -> Data { throw KernelCrypto.Failure.malformed }
    }

    @Test("un texte seul se relit tel quel, dans un manifeste et un contenu bourrés")
    func textOnly() throws {
        let message = KeptSample.message("Rendez-vous à 8 h / « demain » 👋🏽")
        let draft = try KeptSample.draft(message)
        #expect(draft.body?.manifestJSON.count == 8_192)
        #expect(draft.body?.content.size == 4_096)
        #expect(try KeptSample.reread(draft) == message)
    }

    @Test("les rangs et les tailles viennent des fichiers")
    func offsets() throws {
        let draft = try KeptSample.draft(KeptSample.message(pieces: [KeptSample.piece("a.jpg"), KeptSample.piece("b.pdf")]),
                                         files: [Data(repeating: 1, count: 10), Data(repeating: 2, count: 20)])
        #expect(try KeptSample.reread(draft).pieces.map { [$0.offset, $0.size] } == [[0, 10], [10, 20]])
    }

    @Test("quatre vignettes au plus, et toutes partent avant qu'un texte soit refusé")
    func previews() throws {
        let six = (0..<6).map { KeptSample.piece("\($0).jpg", preview: Data(repeating: 7, count: 300)) }
        let some = try KeptSample.reread(KeptSample.draft(KeptSample.message(pieces: six), files: six.map { _ in Data([1]) }))
        #expect(some.pieces.filter { $0.preview != nil }.count == 4)

        let heavy = (0..<4).map { KeptSample.piece("\($0).jpg", preview: Data(count: 150_000)) }
        let long = String(repeating: "é", count: 300_000)
        let none = try KeptSample.reread(KeptSample.draft(KeptSample.message(long, pieces: heavy), files: heavy.map { _ in Data([1]) }))
        #expect(none.pieces.allSatisfy { $0.preview == nil })
        #expect(none.text?.content == long)
    }

    @Test("un message ou des fichiers trop lourds se refusent, jamais tronqués")
    func tooLarge() {
        guard case .tooLarge = KernelKeptDraft.compose(KeptSample.message(String(repeating: "é", count: 600_000)), files: [], account: "me") else { Issue.record("texte"); return }
        guard case .tooLarge = KernelKeptDraft.compose(KeptSample.message(pieces: [KeptSample.piece("v")]), files: [Huge()], account: "me") else { Issue.record("fichier"); return }
    }

    @Test("ce qui ne se relirait pas ne part pas")
    func invalid() {
        var badDate = KeptSample.message()
        badDate.sentAt = "hier"
        var orphan = KeptSample.piece("fr.m4a")
        orphan.role = KernelKeptPiece.translatedAudio
        orphan.of = 0
        let one = [KernelDataSource(Data([1]))]
        let cases: [(KernelKeptMessage, [KernelDataSource])] = [
            (badDate, []), (KeptSample.message(pieces: [orphan]), one), (KeptSample.message(pieces: [KeptSample.piece("a")]), []),
            (KeptSample.message(pieces: [KeptSample.piece("a")]), [KernelDataSource(Data())]),
        ]
        for (message, files) in cases {
            guard case .invalid = KernelKeptDraft.compose(message, files: files, account: "me") else { Issue.record("\(files.count)"); return }
        }
    }

    @Test("sans compte, rien ne se prépare")
    func noAccount() {
        guard case .invalid = KernelKeptDraft.compose(KeptSample.message(), files: [], account: " ") else { Issue.record("prêt"); return }
    }

    @Test("une citation retenue ne garde que son genre")
    func withheldQuote() throws {
        var message = KeptSample.message()
        message.quote = KernelKeptQuote(kind: KernelKeptQuote.story, author: "AUTEUR", sentAt: "2026-12-22T09:30:00.000Z", text: "TEXTE", withheld: true, emoji: "🙂")
        #expect(try KeptSample.reread(KeptSample.draft(message)).quote == KernelKeptQuote(kind: KernelKeptQuote.story, withheld: true))

        let shown = KernelKeptQuote(kind: KernelKeptQuote.message, author: "AUTEUR", text: "TEXTE")
        message.quote = shown
        #expect(try KeptSample.reread(KeptSample.draft(message)).quote == shown)
    }

    @Test("un brouillon jeté ne garde ni texte ni clé")
    func discarded() throws {
        let draft = try KeptSample.draft()
        draft.discard()
        #expect(draft.body == nil)
    }

    @Test("rien du message ne sort par une description ni par un miroir")
    func silent() throws {
        let message = KeptSample.message("SECRET", pieces: [KeptSample.piece("SECRET.pdf")], conversation: "SECRET", title: "SECRET")
        let draft = try KeptSample.draft(message, files: [Data("SECRET".utf8)])
        let summary = KernelKeptEntry.Summary.message(author: "Awa", sentAt: "", messageType: "text", excerpt: "SECRET", pieceCount: 1, conversationId: "SECRET", conversationTitle: "SECRET")
        let folder = KernelKeptFolder(account: "SECRET", key: KernelCrypto.randomKey(), session: "SECRET") { true }
        for value in [summary, folder, message, message.ref, message.author, message.text as Any, message.pieces, draft, KernelKeptReading.message(message, plainSize: 1)] as [Any] {
            var dumped = ""
            dump(value, to: &dumped)
            for text in [dumped, String(describing: value), String(reflecting: value)] {
                #expect(!text.contains("SECRET") && !text.contains("Awa"))
            }
        }
    }
}

struct KernelKeptGateTests {
    @Test("seul un message d'une personne, envoyé, lisible et sans protection se garde")
    func gate() {
        func refusal(_ type: String = "text", _ source: String = "user", _ change: (inout KernelKeptFacts) -> Void = { _ in }) -> KernelKeptRefusal? {
            var facts = KernelKeptFacts(
                messageType: type, messageSource: source, isDeleted: false, hasExpired: false, hasAccess: true, isEphemeral: false,
                isViewOnce: false, isBlurred: false, hasProtectedPiece: false, hasLivePlace: false, isSent: true, isDecrypted: true)
            change(&facts)
            return KernelKeptGate.refusal(facts)
        }
        #expect(refusal() == nil)
        #expect(refusal("poll", "agent") == nil)
        #expect(refusal { $0.isDeleted = true } == .gone)
        #expect(refusal { $0.hasExpired = true } == .gone)
        #expect(refusal { $0.hasAccess = false } == .gone)
        #expect(refusal { $0.isEphemeral = true } == .protected)
        #expect(refusal { $0.isViewOnce = true } == .protected)
        #expect(refusal { $0.isBlurred = true } == .protected)
        #expect(refusal { $0.hasProtectedPiece = true } == .protected)
        #expect(refusal("location") { $0.hasLivePlace = true } == .livePlace)
        #expect(refusal("system") == .notAPerson)
        #expect(refusal("text", "ads") == .notAPerson)
        #expect(refusal("text", "inconnue") == .notAPerson)
        #expect(refusal { $0.isSent = false } == .notSent)
        #expect(refusal { $0.isDecrypted = false } == .undecrypted)
        #expect(refusal("hologram") == .unknownType)
    }
}
