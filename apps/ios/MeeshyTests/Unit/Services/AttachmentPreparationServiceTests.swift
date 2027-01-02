import Combine
import XCTest
import UIKit
@testable import Meeshy
@testable import MeeshySDK

/// Contract tests for the unified attachment preparation pipeline.
/// The service is the single source of truth for converting raw user media
/// (camera capture, PhotosPicker, recorded audio) into a `PreparedAttachment`
/// across messages, posts and stories. These tests pin the value semantics
/// of the published state machine so the composer loading tile and the
/// downstream upload pipeline keep agreeing on what "ready" means.
@MainActor
final class AttachmentPreparationServiceTests: XCTestCase {

    // MARK: - Le pourcentage de la tuile (#23823)

    func test_shownFraction_followsTheStages_untilAnExplicitProgressTakesOver() {
        XCTAssertEqual(AttachmentPreparationStage.loading.fraction, 0.1)
        XCTAssertEqual(AttachmentPreparationStage.compressing.fraction, 0.4)
        XCTAssertEqual(AttachmentPreparationStage.thumbnailing.fraction, 0.75)
        XCTAssertEqual(AttachmentPreparationStage.hashing.fraction, 0.9)
        XCTAssertEqual(AttachmentPreparationStage.ready.fraction, 1)
        XCTAssertNil(AttachmentPreparationStage.failed("x").fraction)

        let prep = PreparingAttachment(kind: .image, accentColor: "9B59B6")
        prep.stage = .compressing
        XCTAssertEqual(prep.shownFraction, 0.4)
        prep.progress = 0.62
        XCTAssertEqual(prep.shownFraction, 0.62)
    }

    func test_shownFraction_whileICloudDownloads_advancesTowardsTheNextStage() {
        let prep = PreparingAttachment(kind: .video, accentColor: "9B59B6")
        XCTAssertEqual(prep.shownFraction, 0.1)

        prep.receive(0.5)
        XCTAssertEqual(prep.shownFraction ?? 0, 0.25, accuracy: 0.0001)
        prep.receive(0.3)
        XCTAssertEqual(prep.shownFraction ?? 0, 0.25, accuracy: 0.0001, "L'anneau ne recule pas.")
        prep.receive(1)
        XCTAssertEqual(prep.shownFraction ?? 0, 0.4, accuracy: 0.0001)

        prep.stage = .hashing
        prep.receive(1)
        XCTAssertEqual(prep.shownFraction, 0.9, "Une part en retard ne ramène pas l'anneau à la lecture.")
    }

    // MARK: - Audio (synchronous path)

    func test_prepareAudio_returnsReadyImmediately_withDurationFloor() async {
        let service = AttachmentPreparationService()
        let url = URL(fileURLWithPath: "/tmp/clip.m4a")

        let prep = service.prepareAudio(url: url, durationMs: 200, accentColor: "9B59B6")

        XCTAssertEqual(prep.stage, .ready)
        XCTAssertNotNil(prep.prepared)
        XCTAssertEqual(prep.prepared?.attachment.duration, 500)  // clamped to floor
        XCTAssertEqual(prep.prepared?.attachment.mimeType, "audio/mp4")
        XCTAssertEqual(prep.prepared?.fileURL, url)
        XCTAssertNil(prep.prepared?.thumbHash)
    }

    func test_prepareAudio_awaitCompletion_returnsImmediately() async {
        let service = AttachmentPreparationService()
        let prep = service.prepareAudio(
            url: URL(fileURLWithPath: "/tmp/clip.m4a"),
            durationMs: 3000,
            accentColor: "9B59B6"
        )

        let result = await prep.awaitCompletion()

        guard case .success(let prepared) = result else {
            return XCTFail("Expected ready preparation")
        }
        XCTAssertEqual(prepared.attachment.duration, 3000)
    }

    // MARK: - Image (in-process pipeline)

    func test_prepareImage_endToEnd_producesThumbHashAndAttachment() async {
        let service = AttachmentPreparationService()
        let image = Self.makeTestImage(size: CGSize(width: 64, height: 64))

        let prep = service.prepareImage(image, context: .message, accentColor: "4ECDC4")
        let result = await prep.awaitCompletion()

        guard case .success(let prepared) = result else {
            return XCTFail("Expected successful preparation")
        }
        XCTAssertEqual(prep.stage, .ready)
        XCTAssertEqual(prepared.attachment.id, prep.id)
        XCTAssertEqual(prepared.attachment.thumbnailColor, "4ECDC4")
        XCTAssertTrue(prepared.attachment.mimeType.hasPrefix("image/"))
        XCTAssertNotNil(prepared.thumbHash)
        XCTAssertEqual(prep.thumbnail?.size.width, image.size.width)
        // Cleanup the temp file the service wrote to disk.
        try? FileManager.default.removeItem(at: prepared.fileURL)
    }

