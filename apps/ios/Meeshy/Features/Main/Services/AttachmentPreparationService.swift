import Foundation
import AVFoundation
import PhotosUI
import SwiftUI
import UIKit
import ImageIO
import MeeshySDK
import MeeshyUI
import os

// MARK: - Preparation Stage

/// State machine for a media attachment moving from raw selection to
/// upload-ready. Single source of truth across messages, posts and stories so
/// the loading tile shows the same stage labels and progression everywhere.
enum AttachmentPreparationStage: Equatable, Sendable {
    case loading        // Pulling bytes from PhotosPicker / disk
    case compressing    // MediaCompressor running
    case thumbnailing   // Extracting still frame (video) or decoding image
    case hashing        // Computing ThumbHash
    case ready
    case failed(String)
}

extension AttachmentPreparationStage {
    /// La part montrée sur la tuile (#23823) quand rien ne mesure mieux : chaque étape avance l'anneau.
    nonisolated var fraction: Double? {
        switch self {
        case .loading: return 0.1
        case .compressing: return 0.4
        case .thumbnailing: return 0.75
        case .hashing: return 0.9
        case .ready: return 1
        case .failed: return nil
        }
    }

    /// La part de la tuile pendant qu'iCloud remet le média (#26814) : le téléchargement avance entre l'étape de
    /// lecture et la suivante, donc l'anneau ne recule pas quand la compression commence.
    nonisolated static func loadingFraction(received: Double) -> Double {
        let start = AttachmentPreparationStage.loading.fraction ?? 0
        let end = AttachmentPreparationStage.compressing.fraction ?? 1
        return start + (end - start) * min(1, max(0, received))
    }
}

// MARK: - Prepared Attachment (final value)

/// Fully prepared attachment with everything the composer / uploader needs.
struct PreparedAttachment: Sendable {
    let attachment: MessageAttachment
    let fileURL: URL
    let thumbHash: String?
    let thumbnailData: Data?    // JPEG bytes for renderer cache seeding

    init(attachment: MessageAttachment, fileURL: URL, thumbHash: String?, thumbnailData: Data?) {
        self.attachment = attachment
        self.fileURL = fileURL
        self.thumbHash = thumbHash
        self.thumbnailData = thumbnailData
    }
}

// MARK: - Preparing Attachment (observable in-flight)

/// Observable handle for an in-flight attachment preparation. The composer
/// stores these in a `[PreparingAttachment]` array and renders one
/// `AttachmentLoadingTile` per entry until it transitions to `.ready`, at
/// which point the caller transfers the result into its pending state and
/// drops the handle.
@MainActor
final class PreparingAttachment: ObservableObject, Identifiable {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    let id: String
    let kind: MessageAttachment.AttachmentType
    @Published var stage: AttachmentPreparationStage = .loading
    @Published var thumbnail: UIImage?
    @Published private(set) var prepared: PreparedAttachment?
    /// La part mesurée (copie d'une pièce du Kernel, #23823) ; absente, l'étape en tient lieu.
    @Published var progress: Double?
    /// Ce qu'iCloud a déjà remis de la pièce ; ne compte que pendant sa lecture.
    @Published private var received: Double = 0
    let accentColor: String

    /// Continuations parked in `awaitCompletion()`. We resume them all once
    /// the preparation transitions to a terminal state (.ready / .failed) so
    /// callers can drive UI side-effects without polling `@Published` values.
    private var waiters: [CheckedContinuation<Result<PreparedAttachment, AttachmentPreparationError>, Never>] = []

    init(id: String = UUID().uuidString,
                kind: MessageAttachment.AttachmentType,
                initialThumbnail: UIImage? = nil,
                accentColor: String) {
        self.id = id
        self.kind = kind
        self.thumbnail = initialThumbnail
        self.accentColor = accentColor
    }

    /// Le pourcentage de la tuile : la part mesurée, sinon celle de l'étape.
    var shownFraction: Double? {
        progress ?? (stage == .loading ? AttachmentPreparationStage.loadingFraction(received: received) : stage.fraction)
    }

    /// Une part dite dans le désordre, ou après la lecture, ne fait pas reculer l'anneau.
    func receive(_ part: Double) {
        guard stage == .loading, part > received else { return }
        received = part
    }

