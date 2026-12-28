import XCTest
import MeeshySDK
@testable import Meeshy

/// #26055 — ce qu'une copie gardée emporte, nature de message par nature, et ce qu'elle refuse.
@MainActor
final class KernelKeptSourceTests: XCTestCase {
    private let sent = Date(timeIntervalSince1970: 1_766_400_000)

    // MARK: - Le portillon, lu dans la fiche locale

    func test_reading_withoutALocalRecord_saysTheMessageIsGone() {
        XCTAssertEqual(refusal(record: nil, message: message()), .gone)
    }

    func test_reading_aSentText_canBeKept() {
        XCTAssertNil(refusal(record: .fixture(), message: message()))
    }

    func test_reading_aTypeThisVersionDoesNotKnow_isNotFlattenedToText() {
        XCTAssertEqual(refusal(record: .fixture(type: "hologram"), message: message()), .unknownType)
    }

    func test_reading_whatDisappearsOrHides_isRefused() {
        XCTAssertEqual(refusal(record: .fixture(), message: message(expiresAt: sent.addingTimeInterval(600))), .protected)
        XCTAssertEqual(refusal(record: .fixture(), message: message(attachments: [photo(isBlurred: true)])), .protected)
        XCTAssertEqual(refusal(record: .fixture(), message: message(attachments: [photo(isViewOnce: true)])), .protected)
    }

    func test_reading_whatIsGoneNotSentOrOutOfReach_isRefused() {
        XCTAssertEqual(refusal(record: .fixture(deletedAt: sent), message: message()), .gone)
        XCTAssertEqual(refusal(record: .fixture(), message: message(), hasAccess: false), .gone)
        XCTAssertEqual(refusal(record: .fixture(state: .sending), message: message()), .notSent)
        XCTAssertEqual(refusal(record: .fixture(state: .failed), message: message()), .notSent)
        XCTAssertEqual(refusal(record: .fixture(source: "system"), message: message()), .notAPerson)
    }

    /// #26614 — sans la fiche du message, rien ne prouve que le lieu est fixe : il attend la lecture qui le dit.
    func test_reading_aPlace_isKeptOnlyOnceItIsKnownToBeFixed() {
        let unproven: [SharedPlace] = [
            SharedPlace(latitude: 1, longitude: 2, live: SharedPlaceLive(durationMinutes: 60)),
            SharedPlace(latitude: 1, longitude: 2, hint: .live),
            SharedPlace(latitude: 1, longitude: 2, hint: .unread)
        ]

        for place in unproven {
            XCTAssertEqual(refusal(record: .fixture(type: "location"), message: located(place)), .livePlace)
        }
        XCTAssertNil(refusal(record: .fixture(type: "location"), message: located(SharedPlace(latitude: 1, longitude: 2))))
    }

    // MARK: - Les dates

    /// La forme que le contrat accepte, à la milliseconde vraie : l'ancien formateur la tronquait une fois sur deux.
    func test_instant_writesTheContractShape_atTheTrueMillisecond() {
        XCTAssertEqual(KernelKeptComposer.instant(sent), "2025-12-22T10:40:00.000Z")
        XCTAssertEqual(KernelKeptComposer.instant(Date(timeIntervalSince1970: 1_836_864_129.435)), "2028-03-17T00:02:09.435Z")
    }

