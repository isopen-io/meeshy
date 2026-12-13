import XCTest
import UIKit
@testable import Meeshy
import MeeshySDK

/// Éditer une pièce jointe audio doit REMPLACER le chip existant dans la zone
/// de composition — jamais en créer un second (même contrat que l'éditeur
/// d'image : remplacement par id). Reproduit le bug « deux audio dans les
/// attachements » signalé sur le composeur de message.
@MainActor
final class ConversationComposerStateTests: XCTestCase {

    private func makeStateWithAudio(
        attachmentId: String = "audio-1",
        originalURL: URL = URL(fileURLWithPath: "/tmp/original.m4a"),
        durationMs: Int = 3000
    ) -> ConversationComposerState {
        var state = ConversationComposerState()
        state.pendingAttachments = [
            MessageAttachment(id: attachmentId, mimeType: "audio/mp4", duration: durationMs, channels: 2)
        ]
        state.pendingMediaFiles[attachmentId] = originalURL
        return state
    }

    /// Retirer une pièce de la zone l'ôte avec sa vignette et sa marque de Kernel, et rend le fichier à effacer ;
    /// les autres pièces restent intactes.
    func test_detach_dropsThePieceWithItsThumbnailAndKernelMark_andHandsBackItsFile() {
        var state = makeStateWithAudio(attachmentId: "audio-1", originalURL: URL(fileURLWithPath: "/tmp/a.m4a"))
        state.pendingAttachments.append(MessageAttachment(id: "audio-2", mimeType: "audio/mp4", duration: 1000, channels: 1))
        state.pendingMediaFiles["audio-2"] = URL(fileURLWithPath: "/tmp/b.m4a")
        state.pendingThumbnails["audio-1"] = UIImage()
        state.kernelPieceIds = ["audio-1", "audio-2"]

        let files = state.detach(["audio-1"])

        XCTAssertEqual(files, [URL(fileURLWithPath: "/tmp/a.m4a")])
        XCTAssertEqual(state.pendingAttachments.map(\.id), ["audio-2"])
        XCTAssertEqual(Array(state.pendingMediaFiles.keys), ["audio-2"])
        XCTAssertNil(state.pendingThumbnails["audio-1"])
        XCTAssertEqual(state.kernelPieceIds, ["audio-2"])
    }

    func test_openDoor_camera_presentsTheCamera() {
        var state = ConversationComposerState()

        state.open(.camera)

        XCTAssertTrue(state.showCamera)
        XCTAssertFalse(state.attachmentsRequested)
    }

    func test_openDoor_attachments_raisesTheTrayTrigger() {
        var state = ConversationComposerState()

        state.open(.attachments)

        XCTAssertTrue(state.attachmentsRequested)
        XCTAssertFalse(state.showCamera)
    }

    func test_applyEditedAudio_replacesChipInPlace_doesNotAppend() {
        var state = makeStateWithAudio(attachmentId: "audio-1")

        state.applyEditedAudio(
            attachmentId: "audio-1",
            editedURL: URL(fileURLWithPath: "/tmp/edited.m4a"),
            durationMs: 1800
        )

        XCTAssertEqual(state.pendingAttachments.count, 1)
        XCTAssertEqual(state.pendingAttachments.first?.id, "audio-1")
        XCTAssertEqual(state.pendingAttachments.first?.type, .audio)
    }

    func test_applyEditedAudio_updatesDurationOfReplacedChip() {
        var state = makeStateWithAudio(attachmentId: "audio-1", durationMs: 3000)

        state.applyEditedAudio(
            attachmentId: "audio-1",
            editedURL: URL(fileURLWithPath: "/tmp/edited.m4a"),
            durationMs: 1800
        )

        XCTAssertEqual(state.pendingAttachments.first?.duration, 1800)
    }

    func test_applyEditedAudio_routesMediaFileToEditedFile() {
        let edited = URL(fileURLWithPath: "/tmp/edited.m4a")
        var state = makeStateWithAudio(attachmentId: "audio-1")

        state.applyEditedAudio(attachmentId: "audio-1", editedURL: edited, durationMs: 1800)

        XCTAssertEqual(state.pendingMediaFiles["audio-1"], edited)
    }

    func test_applyEditedAudio_returnsStaleURLForCleanup() {
        let original = URL(fileURLWithPath: "/tmp/original.m4a")
        var state = makeStateWithAudio(attachmentId: "audio-1", originalURL: original)

        let stale = state.applyEditedAudio(
            attachmentId: "audio-1",
            editedURL: URL(fileURLWithPath: "/tmp/edited.m4a"),
            durationMs: 1800
        )

        XCTAssertEqual(stale, original)
    }

    func test_applyEditedAudio_clampsTinyDurationToFloor() {
        var state = makeStateWithAudio(attachmentId: "audio-1")

        state.applyEditedAudio(
            attachmentId: "audio-1",
            editedURL: URL(fileURLWithPath: "/tmp/edited.m4a"),
            durationMs: 100
        )

        XCTAssertEqual(state.pendingAttachments.first?.duration, 500)
    }

