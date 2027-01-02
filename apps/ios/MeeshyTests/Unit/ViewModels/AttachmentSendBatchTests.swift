import XCTest
import UIKit
@testable import Meeshy
import MeeshySDK

@MainActor
final class AttachmentSendBatchTests: XCTestCase {

    private typealias Planned = MultiAttachmentSendPlanner.PlannedMessage

    private func attachment(_ id: String, mimeType: String = "image/jpeg", capturedInApp: Bool = false) -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: id, mimeType: mimeType, capturedInApp: capturedInApp)
    }

    private func group(_ kind: MultiAttachmentSendPlanner.Kind, _ attachments: [MeeshyMessageAttachment], text: String? = nil) -> OutgoingMediaGroup {
        OutgoingMediaGroup(
            group: Planned(kind: kind, attachments: attachments, text: text, carriesReply: false),
            tempId: "cid_group", locals: attachments
        )
    }

    private let place = SharedPlace(latitude: 48.85, longitude: 2.35)

    private func makeBatch(plan: [Planned], mediaFiles: [String: URL]) -> AttachmentSendBatch {
        AttachmentSendBatch(
            plan: plan, mediaGroupSends: [], mediaFiles: mediaFiles, thumbnails: [:],
            textGroup: nil, textTempId: nil, place: nil, relation: .none, replyToId: nil,
            protection: MessageProtectionIntent(), language: "fr", currentUserId: "me", guestAllowedKinds: nil
        )
    }

    // MARK: - textTempId

    func test_textTempId_withoutTextNorPlace_isNil() {
        let id = AttachmentSendBatch.textTempId(textGroup: nil, place: nil, generate: { "cid_text" })

        XCTAssertNil(id)
    }

    func test_textTempId_withBlankTextAndNoPlace_isNil() {
        let blank = Planned(kind: .text, attachments: [], text: "  \n", carriesReply: false)

        XCTAssertNil(AttachmentSendBatch.textTempId(textGroup: blank, place: nil, generate: { "cid_text" }))
    }

    func test_textTempId_withText_isGenerated() {
        let text = Planned(kind: .text, attachments: [], text: "Salut", carriesReply: false)

        XCTAssertEqual(AttachmentSendBatch.textTempId(textGroup: text, place: nil, generate: { "cid_text" }), "cid_text")
    }

    func test_textTempId_placeAloneWithoutTextGroup_isGenerated() {
        XCTAssertEqual(AttachmentSendBatch.textTempId(textGroup: nil, place: place, generate: { "cid_place" }), "cid_place")
    }

    func test_textTempId_placeWithBlankTextGroup_isNil() {
        let blank = Planned(kind: .text, attachments: [], text: nil, carriesReply: false)

        XCTAssertNil(AttachmentSendBatch.textTempId(textGroup: blank, place: place, generate: { "cid_place" }))
    }

    // MARK: - cleanupURLs

    func test_cleanupURLs_separatesAudioFromVisual_andSkipsMissingFiles() {
        let voice = attachment("voice", mimeType: "audio/mp4")
        let photo = attachment("photo")
        let lost = attachment("lost")
        let audioURL = URL(fileURLWithPath: "/tmp/voice.m4a")
        let photoURL = URL(fileURLWithPath: "/tmp/photo.jpg")
        let batch = makeBatch(
            plan: [
                Planned(kind: .audio, attachments: [voice], text: nil, carriesReply: false),
                Planned(kind: .visual, attachments: [photo, lost], text: nil, carriesReply: false),
                Planned(kind: .text, attachments: [], text: "légende", carriesReply: false)
            ],
            mediaFiles: ["voice": audioURL, "photo": photoURL]
        )

        let urls = batch.cleanupURLs()

        XCTAssertEqual(urls.audio, [audioURL])
        XCTAssertEqual(urls.visual, [photoURL])
    }

    /// Un groupe en échec garde ses fichiers : « Réessayer » les rechiffre (#10789).
    func test_sealedCleanupURLs_effaceLesOriginauxEtLesGroupesPartis_jamaisCeuxDUnEchec() {
        let (gone, failed) = (attachment("gone"), attachment("failed"))
        let url = { (name: String) in URL(fileURLWithPath: "/tmp/\(name).jpg") }
        let groups = [gone, failed].map { piece in
            OutgoingMediaGroup(
                group: Planned(kind: .visual, attachments: [piece], text: nil, carriesReply: false),
                tempId: "cid_\(piece.id)", locals: [piece]
            )
        }
        let batch = AttachmentSendBatch(
            plan: groups.map(\.group), mediaGroupSends: groups,
            mediaFiles: ["gone": url("pending-gone"), "failed": url("failed")], thumbnails: [:],
            textGroup: nil, textTempId: nil, place: nil, relation: .none, replyToId: nil,
            protection: MessageProtectionIntent(), language: "fr", currentUserId: "me", guestAllowedKinds: nil,
            originals: [url("gone"), url("failed")]
        )

        XCTAssertEqual(Set(batch.sealedCleanupURLs(sent: ["cid_gone"])), [url("pending-gone"), url("gone")])
    }

    // MARK: - MediaGroupUploadItem.items

    /// #26988 — l'empreinte vient de la préparation : la recalculer pour 199 pièces au toucher fige l'écran.
    func test_items_reuseTheThumbHashOfThePreparation() {
        let photo = MeeshyMessageAttachment(id: "photo", mimeType: "image/jpeg", thumbHash: "prêt")
        let image = UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8)).image { $0.fill(CGRect(x: 0, y: 0, width: 8, height: 8)) }

        let items = MediaGroupUploadItem.items(
            for: group(.visual, [photo]), mediaFiles: ["photo": URL(fileURLWithPath: "/tmp/photo.jpg")],
            thumbnails: ["photo": image], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.thumbHash), ["prêt"])
    }

    func test_items_audioGroup_forcesAudioMp4() {
        let voice = attachment("voice", mimeType: "audio/x-m4a")
        let url = URL(fileURLWithPath: "/tmp/voice.m4a")

        let items = MediaGroupUploadItem.items(
            for: group(.audio, [voice]), mediaFiles: ["voice": url], thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.mimeType), ["audio/mp4"])
        XCTAssertEqual(items.map(\.isAudio), [true])
        XCTAssertEqual(items.map(\.isImage), [false])
    }

    func test_items_visualGroup_keepsMimeTypeAndFlagsImages() {
        let photo = attachment("photo", mimeType: "image/png")
        let url = URL(fileURLWithPath: "/tmp/photo.png")

        let items = MediaGroupUploadItem.items(
            for: group(.visual, [photo]), mediaFiles: ["photo": url], thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.mimeType), ["image/png"])
        XCTAssertEqual(items.map(\.isImage), [photo.type == .image])
        XCTAssertEqual(items.map(\.isAudio), [false])
    }

    func test_items_dropsAttachmentsWithoutFile_andKeepsComposerOrder() {
        let first = attachment("a")
        let missing = attachment("b")
        let last = attachment("c")
        let urls = ["a": URL(fileURLWithPath: "/tmp/a.jpg"), "c": URL(fileURLWithPath: "/tmp/c.jpg")]

        let items = MediaGroupUploadItem.items(
            for: group(.visual, [first, missing, last]), mediaFiles: urls, thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.attachmentId), ["a", "c"])
    }

    func test_items_importedFile_carriesTheChosenNameNotTheTemporaryCopyName() {
        let chosen = MeeshyMessageAttachment(id: "doc", fileName: "On fait comme ça.m4a",
                                             originalName: "On fait comme ça.m4a", mimeType: "audio/mp4")
        let copy = URL(fileURLWithPath: "/tmp/file_058F7FEA-B7A2-4CF3-876F-763EDA90E946_On fait comme ça.m4a")

        let items = MediaGroupUploadItem.items(
            for: group(.audio, [chosen]), mediaFiles: ["doc": copy], thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.fileName), ["On fait comme ça.m4a"])
    }

    func test_items_originalNameOfAnotherFormat_letsTheUploaderUseTheFileName() {
        let reencoded = MeeshyMessageAttachment(id: "photo", fileName: "IMG_0001.HEIC",
                                                originalName: "IMG_0001.HEIC", mimeType: "image/jpeg")

        let items = MediaGroupUploadItem.items(
            for: group(.visual, [reencoded]), mediaFiles: ["photo": URL(fileURLWithPath: "/tmp/photo.jpg")],
            thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.fileName), [nil])
    }

    func test_items_withoutOriginalName_letsTheUploaderUseTheFileName() {
        let voice = attachment("voice", mimeType: "audio/mp4")

        let items = MediaGroupUploadItem.items(
            for: group(.audio, [voice]), mediaFiles: ["voice": URL(fileURLWithPath: "/tmp/voice.m4a")],
            thumbnails: [:], transcriptions: [:]
        )

        XCTAssertEqual(items.map(\.fileName), [nil])
    }

    func test_items_carriesTheLocalTranscriptionAndCaptureProvenance() {
        let voice = attachment("voice", mimeType: "audio/mp4", capturedInApp: true)
        let transcription = MessageTranscription(attachmentId: "voice", text: "Bonjour", language: "fr")

        let items = MediaGroupUploadItem.items(
            for: group(.audio, [voice]), mediaFiles: ["voice": URL(fileURLWithPath: "/tmp/voice.m4a")],
            thumbnails: [:], transcriptions: ["voice": transcription]
        )

        XCTAssertEqual(items.first?.transcription, transcription.tusUploadMetadata)
        XCTAssertEqual(items.first?.capturedInApp, true)
    }

    // MARK: - La bulle optimiste au format de sa position finale (#25135)

    private func solidImage(_ size: CGSize) -> UIImage {
        UIGraphicsImageRenderer(size: size).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
        }
    }

    private func sendable(_ att: MeeshyMessageAttachment, file: URL, thumbnail: UIImage?) -> MeeshyMessageAttachment? {
        let plan = [Planned(kind: .visual, attachments: [att], text: nil, carriesReply: false)]
        return OutgoingMediaGroup.sendable(
            plan: plan, mediaFiles: [att.id: file], thumbnails: thumbnail.map { [att.id: $0] } ?? [:],
            currentUserId: "me", senderColor: "#000000"
        ).first?.locals.first
    }

    func test_sendable_image_previewIsInTheDecodedCacheTheMomentItReturns() {
        let file = URL(fileURLWithPath: "/tmp/optimistic-\(UUID().uuidString).jpg")
        XCTAssertNil(DiskCacheStore.cachedImage(for: file.absoluteString))

        let local = sendable(attachment("img_sync"), file: file, thumbnail: solidImage(CGSize(width: 40, height: 30)))

        XCTAssertEqual(local?.thumbnailUrl, file.absoluteString)
        XCTAssertNotNil(DiskCacheStore.cachedImage(for: file.absoluteString),
                        "l'amorçage ne doit pas attendre une Task : le premier rendu lirait un cache vide")
    }

    func test_sendable_video_carriesItsRealDimensionsAndAFileThumbnail() throws {
        let video = MeeshyMessageAttachment(id: "vid_portrait", mimeType: "video/mp4", width: 1080, height: 1920)

        let local = try XCTUnwrap(sendable(video, file: URL(fileURLWithPath: "/tmp/v.mp4"),
                                           thumbnail: solidImage(CGSize(width: 112, height: 200))))

        XCTAssertEqual(local.width, 1080)
        XCTAssertEqual(local.height, 1920)
        let thumbnailUrl = try XCTUnwrap(local.thumbnailUrl, "une vidéo optimiste sans vignette fichier part sans aperçu")
        let path = try XCTUnwrap(URL(string: thumbnailUrl)).path
        XCTAssertTrue(FileManager.default.fileExists(atPath: path))
        addTeardownBlock { try? FileManager.default.removeItem(atPath: path) }
        XCTAssertNotNil(DiskCacheStore.cachedImage(for: thumbnailUrl))
    }

    func test_videoRowHeight_isTheSameBeforeAndAfterTheEcho_portraitAndLandscape() {
        let width: CGFloat = 240
        for (w, h) in [(1080, 1920), (1920, 1080)] {
            let optimistic = MeeshyMessageAttachment(id: "o", mimeType: "video/mp4", width: w, height: h)
            let echoed = MeeshyMessageAttachment(id: "s", mimeType: "video/mp4", width: w, height: h)
            XCTAssertEqual(optimistic.videoHeight(forWidth: width), echoed.videoHeight(forWidth: width), accuracy: 0.5)
        }
        let provisional = MeeshyMessageAttachment(id: "p", mimeType: "video/mp4").videoHeight(forWidth: width)
        let portrait = MeeshyMessageAttachment(id: "o", mimeType: "video/mp4", width: 1080, height: 1920).videoHeight(forWidth: width)
        XCTAssertNotEqual(portrait, provisional, "sans dimensions la bulle serait 16:9 : le portrait sauterait à l'écho")
    }
}