    /// Une copie déjà gardée a été datée par l'ancien formateur : elle se relit au même instant.
    func test_day_readsACopyKeptBeforeWireDate() {
        for date in [sent, Date(timeIntervalSince1970: 1_836_864_129.435), Date(timeIntervalSinceReferenceDate: 812_345_678.9)] {
            let before = date.formatted(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
            XCTAssertEqual(KernelKeptCopy.day(before), date.formatted(date: .abbreviated, time: .shortened))
        }
        XCTAssertEqual(KernelKeptCopy.day("hier"), "hier")
    }

    // MARK: - Le corps

    func test_compose_text_keepsTheOriginalAndTheTranslationsAlreadyHere() {
        var source = source(message(content: "Bonjour"))
        source.translations = [MessageTranslation(id: "t", messageId: "m1", sourceLanguage: "fr", targetLanguage: "en",
                                                  translatedContent: "Hello", translationModel: "nllb", confidenceScore: nil)]

        let (kept, files) = KernelKeptComposer.compose(source, isOnDevice: { _ in false })

        XCTAssertEqual(kept.text, KernelKeptText(content: "Bonjour", language: "fr", translations: [.init(language: "en", text: "Hello")]))
        XCTAssertEqual(kept.author.displayName, "Awa")
        XCTAssertEqual(kept.ref.messageId, "m1")
        XCTAssertTrue(files.isEmpty)
    }

    func test_compose_guest_keepsOnlyTheNameShown() {
        var guest = message()
        guest.senderIsAnonymous = true
        guest.senderUserId = "u2"
        guest.senderUsername = "anon_4"

        let author = KernelKeptComposer.compose(source(guest), isOnDevice: { _ in false }).message.author

        XCTAssertEqual(author, KernelKeptAuthor(displayName: "Awa", isGuest: true))
    }

    func test_compose_photo_asksForItsOriginalFile() {
        let (kept, files) = KernelKeptComposer.compose(source(message(attachments: [photo()])), isOnDevice: { _ in false })

        XCTAssertEqual(kept.pieces.map(\.mimeType), ["image/jpeg"])
        XCTAssertEqual(kept.pieces[0].width, 1200)
        XCTAssertEqual(files.map(\.request.remoteURLString), ["https://staging.meeshy.me/p1.jpg"])
        XCTAssertEqual(files.map(\.category), [.image])
    }

    func test_compose_voice_takesTheTranslatedTrackOnlyWhenItIsAlreadyOnTheDevice() {
        var source = source(message(attachments: [voice()]))
        source.preferredLanguages = ["en"]
        source.transcriptions = ["v1": MessageTranscription(attachmentId: "v1", text: "Bonjour", language: "fr")]
        source.audios = [MessageTranslatedAudio(id: "a", attachmentId: "v1", targetLanguage: "en", url: "https://staging.meeshy.me/en.mp3",
                                                transcription: "Hello", durationMs: 900, format: "mp3", cloned: true, quality: 1, ttsModel: "x")]

        let absent = KernelKeptComposer.compose(source, isOnDevice: { _ in false })
        let present = KernelKeptComposer.compose(source, isOnDevice: { $0.hasSuffix("en.mp3") })

        XCTAssertEqual(absent.message.pieces.count, 1)
        XCTAssertEqual(absent.message.pieces[0].transcript,
                       KernelKeptCaption(text: "Bonjour", language: "fr", translations: [.init(language: "en", text: "Hello")]))
        XCTAssertEqual(present.message.pieces.map(\.role), [KernelKeptPiece.original, KernelKeptPiece.translatedAudio])
        XCTAssertEqual(present.message.pieces[1].of, 0)
        XCTAssertEqual(present.message.pieces[1].language, "en")
        XCTAssertEqual(present.files.count, 2)
    }

    func test_compose_packSticker_keepsItsReferenceAndNoImage() throws {
        var stickered = message(attachments: [photo()])
        let pack = try XCTUnwrap(PackStickerRef(pack: "mee", rev: 1, key: "hello", alt: "Salut"))
        stickered.sticker = MessageSticker(emoji: "👋", ref: .pack(pack))

        let (kept, files) = KernelKeptComposer.compose(source(stickered), isOnDevice: { _ in false })

        XCTAssertEqual(kept.sticker?.ref, .pack(pack))
        XCTAssertEqual(kept.sticker?.alt, "Salut")
        XCTAssertTrue(kept.pieces.isEmpty)
        XCTAssertTrue(files.isEmpty, "l'image d'un pack n'est pas à la personne")
    }

    func test_compose_poll_keepsTheCountsAndMyChoice() {
        var source = source(message())
        let results = PollResults(pollId: "p", messageId: "m1", conversationId: "c1", question: "Où ?", multipleChoice: false, anonymous: false,
                                  closedAt: sent, totalVoters: 3,
                                  options: [PollOptionResult(id: "a", text: "Lyon", votes: 2), PollOptionResult(id: "b", text: "Lomé", votes: 1)])
        source.poll = PollViewerResults(results: results, myOptionIds: ["b"])

        let poll = KernelKeptComposer.compose(source, isOnDevice: { _ in false }).message.poll

        XCTAssertEqual(poll?.options, [.init(text: "Lyon", votes: 2, mine: false), .init(text: "Lomé", votes: 1, mine: true)])
        XCTAssertNotNil(poll?.closedAt)
    }

    func test_compose_quoteOfAProtectedMessage_keepsNeitherItsAuthorNorItsText() {
        var reply = message()
        reply.replyTo = ReplyReference(messageId: "m0", authorName: "Kofi", previewText: "secret", attachmentIsProtected: true)

        let quote = KernelKeptComposer.compose(source(reply), isOnDevice: { _ in false }).message.quote

        XCTAssertEqual(quote, KernelKeptQuote(kind: KernelKeptQuote.message, withheld: true))
    }

    func test_compose_isAcceptedByTheKernelContract() {
        let (kept, _) = KernelKeptComposer.compose(source(message(content: "Bonjour")), isOnDevice: { _ in false })

        guard case .ready = KernelKeptDraft.compose(kept, files: [], account: "compte-a") else { return XCTFail("le contrat refuse ce que l'app compose") }
    }

    // MARK: - Les liens suivis

    func test_links_becomeTheirAddressAgain() {
        let links = KernelKeptLinks(["https://exemple.org/page": "aB3-x"])

        XCTAssertEqual(links.restored(in: "Lis m+aB3-x puis https://meeshy.me/l/aB3-x !"),
                       "Lis https://exemple.org/page puis https://exemple.org/page !")
    }

    func test_links_unknownToken_staysWrittenAndIsReportedAsTracked() {
        let text = KernelKeptLinks(["https://exemple.org": "abc"]).restored(in: "Lis m+zzz")

        XCTAssertEqual(text, "Lis m+zzz")
        XCTAssertTrue(KernelKeptLinks.tracks(text))
        XCTAssertFalse(KernelKeptLinks.tracks("Lis https://exemple.org/lire"))
    }

    /// #26613 — les mêmes cas que le web et Android, lus dans `packages/shared/fixtures/kernel-kept-links.vectors.json`.
    func test_links_everyWritingTheAppOpens_isRestored_andNothingElseChanges() throws {
        let vectors = try trackedLinkVectors()
        let links = KernelKeptLinks(vectors.links.trackedLinkMap)

        XCTAssertGreaterThanOrEqual(vectors.restored.count, 25)
        for vector in vectors.restored {
            XCTAssertEqual(links.restored(in: vector.text), vector.expected, vector.label)
        }
    }

    func test_links_unknownOnesStayWrittenAndClosed_otherAddressesOpen() throws {
        let vectors = try trackedLinkVectors()
        let links = KernelKeptLinks(vectors.links.trackedLinkMap)

        XCTAssertEqual([vectors.unknown.count, vectors.untracked.count], [5, 5])
        for vector in vectors.unknown {
            XCTAssertEqual(links.restored(in: vector.text), vector.text, vector.label)
            XCTAssertTrue(KernelKeptLinks.tracks(vector.text), vector.label)
        }
        for vector in vectors.untracked {
            XCTAssertFalse(KernelKeptLinks.tracks(vector.text), vector.label)
        }
    }

    /// Ce que l'écran ouvrirait : aucune copie n'y mène à une redirection de Meeshy.
    func test_links_noKeptCopyOpensATrackedLinkOnScreen() throws {
        let vectors = try trackedLinkVectors()
        let links = KernelKeptLinks(vectors.links.trackedLinkMap)

        XCTAssertGreaterThanOrEqual(vectors.restored.filter { KernelKeptTextView.opensTracked($0.text) }.count, 20)
        for vector in vectors.restored where vector.text != vector.expected {
            XCTAssertFalse(KernelKeptTextView.opensTracked(links.restored(in: vector.text)), vector.label)
        }
        for vector in vectors.unknown {
            XCTAssertTrue(KernelKeptTextView.opensTracked(vector.text), vector.label)
        }
        for vector in vectors.untracked {
            XCTAssertFalse(KernelKeptTextView.opensTracked(vector.text), vector.label)
        }
        XCTAssertTrue(KernelKeptTextView.opensTracked("**https://exemple.net/a**m+Zz9"))
    }

    func test_links_inThePiecesWords_becomeTheirAddressAgain() throws {
        let vectors = try trackedLinkVectors()
        func vector(_ field: String) throws -> TrackedLinkVectors.Piece { try XCTUnwrap(vectors.pieces.first { $0.field == field }, field) }
        let (title, caption, alt, said) = (try vector("title"), try vector("caption"), try vector("alt"), try vector("transcript"))
        var file = voice()
        file.title = title.text
        file.caption = caption.text
        file.alt = alt.text
        file.altLanguage = "fr"
        file.altTranslations = ["en": try XCTUnwrap(alt.translated)]
        var written = message(attachments: [file])
        written.trackedLinkMap = vectors.links.trackedLinkMap
        var source = source(written)
        source.transcriptions = ["v1": MessageTranscription(attachmentId: "v1", text: said.text, language: "fr")]
        source.audios = [MessageTranslatedAudio(id: "a", attachmentId: "v1", targetLanguage: "en", url: "https://staging.meeshy.me/en.mp3",
                                                transcription: try XCTUnwrap(said.translated), durationMs: 900, format: "mp3", cloned: true,
                                                quality: 1, ttsModel: "x")]

        let piece = try XCTUnwrap(KernelKeptComposer.compose(source, isOnDevice: { _ in false }).message.pieces.first)

        XCTAssertEqual(piece.title, title.expected)
        XCTAssertEqual(piece.caption, KernelKeptCaption(text: caption.expected, language: written.originalLanguage))
        XCTAssertEqual(piece.alt, try alt.kept)
        XCTAssertEqual(piece.transcript, try said.kept)
    }

    private struct TrackedLinkVectors: Decodable {
        struct Piece: Decodable {
            let field: String; let text: String; let expected: String; let translated: String?; let expectedTranslated: String?

            var kept: KernelKeptCaption {
                get throws {
                    KernelKeptCaption(text: expected, language: "fr",
                                      translations: [.init(language: "en", text: try XCTUnwrap(expectedTranslated))])
                }
            }
        }
        struct Restored: Decodable { let label: String; let text: String; let expected: String }
        struct Written: Decodable { let label: String; let text: String }
        let links: [TrackedLink]
        let restored: [Restored]
        let unknown: [Written]
        let untracked: [Written]
        let pieces: [Piece]
    }

    private func trackedLinkVectors() throws -> TrackedLinkVectors {
        struct File: Decodable { let tracked: TrackedLinkVectors }
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "kernel-kept-links.vectors", withExtension: "json", subdirectory: "fixtures"))
        return try JSONDecoder().decode(File.self, from: Data(contentsOf: url)).tracked
    }

    // MARK: - La lecture d'un vocal

    func test_transcriptChoice_picksTheTrackThatSpeaksTheTextServed() {
        let original = KernelKeptPiece(mimeType: "audio/mp4", language: "fr",
                                       transcript: KernelKeptCaption(text: "Bonjour", language: "fr", translations: [.init(language: "en", text: "Hello")]))
        let english = KernelKeptPiece(role: KernelKeptPiece.translatedAudio, of: 0, mimeType: "audio/mpeg", language: "en")
        let served = KernelKeptTranscriptChoice.resolve(original, languages: ["en"])

        XCTAssertEqual(served, KernelKeptTranscriptChoice(text: "Hello", language: "en", isTranslated: true))
        XCTAssertEqual(KernelKeptTranscriptChoice.track(of: 0, in: [original, english], language: served.language), english)
        XCTAssertEqual(KernelKeptTranscriptChoice.track(of: 0, in: [original], language: served.language), original)
        XCTAssertEqual(KernelKeptTranscriptChoice.resolve(original, languages: []).text, "Bonjour")
    }

    // MARK: - Ce que la feuille en dit

    /// #22950 — la feuille dit de qui vient le message, et quand il est parti.
    func test_prepare_tellsTheSheetWhoWroteIt_andWhen() async {
        struct NoFile: MediaSaveSourceResolving {
            func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL { throw URLError(.fileDoesNotExist) }
        }
        guard case .ready(let parcel) = await KernelKeptPreparer.prepare(source(message()), resolver: NoFile(), recheck: { nil }) else {
            return XCTFail("un message sans fichier se prépare sans rien lire")
        }
        XCTAssertEqual(parcel.author, "Awa")
        XCTAssertEqual(parcel.date, sent)
    }

    // MARK: - Fabriques

    private func refusal(record: MessageRecord?, message: Message, hasAccess: Bool = true) -> KernelKeptRefusal? {
        KernelKeptGate.refusal(.reading(record, message: message, hasAccess: hasAccess, now: sent))
    }

    private func source(_ message: Message) -> KernelKeptSource {
        KernelKeptSource(account: "compte-a", message: message, messageType: "text", authorName: "Awa", keptAt: sent)
    }

    private func message(content: String = "Salut", expiresAt: Date? = nil, attachments: [MessageAttachment] = []) -> Message {
        Message(id: "m1", conversationId: "c1", senderId: "p2", content: content, expiresAt: expiresAt, createdAt: sent, attachments: attachments)
    }

    private func located(_ place: SharedPlace) -> Message {
        var located = message(content: "")
        located.location = place
        return located
    }

    private func photo(isViewOnce: Bool = false, isBlurred: Bool = false) -> MessageAttachment {
        MessageAttachment(id: "p1", messageId: "m1", fileName: "p1.jpg", mimeType: "image/jpeg", fileUrl: "https://staging.meeshy.me/p1.jpg",
                          isViewOnce: isViewOnce, isBlurred: isBlurred, width: 1200, height: 800)
    }

    private func voice() -> MessageAttachment {
        MessageAttachment(id: "v1", messageId: "m1", fileName: "v1.m4a", mimeType: "audio/mp4", fileUrl: "https://staging.meeshy.me/v1.m4a")
    }
}