    /// La pièce a quitté la zone avant d'être prête (✕, décochée), ou sa copie est entrée par une autre voie.
    private(set) var isWithdrawn = false

    /// Ceux qui attendaient reprennent, sans pièce ni message d'erreur ; un fichier fini trop tard est jeté.
    func withdraw() {
        guard prepared == nil, !isWithdrawn else { return }
        isWithdrawn = true
        resumeWaiters(.failure(.withdrawn))
    }

    /// Suspend until the preparation reaches a terminal state. Multiple
    /// callers can wait concurrently — all are resumed with the same result.
    /// If the preparation has already finished, the continuation resumes
    /// immediately on the next runloop tick.
    func awaitCompletion() async -> Result<PreparedAttachment, AttachmentPreparationError> {
        if case .ready = stage, let prep = prepared {
            return .success(prep)
        }
        if isWithdrawn { return .failure(.withdrawn) }
        if case .failed(let message) = stage {
            return .failure(.preparationFailed(message))
        }
        return await withCheckedContinuation { continuation in
            waiters.append(continuation)
        }
    }

    fileprivate func finish(_ prep: PreparedAttachment) {
        guard !isWithdrawn else {
            FileManager.default.removeItemLogging(at: prep.fileURL, context: "withdrawn attachment preparation")
            return
        }
        self.prepared = prep
        self.stage = .ready
        resumeWaiters(.success(prep))
    }

    /// Une pièce illisible le DIT, par son nom ou par sa nature.
    fileprivate func failUnreadable(named name: String? = nil) {
        fail_internal(FileImportIssue.unreadable(fileName: name ?? MediaKindLabel.name(MediaKindLabel.kind(for: kind))).message)
    }

    /// Internal hook used by the unit tests to drive the state machine
    /// without spinning up the full preparation pipeline.
    internal func fail_internal(_ message: String) {
        self.stage = .failed(message)
        resumeWaiters(.failure(.preparationFailed(message)))
    }

    private func resumeWaiters(_ result: Result<PreparedAttachment, AttachmentPreparationError>) {
        let pending = waiters
        waiters.removeAll()
        for waiter in pending { waiter.resume(returning: result) }
    }
}

enum AttachmentPreparationError: Error, Sendable {
    case preparationFailed(String)
    /// La pièce n'est plus attendue : rien à dire à personne.
    case withdrawn
}

// MARK: - Service

/// Unified pipeline that turns raw user-picked media (PhotosPickerItem,
/// camera capture, recorded audio, file import) into a `PreparedAttachment`
/// ready to be uploaded and rendered. Each entry point returns a
/// `PreparingAttachment` immediately so the composer can show a loading tile
/// while compression, thumbnail extraction and ThumbHash encoding run in the
/// background.
@MainActor
final class AttachmentPreparationService {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = AttachmentPreparationService()
    private let log = MeeshyLog.logger(.attachmentPrep)
    /// Cent médias choisis d'un coup ne se préparent pas tous à la fois, d'où qu'ils viennent (#26988).
    private let lane = BoundedLane()
    private let tileLane = BoundedLane()

    init() {}

    // MARK: Image (already-decoded UIImage — camera capture / image editor)

    func prepareImage(_ image: UIImage,
                             context: MediaContext = .message,
                             accentColor: String = MeeshyColors.brandPrimaryHex) -> PreparingAttachment {
        let prep = PreparingAttachment(kind: .image, initialThumbnail: image, accentColor: accentColor)
        prep.stage = .compressing
        Task { [weak self] in
            await self?.runImagePreparation(prep: prep, image: image, context: context)
        }
        return prep
    }

    // MARK: Image bytes (original file data — recent-media grid, #9683)

    /// Une photo de la photothèque remise en OCTETS d'origine : même chemin
    /// que le sélecteur système, sans `UIImage` 2048 décodée en amont.
    func prepareImageData(_ data: Data,
                          context: MediaContext = .message,
                          accentColor: String = MeeshyColors.brandPrimaryHex) -> PreparingAttachment {
        let prep = PreparingAttachment(kind: .image, accentColor: accentColor)
        prep.stage = .loading
        Task { [weak self] in
            guard let self else { return }
            await lane.run {
                guard !prep.isWithdrawn else { return }
                await self.runPickedImageData(data, prep: prep, context: context)
            }
        }
        return prep
    }

