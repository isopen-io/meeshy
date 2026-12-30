import XCTest
@testable import Meeshy
import MeeshySDK

@MainActor
final class QuotedReferenceFactoryTests: XCTestCase {

    private func makeQuoted(
        content: String = "Hello", attachments: [MessageAttachment] = [], isEncrypted: Bool = false
    ) -> Message {
        Message(
            id: "q1",
            conversationId: "000000000000000000000091",
            senderId: "000000000000000000000002",
            content: content,
            isEncrypted: isEncrypted,
            attachments: attachments,
            senderName: "Bob",
            senderAvatarURL: "https://cdn.meeshy.me/bob.jpg",
            isMe: false
        )
    }

    private func makePhoto(
        id: String, thumbnailUrl: String? = "https://cdn.meeshy.me/t.jpg", isViewOnce: Bool = false
    ) -> MessageAttachment {
        MessageAttachment(
            id: id, mimeType: "image/jpeg", fileSize: 100, fileUrl: "https://cdn.meeshy.me/\(id).jpg",
            isViewOnce: isViewOnce, width: 10, height: 20, thumbnailUrl: thumbnailUrl, thumbHash: "hash"
        )
    }

    func test_plainMessage_servesTheElectedText_andCarriesTheAvatar() {
        let reference = QuotedReferenceFactory.reference(
            quoting: makeQuoted(), citing: nil, servedText: { "Bonjour" }
        )

        XCTAssertEqual(reference.previewText, "Bonjour")
        XCTAssertEqual(reference.authorAvatarUrl, "https://cdn.meeshy.me/bob.jpg")
        XCTAssertEqual(reference.authorName, "Bob")
    }

