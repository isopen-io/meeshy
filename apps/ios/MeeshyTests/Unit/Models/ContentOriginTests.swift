import XCTest
import GRDB
import MeeshyE2EE
@testable import MeeshySDK
@testable import Meeshy

/// **#21177 — l'origine d'un contenu**, de la déclaration à l'envoi jusqu'au
/// marqueur « ⇲ » du pied de bulle. Planche `docs/product/planche-origine-et-audios.html`
/// § 2, variante A retenue par le porteur le 2026-11-30 : une icône seule,
/// la même pour collé, importé et transféré ; le direct reste nu ; une
/// origine absente ou inconnue ne marque rien.
@MainActor
final class ContentOriginTests: XCTestCase {

    private static let conversationId = "6ab16c0b67c87be0efa9a51e"
    private static let messageId = "6ab37099918d1dc34001a95d"
    private static let senderId = "6a9e11d7c2b84f0193ac56e1"
    private static let reader = "6a9e11d7c2b84f0193ac56e2"

    private static func payload(origin: String?, attachmentOrigin: String? = nil, audioKind: String? = nil) -> String {
        let messageOrigin = origin.map { "\"origin\":\"\($0)\"," } ?? ""
        let attachmentFields = [
            attachmentOrigin.map { "\"origin\":\"\($0)\"" },
            audioKind.map { "\"audioKind\":\"\($0)\"" }
        ].compactMap { $0 }
        let attachments = attachmentFields.isEmpty ? "" : """
        "attachments":[{"id":"6ab37099918d1dc34001a95e","fileName":"note.m4a","mimeType":"audio/mp4","fileSize":12,"fileUrl":"https://x/a.m4a",\(attachmentFields.joined(separator: ","))}],
        """
        return """
        {"id":"\(messageId)","conversationId":"\(conversationId)","senderId":"\(senderId)",
         "content":"Bonjour","messageType":"text","messageSource":"user",\(messageOrigin)\(attachments)
         "isEncrypted":false,"createdAt":"2026-11-30T09:00:00.000Z","updatedAt":"2026-11-30T09:00:00.000Z"}
        """
    }

    private func decode(_ json: String) throws -> APIMessage {
        try MeeshyCoders.decoder(.api).decode(APIMessage.self, from: Data(json.utf8))
    }

    // MARK: - Décodage tolérant

    func test_decode_servedOrigin_reachesTheMessage() throws {
        let message = try decode(Self.payload(origin: "pasted")).toMessage(currentUserId: Self.reader)

        XCTAssertEqual(message.origin, .pasted)
    }

    func test_decode_unknownOrigin_isAbsent_andTheMessageStillDecodes() throws {
        let api = try decode(Self.payload(origin: "teleported", attachmentOrigin: "beamed", audioKind: "hologram"))

        XCTAssertNil(api.origin)
        XCTAssertNil(api.attachments?.first?.origin)
        XCTAssertNil(api.attachments?.first?.audioKind)
    }

    func test_decode_attachmentOriginAndAudioKind_reachTheAttachment() throws {
        let message = try decode(Self.payload(origin: nil, attachmentOrigin: "imported", audioKind: "talkie"))
            .toMessage(currentUserId: Self.reader)

        XCTAssertEqual(message.attachments.first?.origin, .imported)
        XCTAssertEqual(message.attachments.first?.audioKind, .talkie)
    }