    /// Une image déposée ou collée : la tuile paraît avant la lecture du
    /// fichier (#26812), que le service consomme et supprime.
    func prepareImageFile(at url: URL, named name: String,
                          context: MediaContext = .message,
                          accentColor: String = MeeshyColors.brandPrimaryHex) -> PreparingAttachment {
        let prep = PreparingAttachment(kind: .image, accentColor: accentColor)
        Task { [weak self] in
            guard let self else { return }
            await lane.run {
                let data = await OutgoingAttachmentRules.readAttachmentFileBytes(url)
                FileManager.default.removeItemLogging(at: url, context: "ingested image source", logger: self.log)
                guard let data, !prep.isWithdrawn else { return prep.failUnreadable(named: name) }
                await self.runPickedImageData(data, prep: prep, context: context, named: name)
            }
        }
        return prep
    }

    /// **Une prise du viseur part par ses OCTETS** (#9885, #11847) : ceux que
    /// `PhotoCaptureProcessor` a écrits une fois, carte de gain HDR comprise.
    /// L'image ne sert que si la prise n'en a pas (rendu peint par le composer).
    func prepareCapture(_ image: UIImage, data: Data?,
                        context: MediaContext,
                        accentColor: String) -> PreparingAttachment {
        guard let data else { return prepareImage(image, context: context, accentColor: accentColor) }
        return prepareImageData(data, context: context, accentColor: accentColor)
    }

    // MARK: Video (URL on disk — camera or already-extracted picker payload)

    func prepareVideo(sourceURL: URL,
                             deleteSourceAfterCompression: Bool,
                             context: MediaContext = .message,
                             accentColor: String = MeeshyColors.brandDeepHex) -> PreparingAttachment {
        let prep = PreparingAttachment(kind: .video, accentColor: accentColor)
        Task { [weak self] in
            guard let self else { return }
            await lane.run {
                guard !prep.isWithdrawn else {
                    guard deleteSourceAfterCompression else { return }
                    return FileManager.default.removeItemLogging(at: sourceURL, context: "withdrawn video source", logger: self.log)
                }
                prep.stage = .compressing
                await self.runVideoPreparation(prep: prep,
                                               sourceURL: sourceURL,
                                               deleteSource: deleteSourceAfterCompression,
                                               context: context)
            }
        }
        return prep
    }

    // MARK: Audio (recorded clip — already produced by AudioRecorderManager)

    func prepareAudio(url: URL,
                             durationMs: Int,
                             accentColor: String) -> PreparingAttachment {
        let prep = PreparingAttachment(kind: .audio, accentColor: accentColor)
        let attachment = MessageAttachment(
            id: prep.id,
            mimeType: "audio/mp4",
            duration: max(durationMs, 500),
            channels: 2,
            thumbnailColor: accentColor
        )
        prep.finish(PreparedAttachment(
            attachment: attachment,
            fileURL: url,
            thumbHash: nil,
            thumbnailData: nil
        ))
        return prep
    }

    // MARK: PhotosPicker (unified entry — auto-detects image vs video)

    func preparePhotosPickerItem(_ item: PhotosPickerItem,
                                        context: MediaContext = .message,
                                        accentColor: String) -> PreparingAttachment {
        let isVideo = item.supportedContentTypes.contains { $0.conforms(to: .movie) }
        let resolvedColor = accentColor.isEmpty
            ? (isVideo ? MeeshyColors.brandDeepHex : MeeshyColors.brandPrimaryHex)
            : accentColor
        let prep = PreparingAttachment(
            kind: isVideo ? .video : .image,
            accentColor: resolvedColor
        )
        prep.stage = .loading
        Task { [tileLane] in
            await tileLane.run { await Self.showLibraryTile(of: item, on: prep) }
        }
        Task { [weak self] in
            guard let self else { return }
            await lane.run {
                guard !prep.isWithdrawn else { return }
                if isVideo {
                    await self.loadPickerVideo(item: item, prep: prep, context: context)
                } else {
                    await self.loadPickerImage(item: item, prep: prep, context: context)
                }
            }
        }
        return prep
    }