extension MessageRecord {
    /// La fiche locale d'un message envoyé, telle que la base la tient.
    static func fixture(id: String = "m1", type: String = "text", source: String = "user", state: MessageState = .sent,
                        deletedAt: Date? = nil) -> MessageRecord {
        MessageRecord(
            localId: id, serverId: id, conversationId: "c1", senderId: "p2", content: "Salut", originalLanguage: "fr",
            messageType: type, messageSource: source, contentType: "text", state: state, retryCount: 0, lastError: nil,
            isEncrypted: false, encryptionMode: nil, encryptedPayload: nil, replyToId: nil, storyReplyToId: nil,
            forwardedFromId: nil, forwardedFromConversationId: nil, replyToJson: nil, forwardedFromJson: nil, expiresAt: nil, effectFlags: 0,
            maxViewOnceCount: nil, viewOnceCount: 0, isEdited: false, editedAt: nil, deletedAt: deletedAt, pinnedAt: nil, pinnedBy: nil,
            senderName: nil, senderUsername: nil, senderColor: nil, senderAvatarURL: nil, deliveredCount: 1, readCount: 0,
            deliveredToAllAt: nil, readByAllAt: nil, createdAt: Date(timeIntervalSince1970: 1_766_400_000), sentAt: nil, deliveredAt: nil,
            readAt: nil, updatedAt: Date(timeIntervalSince1970: 1_766_400_000), attachmentsJson: nil, reactionsJson: nil, reactionCount: 0,
            currentUserReactionsJson: nil, mentionedUsersJson: nil, cachedBubbleWidth: nil, cachedBubbleHeight: nil, cachedLastLineWidth: nil,
            cachedLineCount: nil, cachedTimestampInline: nil, layoutVersion: 0, layoutMaxWidth: nil, changeVersion: 0)
    }
}