    func test_quotedMissedCall_saysTheOutcomeFromTheReadersSide_neverTheFrenchFallback() {
        let call = CallSummaryMetadata(
            callId: "c-1", initiatorId: "u-ama", callType: .audio, outcome: .missed,
            durationSeconds: 0, bytesTotal: nil, bytesEstimated: false, networkQuality: nil
        )
        let quoted = Message(
            id: "q-call", conversationId: "000000000000000000000091", senderId: "000000000000000000000002",
            content: "Appel manqué (repli)", messageSource: .system, senderName: "Ama", callSummary: call
        )
        let strings = ConversationPreviewCatalog.strings()

        let received = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, viewerId: "u-kofi", servedText: { nil })
        let placed = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, viewerId: "u-ama", servedText: { nil })

        XCTAssertEqual(received.previewText, strings(.callMissed))
        XCTAssertEqual(placed.previewText, strings(.callUnanswered))
    }

    func test_quotedArrival_saysTheArrivalInTheAppLanguage() {
        let join = JoinNoticeMetadata(participantId: "p-1", displayName: "Bruno", isAnonymous: false, viaShareLink: false)
        let quoted = Message(
            id: "q-join", conversationId: "000000000000000000000091", senderId: "000000000000000000000002",
            content: "Bruno a rejoint (repli)", messageSource: .system, joinNotice: join
        )

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, viewerId: "u-kofi", servedText: { nil })

        XCTAssertEqual(reference.previewText, ConversationPreviewCatalog.strings()(.systemMemberJoined, ["actor": "Bruno"]))
    }

    func test_noServedTranslation_fallsBackOnTheOriginal() {
        let reference = QuotedReferenceFactory.reference(quoting: makeQuoted(), citing: nil, servedText: { nil })

        XCTAssertEqual(reference.previewText, "Hello")
    }

    func test_encryptedMessage_neverAsksForTheServedText_andShowsTheLockedPlaceholder() {
        var asked = false
        let quoted = makeQuoted(attachments: [makePhoto(id: "p1")], isEncrypted: true)

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { asked = true; return "secret" })

        XCTAssertFalse(asked)
        XCTAssertEqual(reference.previewText, "🔒 🖼️")
        XCTAssertNil(reference.attachmentThumbnailUrl)
        XCTAssertNil(reference.attachmentFileUrl)
        XCTAssertNil(reference.attachmentThumbHash)
        XCTAssertEqual(reference.attachmentIsProtected, true)
    }

    func test_viewOncePiece_hidesItsThumbnail_butKeepsTheText() {
        let quoted = makeQuoted(attachments: [makePhoto(id: "p1", isViewOnce: true)])

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { nil })

        XCTAssertEqual(reference.previewText, "Hello")
        XCTAssertNil(reference.attachmentThumbnailUrl)
        XCTAssertNil(reference.attachmentThumbHash)
    }

    func test_imageWithoutServerThumbnail_showsTheFileItself() {
        let quoted = makeQuoted(attachments: [makePhoto(id: "p1", thumbnailUrl: nil)])

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { nil })

        XCTAssertEqual(reference.attachmentThumbnailUrl, "https://cdn.meeshy.me/p1.jpg")
    }

    func test_emptyContent_isSaidByItsRepresentativeMedia() {
        let quoted = makeQuoted(content: "", attachments: [makePhoto(id: "p1")])

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { "ignoré" })

        XCTAssertNotEqual(reference.previewText, "ignoré")
        XCTAssertFalse(reference.previewText.isEmpty)
    }

    // MARK: - #6122 — sans texte, la citation dit ce que la pièce porte

    private func makePiece(mimeType: String, name: String, audioKind: AudioKind? = nil, isViewOnce: Bool = false) -> MessageAttachment {
        var piece = MessageAttachment(id: "a1", originalName: name, mimeType: mimeType, fileSize: 100,
                                      fileUrl: "https://cdn.meeshy.me/a1", isViewOnce: isViewOnce)
        piece.audioKind = audioKind
        return piece
    }

    private func preview(of quoted: Message, transcript: String? = nil) -> String {
        QuotedReferenceFactory.reference(
            quoting: quoted, citing: nil, servedTranscript: { _ in transcript }, servedText: { nil }
        ).previewText
    }

    func test_voiceWithoutText_saysTheTranscriptItsBubblePlays() {
        let quoted = makeQuoted(content: "", attachments: [makePiece(mimeType: "audio/mp4", name: "note.m4a", audioKind: .voice)])

        XCTAssertEqual(preview(of: quoted, transcript: "Bonjour le monde"), "Bonjour le monde")
        XCTAssertEqual(preview(of: quoted), MediaKindLabel.summary(.audio), "sans transcription : son libellé, jamais son fichier")
    }

    func test_fileWithoutText_saysItsName() {
        let document = makeQuoted(content: "", attachments: [makePiece(mimeType: "application/pdf", name: "contrat.pdf")])
        let unnamed = makeQuoted(content: "", attachments: [makePiece(mimeType: "application/pdf", name: "")])

        XCTAssertEqual(preview(of: document), "contrat.pdf")
        XCTAssertEqual(preview(of: unnamed), MediaKindLabel.summary(.file))
    }

    func test_talkie_neverShowsItsTranscript() {
        let piece = makePiece(mimeType: "audio/mp4", name: "note.m4a", audioKind: .talkie)

        XCTAssertEqual(preview(of: makeQuoted(content: "", attachments: [piece]), transcript: "secret"),
                       MediaKindLabel.summary(for: piece))
    }

    func test_protectedPiece_neverAsksForItsTranscript_norSaysItsName() {
        var asked = false
        let voice = makeQuoted(content: "", attachments: [
            makePiece(mimeType: "audio/mp4", name: "secret.m4a", audioKind: .file, isViewOnce: true)
        ])
        let document = makeQuoted(content: "", attachments: [makePiece(mimeType: "application/pdf", name: "secret.pdf", isViewOnce: true)])

        let reference = QuotedReferenceFactory.reference(
            quoting: voice, citing: nil, servedTranscript: { _ in asked = true; return "secret" }, servedText: { nil })

        XCTAssertFalse(asked)
        XCTAssertEqual(reference.previewText, MediaKindLabel.summary(.audio))
        XCTAssertEqual(preview(of: document), MediaKindLabel.summary(.file))
    }

    /// L'échéance d'un éphémère est absente tant que son décompte n'a pas démarré : la loi de sortie tranche, pas la date.
    func test_ephemeralMessage_keepsItsPieceSilent_withOrWithoutADeadline() {
        let voice = makePiece(mimeType: "audio/mp4", name: "note.m4a", audioKind: .voice)
        let document = makePiece(mimeType: "application/pdf", name: "secret.pdf")
        let card = makePiece(mimeType: "text/vcard", name: "Zoé.vcf")
        XCTAssertEqual(preview(of: makeQuoted(content: "", attachments: [card])), "👤 Zoé", "un message ordinaire dit son contact")
        let lifetimes: [(String, (inout Message) -> Void)] = [
            ("échéance", { $0.expiresAt = Date(timeIntervalSinceNow: 60) }),
            ("bit éphémère seul", { $0.effects = MessageEffects(flags: .ephemeral) }),
            ("bit après lecture seul", { $0.effects = MessageEffects(flags: .ephemeralAfterRead) }),
            ("durée sans date", { $0.effects.ephemeralDuration = 30 }),
        ]
        for (name, declare) in lifetimes {
            var asked = false
            var quotedVoice = makeQuoted(content: "", attachments: [voice])
            var quotedDocument = makeQuoted(content: "", attachments: [document])
            var quotedCard = makeQuoted(content: "", attachments: [card])
            declare(&quotedVoice)
            declare(&quotedDocument)
            declare(&quotedCard)

            let reference = QuotedReferenceFactory.reference(
                quoting: quotedVoice, citing: nil, servedTranscript: { _ in asked = true; return "secret" }, servedText: { nil })

            XCTAssertFalse(asked, name)
            XCTAssertEqual(reference.previewText, MediaKindLabel.summary(.audio), name)
            XCTAssertEqual(preview(of: quotedDocument), MediaKindLabel.summary(.file), name)
            XCTAssertEqual(preview(of: quotedCard), MediaKindLabel.summary(.file), name)
        }
    }

    func test_ephemeralBitsOnThePieceAlone_keepItSilent() {
        for flags in [MessageEffectFlags.ephemeral, .ephemeralAfterRead] {
            var voice = makePiece(mimeType: "audio/mp4", name: "note.m4a", audioKind: .voice)
            voice.effectFlags = flags.rawValue
            var document = makePiece(mimeType: "application/pdf", name: "secret.pdf")
            document.effectFlags = flags.rawValue

            XCTAssertEqual(preview(of: makeQuoted(content: "", attachments: [voice]), transcript: "secret"), MediaKindLabel.summary(.audio))
            XCTAssertEqual(preview(of: makeQuoted(content: "", attachments: [document])), MediaKindLabel.summary(.file))
        }
    }

    func test_citedPiece_winsOverTheRepresentative_andDropsThePieceCount() {
        let quoted = makeQuoted(attachments: [makePhoto(id: "p1"), makePhoto(id: "p2"), makePhoto(id: "p3")])

        let whole = QuotedReferenceFactory.reference(quoting: quoted, citing: nil, servedText: { nil })
        let named = QuotedReferenceFactory.reference(quoting: quoted, citing: makePhoto(id: "p3"), servedText: { nil })

        XCTAssertEqual(whole.attachmentId, "p1")
        XCTAssertEqual(whole.quotedPieceCount, 3)
        XCTAssertEqual(named.attachmentId, "p3")
        XCTAssertNil(named.quotedPieceCount)
    }

    func test_citedPieceFromAnotherMessage_fallsBackOnTheRepresentative() {
        let quoted = makeQuoted(attachments: [makePhoto(id: "p1")])

        let reference = QuotedReferenceFactory.reference(quoting: quoted, citing: makePhoto(id: "elsewhere"), servedText: { nil })

        XCTAssertEqual(reference.attachmentId, "p1")
    }
}