    /// La vignette que la photothèque tient déjà, dès le choix : un média resté
    /// dans iCloud ne laisse pas une tuile vide le temps de son téléchargement.
    private static func showLibraryTile(of item: PhotosPickerItem, on prep: PreparingAttachment) async {
        guard !prep.isWithdrawn, prep.thumbnail == nil,
              let tile = await ComposerSceneIntakePreview.tile(of: item), prep.thumbnail == nil else { return }
        prep.thumbnail = tile
    }

    // MARK: - Private: Image pipeline

    /// Une image RENDUE (retouche, scène) n'a pas d'octets d'origine : elle
    /// s'encode une fois, au budget que la préférence de compression autorise.
    private func runImagePreparation(prep: PreparingAttachment,
                                     image: UIImage,
                                     context: MediaContext) async {
        let policy = context.storedOutgoingImagePolicy()
        let result = await MediaCompressor.shared.compressImage(image, maxDimension: policy.pixelBudget,
                                                                quality: policy.quality)
        await populateImage(prep: prep, result: result, preview: image)
    }

    private func populateImage(prep: PreparingAttachment,
                               result: CompressedImageResult,
                               preview: UIImage) async {
        let fileName = "image_\(prep.id).\(result.fileExtension)"
        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(fileName)

        prep.stage = .hashing
        // Écriture + ThumbHash hors MainActor : une sélection multi-photos
        // empile plusieurs `populateImage` en vol, et ces deux étapes n'ont
        // besoin d'aucune isolation — seul le retour à `prep.finish`/`prep.fail`
        // doit se faire sur MainActor. Le ThumbHash se calcule sur l'APERÇU
        // (1 024 px), jamais sur la pleine définition (#9885). `imageBox` suit
        // la discipline de `StickerSendPipeline.SendableStickerImage` : l'image
        // n'est que LUE (encodage du hash), jamais mutée.
        let data = result.data
        let imageBox = SendableAttachmentImage(image: preview)
        let thumbHash: String?
        do {
            thumbHash = try await Task.detached(priority: .userInitiated) {
                try data.write(to: tempURL)
                return imageBox.image.toThumbHash()
            }.value
        } catch {
            log.error("image write failed: \(error.localizedDescription)")
            prep.failUnreadable()
            return
        }

        let attachment = MessageAttachment(
            id: prep.id,
            fileName: fileName,
            originalName: fileName,
            mimeType: result.mimeType,
            fileSize: result.data.count,
            fileUrl: tempURL.absoluteString,
            width: result.pixelSize.map { Int($0.width) },
            height: result.pixelSize.map { Int($0.height) },
            thumbHash: thumbHash,
            thumbnailColor: prep.accentColor
        )

        prep.finish(PreparedAttachment(
            attachment: attachment,
            fileURL: tempURL,
            thumbHash: thumbHash,
            thumbnailData: result.data
        ))
    }

    // MARK: - Private: Video pipeline

    private func runVideoPreparation(prep: PreparingAttachment,
                                     sourceURL: URL,
                                     deleteSource: Bool,
                                     context: MediaContext) async {
        // L'affiche vient de la SOURCE, avant la compression : c'est l'étape la
        // plus longue, et la source peut être supprimée ensuite (#26812).
        var poster = await AttachmentHeldThumbnail.compact(Self.generateVideoThumbnail(url: sourceURL))
        if let poster { prep.thumbnail = poster }

        let compressedURL: URL
        do {
            compressedURL = try await MediaCompressor.shared.compressVideo(sourceURL, context: context,
                                                                           budget: context.storedVideoSendBudget())
            if deleteSource, compressedURL != sourceURL {
                FileManager.default.removeItemLogging(at: sourceURL, context: "post-compression source cleanup", logger: log)
            }
        } catch {
            log.error("video compression failed: \(error.localizedDescription) — falling back to source")
            compressedURL = sourceURL
        }

        if poster == nil {
            prep.stage = .thumbnailing
            poster = await AttachmentHeldThumbnail.compact(Self.generateVideoThumbnail(url: compressedURL))
            if let poster { prep.thumbnail = poster }
        }

        prep.stage = .hashing
        let thumbHash = poster?.toThumbHash()
        let thumbnailData = poster?.jpegData(compressionQuality: 0.8)
        let durationMs = await Self.videoDurationMs(url: compressedURL)
        let displaySize = await Self.videoDisplaySize(url: compressedURL)

        let fileSize = Self.fileSize(at: compressedURL)
        let attachment = MessageAttachment(
            id: prep.id,
            fileName: compressedURL.lastPathComponent,
            originalName: compressedURL.lastPathComponent,
            mimeType: "video/mp4",
            fileSize: fileSize,
            fileUrl: compressedURL.absoluteString,
            width: displaySize.map { Int($0.width) },
            height: displaySize.map { Int($0.height) },
            thumbHash: thumbHash,
            duration: durationMs,
            thumbnailColor: prep.accentColor
        )

        prep.finish(PreparedAttachment(
            attachment: attachment,
            fileURL: compressedURL,
            thumbHash: thumbHash,
            thumbnailData: thumbnailData
        ))
    }