    func test_applyEditedAudio_unknownAttachment_appendsSingleChip() {
        var state = ConversationComposerState()

        state.applyEditedAudio(
            attachmentId: "audio-new",
            editedURL: URL(fileURLWithPath: "/tmp/edited.m4a"),
            durationMs: 2000
        )

        XCTAssertEqual(state.pendingAttachments.count, 1)
        XCTAssertEqual(state.pendingAttachments.first?.id, "audio-new")
        XCTAssertEqual(state.pendingAttachments.first?.type, .audio)
    }

    // MARK: - Vidéo éditée (#8443)

    private func makeStateWithVideo(attachmentId: String = "video-1",
                                    originalURL: URL = URL(fileURLWithPath: "/tmp/original.mp4"))
        -> ConversationComposerState {
        var state = ConversationComposerState()
        state.pendingAttachments = [
            MessageAttachment(id: attachmentId, mimeType: "video/mp4", width: 1080, height: 1920, duration: 9000)
        ]
        state.pendingMediaFiles[attachmentId] = originalURL
        return state
    }

    private func editResult(url: URL, didEdit: Bool, duration: Double = 4.5) -> VideoEditResult {
        VideoEditResult(url: url, didEdit: didEdit, duration: duration,
                        transcriptionText: nil, captions: [], captionLanguageCode: nil)
    }

    func test_applyEditedVideo_edited_remplaceLeFichierQuiPart() {
        let edited = URL(fileURLWithPath: "/tmp/edited.mp4")
        var state = makeStateWithVideo()

        let stale = state.applyEditedVideo(attachmentId: "video-1", result: editResult(url: edited, didEdit: true))

        XCTAssertEqual(state.pendingMediaFiles["video-1"], edited, "La vidéo éditée doit être celle qui part")
        XCTAssertEqual(stale, URL(fileURLWithPath: "/tmp/original.mp4"))
        XCTAssertEqual(state.pendingAttachments.count, 1, "Remplacement par id, jamais un second chip")
        XCTAssertEqual(state.pendingAttachments.first?.id, "video-1")
        XCTAssertEqual(state.pendingAttachments.first?.duration, 4500)
        XCTAssertEqual(state.pendingAttachments.first?.width, 1080)
    }

    /// #9775 — rognée dans la scène, une prise de la caméra reste une prise :
    /// la vidéo qui la remplace garde sa provenance.
    func test_applyEditedVideo_capture_gardeSaProvenance() {
        var state = makeStateWithVideo()
        state.pendingAttachments[0].capturedInApp = true

        _ = state.applyEditedVideo(attachmentId: "video-1",
                                   result: editResult(url: URL(fileURLWithPath: "/tmp/rognee.mp4"), didEdit: true))

        XCTAssertEqual(state.pendingAttachments.first?.capturedInApp, true)
    }

    func test_applyEditedVideo_nonEditee_gardeLOriginal() {
        let original = URL(fileURLWithPath: "/tmp/original.mp4")
        var state = makeStateWithVideo(originalURL: original)

        let stale = state.applyEditedVideo(attachmentId: "video-1", result: editResult(url: original, didEdit: false))

        XCTAssertNil(stale)
        XCTAssertEqual(state.pendingMediaFiles["video-1"], original)
        XCTAssertEqual(state.pendingAttachments.first?.duration, 9000)
    }

    /// Le résultat de l'éditeur était jeté dans le composeur du message : la
    /// garde lit que la couverture l'applique.
    func test_editeurVideoDuMessage_appliqueLeResultat() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Views/ConversationView+Composer.swift")
        let retouche = try String(contentsOf: url.deletingLastPathComponent()
            .appendingPathComponent("ConversationView+SceneRetouch.swift"), encoding: .utf8)
        XCTAssertTrue(retouche.contains("composerState.applyEditedVideo(attachmentId: id"),
                      "La vidéo retouchée dans la scène remplace SA pièce (#9124, #9126).")
    }
}

/// #10807 — modifier un message envoyé n'est pas écrire un brouillon. Le champ
/// porte le texte du message en modification ; ce que la conversation garde
/// comme brouillon, c'est ce que l'auteur composait AVANT d'entrer en édition.
@MainActor
final class ConversationComposerEditDraftTests: XCTestCase {

    private func editing(draftBeforeEdit: String?) -> ConversationComposerState {
        var state = ConversationComposerState()
        state.editingMessageId = "message-1"
        state.editingOriginalContent = "Bonjour depuis le simulateur"
        state.draftBeforeEdit = draftBeforeEdit
        return state
    }

    func test_enEdition_sansBrouillon_rienNeSePersiste() {
        XCTAssertEqual(editing(draftBeforeEdit: nil).persistedDraftText(composing: "Bonjour depuis le si"), "")
        XCTAssertEqual(editing(draftBeforeEdit: "").persistedDraftText(composing: "Bonjour depuis le si"), "")
    }

    func test_enEdition_leBrouillonDAvantSurvit() {
        XCTAssertEqual(editing(draftBeforeEdit: "à finir").persistedDraftText(composing: "Bonjour depuis le si"), "à finir")
    }

    func test_horsEdition_leChampEstLeBrouillon() {
        XCTAssertEqual(ConversationComposerState().persistedDraftText(composing: "à finir"), "à finir")
    }
}