/// #25302 — répondre à une carte de position pose, au-dessus du champ, un repère
/// et ce que la carte dit du lieu : son nom et son adresse, sinon le nom qu'elle
/// a trouvé, sinon « Position ». Jamais des coordonnées, jamais une ligne vide.
@MainActor
final class QuotedPlaceLinesTests: XCTestCase {

    private let flore = SharedPlace(latitude: 48.854, longitude: 2.333, name: "Café de Flore",
                                    address: "172 Bd Saint-Germain, Paris")

    private func quoted(location: SharedPlace? = nil, attachments: [MessageAttachment] = []) -> Message {
        Message(id: "q1", conversationId: "000000000000000000000091", content: "",
                attachments: attachments, senderName: "Bob", isMe: false, location: location)
    }

    func test_quotedPlace_messageLocation_isThePlaceOfTheCard() {
        XCTAssertEqual(BubbleLocationLines.quotedPlace(of: quoted(location: flore), isProtected: false), flore)
    }

    func test_quotedPlace_locationAttachment_isThePlaceOfTheAttachmentCard() {
        let pin = MessageAttachment(id: "a1", originalName: "Gare de Lyon", mimeType: "application/x-location",
                                    latitude: 48.844, longitude: 2.374)
        let place = BubbleLocationLines.quotedPlace(of: quoted(attachments: [pin]), isProtected: false)
        XCTAssertEqual(place, SharedPlace(latitude: 48.844, longitude: 2.374, name: "Gare de Lyon"))
    }