    // MARK: - Private: PhotosPicker loaders

    private func loadPickerImage(item: PhotosPickerItem,
                                 prep: PreparingAttachment,
                                 context: MediaContext) async {
        do {
            guard let data = try await PickedMedia.loadImageData(item, received: { prep.receive($0) }) else {
                prep.failUnreadable()
                return
            }
            await runPickedImageData(data, prep: prep, context: context)
        } catch {
            log.error("picker image load failed: \(error.localizedDescription)")
            prep.failUnreadable()
        }
    }

    /// Les OCTETS d'une photo — sélecteur, grille des récents, prise de
    /// l'objectif, fichier déposé : jamais décodés sur le fil principal (#9885).
    /// L'aperçu 1 024 px s'affiche dès qu'il est prêt et sert au ThumbHash ; le
    /// fichier qui part est celui de `compressImageData` — les octets d'origine
    /// tant qu'ils tiennent dans le budget.
    private func runPickedImageData(_ data: Data,
                                    prep: PreparingAttachment,
                                    context: MediaContext,
                                    named name: String? = nil) async {
        let policy = context.storedOutgoingImagePolicy()
        let preview = await Task.detached(priority: .userInitiated) {
            Self.downsampledPreview(from: data).map(SendableAttachmentImage.init(image:))
        }.value
        guard let preview else {
            prep.failUnreadable(named: name)
            return
        }
        prep.thumbnail = preview.image
        prep.stage = .compressing
        guard let result = await MediaCompressor.shared.compressImageData(data, policy: policy) else {
            log.error("image preparation refused: location could not be removed")
            prep.failUnreadable(named: name)
            return
        }
        let held: UIImage = await AttachmentHeldThumbnail.compact(preview.image)
        prep.thumbnail = held
        await populateImage(prep: prep, result: result, preview: preview.image)
    }

    private func loadPickerVideo(item: PhotosPickerItem,
                                 prep: PreparingAttachment,
                                 context: MediaContext) async {
        do {
            // Un FICHIER, jamais `Data` : le film ne traverse pas la mémoire (#9870).
            guard let rawURL = try await PickedMedia.loadVideoFile(item, received: { prep.receive($0) }) else {
                prep.failUnreadable()
                return
            }
            prep.stage = .compressing
            await runVideoPreparation(prep: prep,
                                      sourceURL: rawURL,
                                      deleteSource: true,
                                      context: context)
        } catch {
            log.error("picker video load failed: \(error.localizedDescription)")
            prep.failUnreadable()
        }
    }

    // MARK: - Helpers

    /// Le côté de l'affiche d'une vidéo qui part : elle remplit la bulle, puis
    /// devient l'affiche plein écran. À 200 px, elle s'y étirait (#25459).
    nonisolated static let videoPosterMaxDimension: CGFloat = VideoPosterGrade.fullscreenMinDimension

    static func generateVideoThumbnail(url: URL, maxDimension: CGFloat = videoPosterMaxDimension) async -> UIImage? {
        await VideoThumbnailGenerator.shared.image(for: .firstFrame(of: url, maxDimension: maxDimension))
    }

    /// Feeds `ReelComposition`'s 3-second qualification floor (règle produit
    /// durée minimale) — a video attachment carried no duration before this,
    /// so a short clip could never be told apart from a long one at the
    /// composer level. `nil` on read failure (non-blocking, same posture as
    /// `generateVideoThumbnail` above): the gateway's own ffprobe-derived
    /// `PostMedia.duration` remains the authoritative check either way.
    static func videoDurationMs(url: URL) async -> Int? {
        let asset = AVURLAsset(url: url)
        do {
            let duration = try await asset.load(.duration)
            guard duration.isValid, !duration.isIndefinite else { return nil }
            return Int(CMTimeGetSeconds(duration) * 1000)
        } catch {
            return nil
        }
    }