    func test_upsert_origin_survivesTheCache() async throws {
        let dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        let actor = MessagePersistenceActor(dbWriter: dbQueue)

        try await actor.upsertFromAPIMessages([try decode(Self.payload(origin: "forwarded", attachmentOrigin: "pasted"))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        let message = row.toMessage(currentUserId: Self.reader)
        XCTAssertEqual(message.origin, .forwarded)
        XCTAssertEqual(message.attachments.first?.origin, .pasted)
    }

    func test_upsert_payloadWithoutOrigin_keepsTheKnownOrigin() async throws {
        let dbQueue = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: dbQueue)
        let actor = MessagePersistenceActor(dbWriter: dbQueue)

        try await actor.upsertFromAPIMessages([try decode(Self.payload(origin: "pasted"))])
        try await actor.upsertFromAPIMessages([try decode(Self.payload(origin: nil))])

        let row = try XCTUnwrap(try actor.messages(for: Self.conversationId, limit: 10).first)
        XCTAssertEqual(row.toMessage(currentUserId: Self.reader).origin, .pasted,
                       "une projection qui ne sert pas l'origine n'efface pas celle qu'on connaît")
    }

    // MARK: - Le marqueur

    func test_marksExternal_pastedImportedForwarded_andNeverTheDirect() {
        XCTAssertTrue(ContentOrigin.marksExternal(message: .pasted, attachments: []))
        XCTAssertTrue(ContentOrigin.marksExternal(message: .typed, attachments: [.imported]))
        XCTAssertTrue(ContentOrigin.marksExternal(message: .forwarded, attachments: []))
        XCTAssertFalse(ContentOrigin.marksExternal(message: .typed, attachments: [.captured]))
        XCTAssertFalse(ContentOrigin.marksExternal(message: nil, attachments: [nil]),
                       "un contenu sans origine (ancien message, ancienne passerelle) ne porte aucun marqueur")
    }

    func test_bubbleContent_pastedMessage_isExternal_typedIsNot() throws {
        let pasted = try decode(Self.payload(origin: "pasted")).toMessage(currentUserId: Self.reader)
        let typed = try decode(Self.payload(origin: "typed")).toMessage(currentUserId: Self.reader)
        let legacy = try decode(Self.payload(origin: nil)).toMessage(currentUserId: Self.reader)

        XCTAssertTrue(BubbleContent(message: pasted, translations: [], preferredTranslation: nil, currentUserId: Self.reader).isExternal)
        XCTAssertFalse(BubbleContent(message: typed, translations: [], preferredTranslation: nil, currentUserId: Self.reader).isExternal)
        XCTAssertFalse(BubbleContent(message: legacy, translations: [], preferredTranslation: nil, currentUserId: Self.reader).isExternal)
    }

    func test_externalMark_isALoneGlyph_spokenAsExternalContent() {
        XCTAssertEqual(ExternalOriginMark.glyph, "⇲")
        XCTAssertFalse(ExternalOriginMark.spokenLabel.isEmpty)
        XCTAssertNotEqual(ExternalOriginMark.spokenLabel, "bubble.meta.externalOrigin",
                          "la clé est au catalogue : le lecteur d'écran dit une phrase, jamais la clé")
    }

    // MARK: - La déclaration à l'envoi

    private func outgoing(content: String, origin: ContentOrigin?) -> OutgoingMessage {
        OutgoingMessage(
            conversationId: ConversationID("c1"), content: content, relation: .none,
            attachments: .none, originalLanguage: "fr", origin: origin
        )
    }

    private func context() -> SendAttemptContext {
        SendAttemptContext(clientMessageId: MessageID("cid_1"), startedAt: Date(timeIntervalSince1970: 0),
                           intent: .none, language: "fr", reusesExistingRow: false)
    }

    func test_wireRequest_declaresTheTextOrigin() {
        let request = outgoing(content: "Salut", origin: .pasted).wireRequest(
            content: "Salut", isEncrypted: false, encryptionMode: nil, context: context(), wireEffectFlags: nil
        )

        XCTAssertEqual(request.origin, "pasted")
    }

    func test_wireRequest_neverDeclaresForwarded_norAnOriginWithoutText() {
        let forwarded = outgoing(content: "Salut", origin: .forwarded)
        let empty = outgoing(content: "", origin: .typed)

        XCTAssertNil(forwarded.declaredOrigin, "seule la passerelle écrit forwarded")
        XCTAssertNil(empty.declaredOrigin, "un message sans texte n'a pas de texte à qualifier")
    }

    func test_queueItem_carriesTheOriginForTheReplay() {
        let item = outgoing(content: "Salut", origin: .typed).retryQueueItem(context: context())

        XCTAssertEqual(item.origin, "typed")
    }

    func test_socketPayload_carriesTheOrigin_onlyWhenDeclared() {
        let declared = MessageSocketManager.shared.buildAttachmentPayload(
            conversationId: "c1", content: "texte", attachmentIds: ["a1"], replyToId: nil,
            originalLanguage: nil, isEncrypted: false, clientMessageId: "cid_1", sticker: nil, origin: "pasted"
        )
        let undeclared = MessageSocketManager.shared.buildAttachmentPayload(
            conversationId: "c1", content: "texte", attachmentIds: ["a1"], replyToId: nil,
            originalLanguage: nil, isEncrypted: false, clientMessageId: "cid_1", sticker: nil
        )

        XCTAssertEqual(declared["origin"] as? String, "pasted")
        XCTAssertNil(undeclared["origin"])
    }

    func test_tusCreationMetadata_declaresOriginAndAudioKind_andKeepsCapturedInApp() {
        let header = TusUploadManager.creationMetadata(
            fileName: "prise.m4a", mimeType: "audio/mp4", uploadContext: nil, thumbHash: nil, transcription: nil,
            capturedInApp: true, provenance: UploadProvenance(origin: .captured, audioKind: .voice)
        )
        let keys = Dictionary(uniqueKeysWithValues: header.split(separator: ",").map { pair -> (String, String) in
            let parts = pair.split(separator: " ", maxSplits: 1).map(String.init)
            let value = parts.count > 1 ? Data(base64Encoded: parts[1]).flatMap { String(data: $0, encoding: .utf8) } ?? "" : ""
            return (parts[0], value)
        })

        XCTAssertEqual(keys["origin"], "captured")
        XCTAssertEqual(keys["audiokind"], "voice")
        XCTAssertEqual(keys["capturedinapp"], "true", "les passerelles antérieures lisent encore capturedInApp")
    }

    func test_tusCreationMetadata_withoutProvenance_isUnchanged() {
        let header = TusUploadManager.creationMetadata(
            fileName: "doc.pdf", mimeType: "application/pdf", uploadContext: nil, thumbHash: nil,
            transcription: nil, capturedInApp: false
        )

        XCTAssertFalse(header.contains("origin "))
        XCTAssertFalse(header.contains("audiokind "))
    }

    // MARK: - Ce que le composer déclare

    func test_promoted_cameraIsCaptured_libraryIsImported_pasteIsPasted() {
        let prete = MessageAttachment(id: "p", mimeType: "image/jpeg")

        let camera = PreparationTracking.promoted(prete, capturedInApp: true)
        let galerie = PreparationTracking.promoted(prete, capturedInApp: false, origin: .imported)
        let colle = PreparationTracking.promoted(prete, capturedInApp: false, origin: .pasted)

        XCTAssertEqual(camera.origin, .captured)
        XCTAssertTrue(camera.capturedInApp)
        XCTAssertEqual(galerie.origin, .imported)
        XCTAssertFalse(galerie.capturedInApp)
        XCTAssertEqual(colle.origin, .pasted)
    }

    func test_promoted_neverDeclaresForwarded() {
        let prete = MessageAttachment(id: "p", mimeType: "image/jpeg")

        XCTAssertNil(PreparationTracking.promoted(prete, capturedInApp: false, origin: .forwarded).origin)
    }

    func test_composerText_onePasteMakesTheDraftPasted_anEmptiedDraftIsTypedAgain() {
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.pasted, text: "Bonjour et collé"), .pasted,
                       "un seul collage accepté suffit, la frappe qui suit ne l'efface pas")
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.pasted, text: ""), .typed)
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.typed, text: "Bonjour"), .typed)
    }

    func test_composerTextModel_pasteThenEmpty_returnsToTyped() {
        let model = ConversationComposerTextModel()
        XCTAssertEqual(model.origin, .typed)

        model.text = "copié"
        model.notePaste()
        XCTAssertEqual(model.origin, .pasted)

        model.text = ""
        XCTAssertEqual(model.origin, .typed)
    }

    func test_composerTextModel_restoredDraft_declaresNoOrigin_untilAPasteOrAnEmptying() {
        let model = ConversationComposerTextModel()

        model.restore("collé hier, rouvert aujourd'hui")
        XCTAssertNil(model.origin, "on ne sait plus s'il a été tapé ou collé : aucune origine, aucun marqueur")

        model.text = "collé hier, rouvert aujourd'hui, et complété"
        XCTAssertNil(model.origin)

        model.notePaste()
        XCTAssertEqual(model.origin, .pasted)

        model.restore("")
        XCTAssertEqual(model.origin, .typed)
    }

    func test_draftRestoration_goesThroughTheModelRestore() throws {
        let coordinator = try AppSourceGuard.unit("Meeshy/Features/Main/Views/ConversationView+DraftCoordinator.swift")

        XCTAssertTrue(coordinator.contains("composerText.restore(draft.text)"))
        XCTAssertFalse(coordinator.contains("composerText.text = draft.text"))
    }

    // MARK: - #21179 — chaque producteur déclare la nature de son audio

    func test_uploadItem_voiceRecording_declaresACapturedVoice() {
        let recorded = MessageAttachment.audio(durationMs: 12_000, origin: .captured, audioKind: .voice)

        XCTAssertEqual(MediaGroupUploadItem.provenance(of: recorded), UploadProvenance(origin: .captured, audioKind: .voice))
    }

    func test_uploadItem_pickedAudioFile_declaresAnImportedFile() {
        let picked = MessageAttachment(originalName: "Réunion.m4a", mimeType: "audio/mp4", origin: .imported,
                                       audioKind: AudioKind.declared(forPickedMimeType: "audio/mp4"))

        XCTAssertEqual(MediaGroupUploadItem.provenance(of: picked), UploadProvenance(origin: .imported, audioKind: .file))
    }

    func test_uploadItem_legacyCaptureWithoutOrigin_stillDeclaresCaptured() {
        let legacy = MessageAttachment(mimeType: "image/jpeg", capturedInApp: true)

        XCTAssertEqual(MediaGroupUploadItem.provenance(of: legacy), UploadProvenance(origin: .captured))
    }

    func test_talkieCopy_isACapturedTalkie() {
        XCTAssertEqual(UploadProvenance.talkieCopy, UploadProvenance(origin: .captured, audioKind: .talkie))
    }

    // MARK: - D8 (#22890) — un texte né d'une réponse suggérée locale

    func test_suggested_isADeclarableLiveOrigin_thatMarksNothing() throws {
        let served = try decode(Self.payload(origin: "suggested")).toMessage(currentUserId: Self.reader)

        XCTAssertEqual(ContentOrigin(wire: "suggested"), .suggested)
        XCTAssertEqual(ContentOrigin.suggested.declarable, .suggested)
        XCTAssertFalse(ContentOrigin.suggested.isExternal)
        XCTAssertEqual(served.origin, .suggested)
        XCTAssertFalse(BubbleContent(message: served, translations: [], preferredTranslation: nil, currentUserId: Self.reader).isExternal,
                       "D14 : aucune marque visible sur un texte né d'une suggestion")
    }

    func test_anAttachment_neverDeclaresSuggested() {
        let prete = MessageAttachment(id: "p", mimeType: "image/jpeg")

        XCTAssertNil(ContentOrigin.suggested.declarableForAttachment, "une suggestion n'est que du texte")
        XCTAssertNil(ContentOrigin.forwarded.declarableForAttachment)
        XCTAssertEqual(ContentOrigin.imported.declarableForAttachment, .imported)
        XCTAssertNil(UploadProvenance(origin: .suggested).origin)
        XCTAssertNil(PreparationTracking.promoted(prete, capturedInApp: false, origin: .suggested).origin)
    }

    func test_inClear_suggestedNeverTravelsBesideACiphertext_everyOtherOriginIsUnchanged() {
        XCTAssertNil(ContentOrigin.suggested.inClear(endToEnd: true))
        XCTAssertEqual(ContentOrigin.suggested.inClear(endToEnd: false), .suggested)
        for origin in ContentOrigin.allCases where origin != .suggested {
            XCTAssertEqual(origin.inClear(endToEnd: true), origin, "\(origin)")
            XCTAssertEqual(origin.inClear(endToEnd: false), origin, "\(origin)")
        }
    }

    func test_plainSendPaths_declareSuggested() {
        let suggested = outgoing(content: "Avec plaisir", origin: .suggested)

        XCTAssertEqual(suggested.wireRequest(content: "Avec plaisir", isEncrypted: false, encryptionMode: nil,
                                             context: context(), wireEffectFlags: nil).origin, "suggested")
        XCTAssertEqual(suggested.retryQueueItem(context: context()).origin, "suggested")
        XCTAssertEqual(suggested.offlineQueueItem(clientMessageId: MessageID("cid_1"), intent: .none).origin, "suggested")
    }

    private func libsignalRequest(_ message: OutgoingMessage) -> SendMessageRequest {
        message.libsignalWireRequest(
            context: context(), wireEffectFlags: nil, senderDeviceId: 1,
            envelopes: [E2EEOutgoingEnvelope(userId: "b", deviceId: 1, registrationId: 5, type: 2, body: "eA==")],
            unapprovedOwnDevices: []
        )
    }

    func test_libsignalWireRequest_neverWritesSuggestedInClear_andKeepsTypedAndPasted() throws {
        let request = libsignalRequest(outgoing(content: "Avec plaisir", origin: .suggested))
        let wire = String(decoding: try JSONEncoder().encode(request), as: UTF8.self)

        XCTAssertNil(request.origin)
        XCTAssertFalse(wire.contains("suggested"), "la provenance d'une suggestion ne voyage que dans le chiffré")
        XCTAssertEqual(libsignalRequest(outgoing(content: "Salut", origin: .typed)).origin, "typed")
        XCTAssertEqual(libsignalRequest(outgoing(content: "Salut", origin: .pasted)).origin, "pasted")
    }

    private static let sealedConversation = "6ab16c0b67c87be0efa9a51f"

    private func sealer(_ endToEnd: MockEndToEndMessaging = MockEndToEndMessaging()) -> EndToEndSendSealer {
        EndToEndSendSealer(
            conversationId: Self.sealedConversation, encryptionModes: [E2EEWire.mode], isDirect: true,
            peerUserId: Self.reader, senderUserId: Self.senderId, endToEnd: endToEnd
        )
    }

    func test_sealedContent_carriesTheDeclaredOrigin_andNoneWithoutText() throws {
        let suggested = sealer().content(of: outgoing(content: "Avec plaisir", origin: .suggested), context: context())
        let pasted = sealer().content(of: outgoing(content: "Salut", origin: .pasted), context: context())
        let empty = sealer().content(of: outgoing(content: "  ", origin: .suggested), context: context())

        XCTAssertEqual(suggested.origin, .suggested)
        XCTAssertTrue(String(decoding: try suggested.encoded(), as: UTF8.self).contains(#""origin":"suggested""#))
        XCTAssertEqual(pasted.origin, .pasted)
        XCTAssertNil(empty.origin, "sans texte, aucune provenance de texte")
    }

    func test_replayFromTheVault_keepsTheSealedOrigin_andStillNeverWritesItInClear() async throws {
        let sut = sealer()
        let kept = await sut.keep(outgoing(content: "Avec plaisir", origin: .suggested), context: context())
        XCTAssertTrue(kept)
        let failed = Message(id: "cid_1", clientMessageId: "cid_1", conversationId: Self.sealedConversation, senderId: Self.senderId,
                             content: "", originalLanguage: "fr", isEncrypted: true, encryptionMode: E2EEWire.mode,
                             deliveryStatus: .failed, isMe: true)

        let replay = await sut.replay(of: failed)

        XCTAssertEqual(replay.origin, .suggested)
        XCTAssertEqual(sut.content(of: replay, context: context()).origin, .suggested)
        XCTAssertNil(libsignalRequest(replay).origin)
    }

    func test_composerText_suggestedSurvivesOnlyTheUnmodifiedSuggestion() {
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.suggested, text: "Avec plaisir", suggestion: "Avec plaisir"), .suggested)
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.suggested, text: "Avec plaisir \n", suggestion: "Avec plaisir"), .suggested,
                       "un blanc de fin ne change pas le texte qui part")
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.suggested, text: "Avec plaisir !", suggestion: "Avec plaisir"), .typed)
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.suggested, text: "", suggestion: "Avec plaisir"), .typed)
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.suggested, text: "Avec plaisir", suggestion: nil), .typed)
        XCTAssertEqual(ComposerTextOriginLaw.afterEdit(.pasted, text: "Avec plaisir !", suggestion: "Avec plaisir"), .pasted)
        XCTAssertNil(ComposerTextOriginLaw.afterEdit(nil, text: "brouillon repris", suggestion: nil))
    }

    func test_composerTextModel_insertedSuggestion_isSuggested_untilItIsEdited() {
        let model = ConversationComposerTextModel()

        model.text = "Avec plaisir"
        model.noteSuggestion("Avec plaisir")
        XCTAssertEqual(model.origin, .suggested)

        model.text = "Avec plaisir "
        XCTAssertEqual(model.origin, .suggested)

        model.text = "Avec plaisir, à demain"
        XCTAssertEqual(model.origin, .typed)

        model.text = "Avec plaisir"
        XCTAssertEqual(model.origin, .typed, "une suggestion retouchée est écrite par l'auteur, même revenue à l'identique")
    }

    func test_composerTextModel_aSecondSuggestion_replacesTheFirst_andThePasteOrTheEmptyingWins() {
        let model = ConversationComposerTextModel()

        model.text = "Oui"
        model.noteSuggestion("Oui")
        model.text = "Non merci"
        model.noteSuggestion("Non merci")
        XCTAssertEqual(model.origin, .suggested)

        model.notePaste()
        XCTAssertEqual(model.origin, .pasted)

        model.text = ""
        XCTAssertEqual(model.origin, .typed)
        model.text = "Non merci"
        XCTAssertEqual(model.origin, .typed, "l'envoi vide le champ : la suggestion d'avant ne se rappelle pas")
    }
}