    func test_quotedPlace_protectedMessage_showsNoPlace() {
        XCTAssertNil(BubbleLocationLines.quotedPlace(of: quoted(location: flore), isProtected: true))
    }

    func test_quotedPlace_messageWithoutPlace_isNil() {
        XCTAssertNil(BubbleLocationLines.quotedPlace(of: quoted(), isProtected: false))
        XCTAssertNil(BubbleLocationLines.quotedPlace(of: nil, isProtected: false))
    }

    func test_quoted_withNameAndAddress_saysTheNameThenTheAddress() {
        XCTAssertEqual(BubbleLocationLines.quoted(flore, found: nil),
                       .init(title: "Café de Flore", subtitle: "172 Bd Saint-Germain, Paris"))
    }

    func test_quoted_withAnAddressOnly_saysTheAddress() {
        let place = SharedPlace(latitude: 48.8, longitude: 2.3, address: "10 rue de Rivoli, Paris")
        XCTAssertEqual(BubbleLocationLines.quoted(place, found: "Le Marais, Paris"),
                       .init(title: "10 rue de Rivoli, Paris", subtitle: nil))
    }

    func test_quoted_withoutNameNorAddress_saysWhatTheCardFound() {
        let place = SharedPlace(latitude: 48.8, longitude: 2.3, name: " ", address: "")
        XCTAssertEqual(BubbleLocationLines.quoted(place, found: "Le Marais, Paris"),
                       .init(title: "Le Marais, Paris", subtitle: nil))
    }

    func test_quoted_nothingKnown_saysPosition_neverCoordinates() {
        let place = SharedPlace(latitude: 48.85341, longitude: 2.3488)
        let lines = BubbleLocationLines.quoted(place, found: nil)
        XCTAssertEqual(lines, .init(title: MediaKindLabel.name(.location), subtitle: nil))
        XCTAssertFalse(lines.title.isEmpty)
        XCTAssertFalse(lines.title.contains("48"), "aucune coordonnée brute")
    }

    func test_quoted_liveShare_saysTheSameLinesAsAFixedPlace() {
        let live = SharedPlace(latitude: flore.latitude, longitude: flore.longitude, name: flore.name,
                               address: flore.address, live: SharedPlaceLive(durationMinutes: 60))
        XCTAssertEqual(BubbleLocationLines.quotedPlace(of: quoted(location: live), isProtected: false), live)
        XCTAssertEqual(BubbleLocationLines.quoted(live, found: nil), BubbleLocationLines.quoted(flore, found: nil))
    }

    func test_composerBanner_drawsThePinAndTheLinesOfTheQuotedPlace() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let banner = AppSourceGuard.stripComments(try String(
            contentsOf: root.appendingPathComponent("Meeshy/Features/Main/Views/ConversationView+ComposerBanners.swift"),
            encoding: .utf8))
        XCTAssertTrue(banner.contains("BubbleLocationLines.quotedPlace(of: quoted, isProtected: reply.quotedMediaIsProtected)"),
                      "le bandeau lit le lieu du message cité, jamais celui d'un message protégé")
        XCTAssertTrue(banner.contains("LocationPlaceNamer.knownName(at:"),
                      "le nom trouvé est celui que la carte a déjà résolu, sans nouvelle demande")
    }
}