    /// Les dimensions TELLES QUE LA BULLE LES MONTRE : la piste vidéo et sa `preferredTransform`.
    /// Une vidéo portrait filmée à l'iPhone stocke 1920×1080 et se fait pivoter à la lecture ;
    /// sans la transformation, la bulle optimiste serait paysage puis sauterait à l'écho.
    /// `nil` si la piste est illisible (la bulle retombe alors sur le 16:9 provisoire).
    static func videoDisplaySize(url: URL) async -> CGSize? {
        let asset = AVURLAsset(url: url)
        do {
            guard let track = try await asset.loadTracks(withMediaType: .video).first else { return nil }
            let naturalSize = try await track.load(.naturalSize)
            let transform = try await track.load(.preferredTransform)
            return displaySize(naturalSize: naturalSize, preferredTransform: transform)
        } catch {
            return nil
        }
    }

    nonisolated static func displaySize(naturalSize: CGSize, preferredTransform: CGAffineTransform) -> CGSize? {
        let transformed = naturalSize.applying(preferredTransform)
        let width = abs(transformed.width).rounded()
        let height = abs(transformed.height).rounded()
        guard width > 0, height > 0 else { return nil }
        return CGSize(width: width, height: height)
    }

    private static func fileSize(at url: URL) -> Int {
        (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? Int) ?? 0
    }

    /// Decode a downsampled, transform-corrected preview straight from encoded
    /// bytes via ImageIO. 2-4× faster and far lighter than holding a full-res
    /// `UIImage` just to fill a ~56pt tray tile (cf. SOTA image audit). Used to
    /// surface the picked photo in the attachment zone the instant its bytes
    /// land, before the heavier compression pipeline runs. Returns `nil` when
    /// the bytes can't be decoded: the caller then refuses the image.
    nonisolated static func downsampledPreview(from data: Data, maxPixelSize: CGFloat = 1024) -> UIImage? {
        ImageDownsampler.thumbnail(data: data, maxPixelSize: maxPixelSize, decodeImmediately: false)
            .map { UIImage(cgImage: $0) }
    }
}

// MARK: - L'aperçu qui attend l'envoi

/// **L'aperçu d'une pièce en attente se garde COMPRESSÉ** (#26988) : décodé, il
/// pèse 3 Mo pour une photo et 8 Mo pour une vidéo, et la zone en tient jusqu'à
/// 199. Même taille, même échelle ; le système le décode quand il se montre et
/// relâche ce décodage quand la place manque. La transparence est conservée.
nonisolated enum AttachmentHeldThumbnail {
    static func compact(_ image: UIImage) async -> UIImage {
        await compacted(SendableAttachmentImage(image: image)).image
    }

    static func compact(_ image: UIImage?) async -> UIImage? {
        guard let image else { return nil }
        let held: UIImage = await compact(image)
        return held
    }

    @concurrent
    private static func compacted(_ held: SendableAttachmentImage) async -> SendableAttachmentImage {
        let image = held.image
        guard let alpha = image.cgImage?.alphaInfo else { return held }
        let isOpaque = [.none, .noneSkipFirst, .noneSkipLast].contains(alpha)
        guard let data = isOpaque ? image.jpegData(compressionQuality: 0.9) : image.pngData(),
              let light = UIImage(data: data, scale: image.scale) else { return held }
        return SendableAttachmentImage(image: light)
    }
}

// MARK: - Sendable image box (Task.detached crossing)

/// Traversée d'une `UIImage` vers une tâche détachée — même discipline que
/// `StickerSendPipeline.SendableStickerImage` : l'image n'est que LUE
/// (encodage ThumbHash des pixels), jamais mutée, donc la faire voyager est
/// sûr. Redite plutôt qu'exportée : une boîte partagée inviterait à faire
/// voyager n'importe quelle image, y compris une image qu'on mute.
private nonisolated struct SendableAttachmentImage: @unchecked Sendable {
    let image: UIImage
}