    // MARK: - Fast preview (instant tray display)

    func test_downsampledPreview_returnsBoundedPreview_fromEncodedBytes() {
        // Force scale 1 so the source is exactly 1200×900 pixels (not multiplied
        // by the host screen scale) — keeps the allocation small and the bound
        // assertion deterministic.
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 1200, height: 900), format: format)
        let image = renderer.image { ctx in
            UIColor.systemIndigo.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 1200, height: 900))
        }
        guard let data = image.jpegData(compressionQuality: 0.9) else {
            return XCTFail("Expected encodable test image")
        }

        let preview = AttachmentPreparationService.downsampledPreview(from: data, maxPixelSize: 512)

        let scale = preview?.scale ?? 1
        let longestSidePx = max((preview?.size.width ?? 0), (preview?.size.height ?? 0)) * scale
        XCTAssertNotNil(preview)
        XCTAssertLessThanOrEqual(longestSidePx, 512)
        XCTAssertGreaterThan(longestSidePx, 0)
    }

    func test_downsampledPreview_returnsNil_forNonImageBytes() {
        let garbage = Data([0x00, 0x01, 0x02, 0x03])
        XCTAssertNil(AttachmentPreparationService.downsampledPreview(from: garbage))
    }

    // MARK: - Image bytes — les octets d'origine partent (#9885)

    func test_prepareImageData_jpegWithinBudget_writesTheOriginalBytes() async throws {
        let service = AttachmentPreparationService()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 640, height: 480), format: format).image { ctx in
            UIColor.systemTeal.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 640, height: 480))
        }
        let data = try XCTUnwrap(image.jpegData(compressionQuality: 0.9))

        let prep = service.prepareImageData(data, context: .message, accentColor: "4ECDC4")
        let result = await prep.awaitCompletion()

        guard case .success(let prepared) = result else {
            return XCTFail("Expected successful preparation")
        }
        XCTAssertEqual(try Data(contentsOf: prepared.fileURL), data, "aucune génération d'encodage de plus")
        XCTAssertEqual(prepared.attachment.mimeType, "image/jpeg")
        XCTAssertEqual(prepared.attachment.width, 640)
        XCTAssertEqual(prepared.attachment.height, 480)
        XCTAssertNotNil(prepared.thumbHash)
        try? FileManager.default.removeItem(at: prepared.fileURL)
    }

    // MARK: - Une prise du viseur part par ses octets, partout (#11847)

    func test_prepareCapture_withTheShotBytes_writesThemWithoutAnotherGeneration() async throws {
        let service = AttachmentPreparationService()
        let image = Self.makeTestImage(size: CGSize(width: 320, height: 240))
        let data = try XCTUnwrap(image.jpegData(compressionQuality: 0.85))

        let prep = service.prepareCapture(image, data: data, context: .feedPost, accentColor: "4ECDC4")
        let result = await prep.awaitCompletion()

        guard case .success(let prepared) = result else {
            return XCTFail("Expected successful preparation")
        }
        XCTAssertEqual(try Data(contentsOf: prepared.fileURL), data, "la prise garde sa seule génération")
        try? FileManager.default.removeItem(at: prepared.fileURL)
    }

    func test_prepareCapture_withoutBytes_stillPreparesTheImage() async {
        let service = AttachmentPreparationService()
        let image = Self.makeTestImage(size: CGSize(width: 64, height: 64))

        let prep = service.prepareCapture(image, data: nil, context: .feedPost, accentColor: "4ECDC4")
        let result = await prep.awaitCompletion()

        guard case .success(let prepared) = result else {
            return XCTFail("Expected successful preparation")
        }
        XCTAssertTrue(prepared.attachment.mimeType.hasPrefix("image/"))
        try? FileManager.default.removeItem(at: prepared.fileURL)
    }

    /// La conversation remet les octets de la prise au routeur, sans
    /// ré-encoder sa `UIImage`.
    func test_conversationCamera_handsTheShotBytesToTheRouter() throws {
        let conversation = AppSourceGuard.stripComments(try AppSourceGuard.conversationViewSource())
            .components(separatedBy: .whitespacesAndNewlines).joined()
        XCTAssertTrue(conversation.contains("prepareCapture(image,data:data,context:.message"))
    }

    // MARK: - PreparingAttachment contract

    func test_awaitCompletion_resumesAfterFailure() async {
        let prep = PreparingAttachment(kind: .video, accentColor: "FF6B6B")

        // Drive the state machine through a failure on a background task to
        // exercise the multi-waiter resumption path.
        Task { @MainActor in
            try? await Task.sleep(nanoseconds: 50_000_000)
            prep.fail_internal("boom")
        }

        let result = await prep.awaitCompletion()
        guard case .failure(.preparationFailed(let message)) = result else {
            return XCTFail("Expected failure")
        }
        XCTAssertEqual(message, "boom")
    }

    // MARK: - Helpers

    private static func makeTestImage(size: CGSize, scale: CGFloat? = nil) -> UIImage {
        let format = UIGraphicsImageRendererFormat.default()
        if let scale { format.scale = scale }
        let renderer = UIGraphicsImageRenderer(size: size, format: format)
        return renderer.image { ctx in
            UIColor.systemIndigo.setFill()
            ctx.fill(CGRect(origin: .zero, size: size))
        }
    }

    // MARK: - Dimensions d'affichage d'une vidéo (#25135)

    func test_displaySize_portraitVideoStoredLandscape_swapsWidthAndHeight() throws {
        let rotate90 = CGAffineTransform(a: 0, b: 1, c: -1, d: 0, tx: 1080, ty: 0)

        let size = try XCTUnwrap(AttachmentPreparationService.displaySize(
            naturalSize: CGSize(width: 1920, height: 1080), preferredTransform: rotate90))

        XCTAssertEqual(size, CGSize(width: 1080, height: 1920))
    }

    func test_displaySize_landscapeIdentity_keepsTheNaturalSize() throws {
        let size = try XCTUnwrap(AttachmentPreparationService.displaySize(
            naturalSize: CGSize(width: 1920, height: 1080), preferredTransform: .identity))

        XCTAssertEqual(size, CGSize(width: 1920, height: 1080))
    }

    func test_displaySize_emptyTrack_isNil() {
        XCTAssertNil(AttachmentPreparationService.displaySize(naturalSize: .zero, preferredTransform: .identity))
    }

    func test_videoDisplaySize_unreadableFile_isNil() async {
        let size = await AttachmentPreparationService.videoDisplaySize(url: URL(fileURLWithPath: "/tmp/absent-\(UUID().uuidString).mp4"))
        XCTAssertNil(size)
    }

    // MARK: - Affiche d'une vidéo envoyée (#25459)

    func test_generateVideoThumbnail_fillsTheBubbleWithoutStretching() async throws {
        let movie = FileManager.default.temporaryDirectory.appendingPathComponent("affiche-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: movie) }
        try await KernelNoiseMovie.make(side: 640, frames: 6, bitRate: 4_000_000).write(to: movie)

        let thumbnail = await AttachmentPreparationService.generateVideoThumbnail(url: movie)
        let poster = try XCTUnwrap(thumbnail)

        XCTAssertEqual(max(poster.size.width, poster.size.height) * poster.scale, 640)
    }

    // MARK: - 199 médias choisis d'un coup (#26988)

    /// Combien de pièces se préparent ensemble, et le plus haut point atteint.
    @MainActor
    private final class Workload {
        private var busy: Set<String> = []
        private(set) var peak = 0
        private var watches: [AnyCancellable] = []

        nonisolated deinit {}

        func follow(_ prep: PreparingAttachment) {
            let id = prep.id
            watches.append(prep.$stage.sink { [weak self] stage in
                MainActor.assumeIsolated { self?.note(stage, of: id) }
            })
        }

        private func note(_ stage: AttachmentPreparationStage, of id: String) {
            switch stage {
            case .compressing, .thumbnailing, .hashing: busy.insert(id)
            case .loading, .ready, .failed: busy.remove(id)
            }
            peak = max(peak, busy.count)
        }
    }

    func test_prepareImageData_199Photos_areAllReady_aFewAtATime_andTheirPreviewsStayLight() async throws {
        let service = AttachmentPreparationService()
        let data = try XCTUnwrap(Self.makeTestImage(size: CGSize(width: 1_024, height: 768), scale: 1).jpegData(compressionQuality: 0.9))
        let workload = Workload()
        let before = MemoryFootprint.bytes()

        let preps = (0..<199).map { _ in service.prepareImageData(data, context: .message, accentColor: "4ECDC4") }
        preps.forEach(workload.follow)
        var ready = 0
        for prep in preps {
            guard case .success(let prepared) = await prep.awaitCompletion() else { continue }
            ready += 1
            try? FileManager.default.removeItem(at: prepared.fileURL)
        }

        XCTAssertEqual(ready, 199)
        XCTAssertGreaterThan(workload.peak, 0, "le témoin n'a rien mesuré")
        XCTAssertLessThanOrEqual(workload.peak, BoundedParallel.mediaLimit)
        XCTAssertEqual(preps.compactMap(\.thumbnail?.size.width), Array(repeating: 1_024, count: 199))
        XCTAssertLessThan(MemoryFootprint.grown(since: before), 200_000_000, "199 aperçus décodés pèsent plus de 600 Mo")
    }

    func test_prepareVideo_manyVideos_areCompressedAFewAtATime() async throws {
        let service = AttachmentPreparationService()
        let movie = try await KernelNoiseMovie.make(side: 320, frames: 6, bitRate: 1_000_000)
        let sources = try (0..<12).map { rank in
            let url = FileManager.default.temporaryDirectory.appendingPathComponent("lot-\(rank)-\(UUID().uuidString).mp4")
            try movie.write(to: url)
            return url
        }
        let workload = Workload()

        let preps = sources.map { service.prepareVideo(sourceURL: $0, deleteSourceAfterCompression: true) }
        preps.forEach(workload.follow)
        for prep in preps {
            guard case .success(let prepared) = await prep.awaitCompletion() else { XCTFail("une vidéo n'est pas prête"); continue }
            try? FileManager.default.removeItem(at: prepared.fileURL)
        }

        XCTAssertGreaterThan(workload.peak, 0, "le témoin n'a rien mesuré")
        XCTAssertLessThanOrEqual(workload.peak, BoundedParallel.mediaLimit)
    }

    func test_prepareVideo_withdrawnBeforeItsTurn_leavesNoSourceBehind() async throws {
        let service = AttachmentPreparationService()
        let source = FileManager.default.temporaryDirectory.appendingPathComponent("retiree-\(UUID().uuidString).mp4")
        try Data([1, 2, 3]).write(to: source)

        let prep = service.prepareVideo(sourceURL: source, deleteSourceAfterCompression: true)
        prep.withdraw()
        for _ in 0..<100 where FileManager.default.fileExists(atPath: source.path) { try await Task.sleep(for: .milliseconds(20)) }

        XCTAssertFalse(FileManager.default.fileExists(atPath: source.path))
    }

    func test_heldThumbnail_keepsSizeScaleAndTransparency() async throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        format.opaque = false
        let sticker = UIGraphicsImageRenderer(size: CGSize(width: 40, height: 20), format: format).image { ctx in
            UIColor.systemPink.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 20, height: 20))
        }

        let held: UIImage = await AttachmentHeldThumbnail.compact(sticker)

        XCTAssertEqual(held.size, sticker.size)
        XCTAssertEqual(held.scale, sticker.scale)
        let alpha = try XCTUnwrap(held.cgImage?.alphaInfo)
        XCTAssertFalse([.none, .noneSkipFirst, .noneSkipLast].contains(alpha), "la transparence est perdue")
    }

    func test_photoBytes_waitOnDisk_notInMemory_andLeaveNoFile() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("octets-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let photo = 5_000_000
        let before = MemoryFootprint.bytes()

        var held: [Data] = []
        for rank in 0..<40 { held.append(await RecentMediaPhotoBytes.offMemory(Data(repeating: UInt8(rank), count: photo), in: folder)) }

        XCTAssertLessThan(MemoryFootprint.grown(since: before), 60_000_000, "200 Mo d'originaux attendent en mémoire")
        XCTAssertEqual(held.map(\.count), Array(repeating: photo, count: 40))
        XCTAssertEqual(held.compactMap(\.last), (0..<40).map { UInt8($0) })
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(atPath: folder.path), [])
    }

    func test_photoBytes_withoutRoomToWrite_stayWhole() async {
        let nowhere = URL(fileURLWithPath: "/absent-\(UUID().uuidString)")
        let bytes = Data([1, 2, 3])
        let held = await RecentMediaPhotoBytes.offMemory(bytes, in: nowhere)
        XCTAssertEqual(held, bytes)
    }
}

/// La mémoire que le système compte à l'app, celle sur laquelle il décide de la fermer.
private enum MemoryFootprint {
    static func bytes() -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return result == KERN_SUCCESS ? info.phys_footprint : 0
    }

    static func grown(since before: UInt64) -> Int { Int(bytes()) - Int(before) }
}
