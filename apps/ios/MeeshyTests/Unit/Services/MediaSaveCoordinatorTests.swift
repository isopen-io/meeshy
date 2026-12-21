import XCTest
import MeeshySDK
@testable import Meeshy

// MARK: - Mocks

private final class MockMediaSaveResolver: MediaSaveSourceResolving, @unchecked Sendable {
    var result: Result<URL, Error> = .failure(MediaSaveError.sourceUnavailable)
    private(set) var callCount = 0
    private(set) var lastRequest: MediaSaveRequest?

    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL {
        callCount += 1
        lastRequest = request
        return try result.get()
    }
}

private final class MockPhotoLibrarySaver: PhotoLibrarySaving, @unchecked Sendable {
    var shouldThrow: Error?
    private(set) var savedImageData: [Data] = []
    private(set) var savedVideoURLs: [URL] = []
    /// Les écritures PAR OCTETS seules (#9685) — le coordinateur ne doit plus en faire.
    private(set) var imageDataWrites = 0
    private(set) var imageFileWrites: [(url: URL, moveFile: Bool)] = []
    private(set) var videoMoveFlags: [Bool] = []

    func saveImage(_ data: Data) async throws {
        if let error = shouldThrow { throw error }
        imageDataWrites += 1
        savedImageData.append(data)
    }

    func saveVideo(at url: URL) async throws {
        try await saveVideo(at: url, moveFile: false)
    }

    func saveImageFile(at url: URL, moveFile: Bool) async throws {
        if let error = shouldThrow { throw error }
        imageFileWrites.append((url, moveFile))
        savedImageData.append(try Data(contentsOf: url))
    }

    func saveVideo(at url: URL, moveFile: Bool) async throws {
        if let error = shouldThrow { throw error }
        videoMoveFlags.append(moveFile)
        savedVideoURLs.append(url)
    }
}

/// Marquage simulé : sert la copie « marquée » qu'on lui donne, ou rend le
/// fichier d'origine (marquage renoncé) quand `stampedURL` est nil.
private final class StubMediaSaveBranding: MediaSaveBranding, @unchecked Sendable {
    var stampedURL: URL?
    private(set) var stampedKinds: [AttachmentKind] = []
    private(set) var stampedOrigins: [MediaOrigin] = []
    private(set) var stampedFiles: [URL] = []
    private(set) var stampedAuthors: [String?] = []

    func stamp(_ file: URL, kind: AttachmentKind, origin: MediaOrigin, author: String?) async -> BrandedMedia {
        stampedAuthors.append(author)
        stampedKinds.append(kind)
        stampedOrigins.append(origin)
        stampedFiles.append(file)
        guard let stampedURL else { return .original(file) }
        return BrandedMedia(url: stampedURL, isStamped: true)
    }
}

private final class MockDownloadReporter: MediaSaveDownloadReporting, @unchecked Sendable {
    private(set) var reportedAttachmentIds: [String] = []

    func reportDownloaded(attachmentId: String) async {
        reportedAttachmentIds.append(attachmentId)
    }
}

// MARK: - Tests

@MainActor
final class MediaSaveCoordinatorTests: XCTestCase {

    /// `branding` par défaut : un marquage qui ne marque rien, pour que les
    /// tests historiques restent hermétiques (pas d'AVFoundation, pas de rendu).
    private func makeSUT(branding: MediaSaveBranding = StubMediaSaveBranding())
    -> (sut: MediaSaveCoordinator, resolver: MockMediaSaveResolver, photos: MockPhotoLibrarySaver, reporter: MockDownloadReporter) {
        let resolver = MockMediaSaveResolver()
        let photos = MockPhotoLibrarySaver()
        let reporter = MockDownloadReporter()
        // Portillon OUVERT : ces témoins éprouvent le transport, pas la loi de
        // sortie (fermée par défaut — `MessageExitOfferTests`).
        let sut = MediaSaveCoordinator(exitGate: .open, resolver: resolver, photoSaver: photos,
                                       downloadReporter: reporter, branding: branding)
        return (sut, resolver, photos, reporter)
    }

    /// Attend (poll) qu'une condition devienne vraie — pour les reports
    /// fire-and-forget (`reportExportCompleted` lance un Task).
    private func waitUntil(timeout: TimeInterval = 1.0, _ condition: () -> Bool) async {
        let deadline = Date().addingTimeInterval(timeout)
        while Date() < deadline {
            if condition() { return }
            try? await Task.sleep(nanoseconds: 20_000_000)
        }
    }

    private func makeTempSourceFile(named name: String = "source.bin",
                                    contents: Data = Data("meeshy-media".utf8)) throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("media-save-tests-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name)
        try contents.write(to: url)
        return url
    }

    private func makeRequest(kind: AttachmentKind = .image,
                             origin: MediaOrigin = .transmitted,
                             url: String = "https://gate.meeshy.me/media/photo.jpg",
                             suggestedName: String? = "Vacances.jpg") -> MediaSaveRequest {
        MediaSaveRequest(kind: kind, origin: origin, remoteURLString: url, suggestedFileName: suggestedName)
    }

    // MARK: « Enregistrer » d'une image ou d'une vidéo (#8307)

    func test_save_image_vaDroitÀLAlbum_sansDemanderOù() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "photo.jpg"))

        sut.save(makeRequest(kind: .image))

        XCTAssertNil(sut.pendingRequest, "aucune feuille de destinations pour une image")
        for _ in 0..<50 where photos.savedImageData.isEmpty { try await Task.sleep(nanoseconds: 20_000_000) }
        XCTAssertEqual(photos.savedImageData.count, 1)
    }

    func test_save_document_garderLeChoixDeDestination() {
        let (sut, _, photos, _) = makeSUT()

        sut.save(makeRequest(kind: .pdf, url: "https://x/doc.pdf", suggestedName: "Contrat.pdf"))

        XCTAssertEqual(sut.pendingRequest?.destinations, [.files, .share])
        XCTAssertTrue(photos.savedImageData.isEmpty)
    }

    func test_savesStraightToAlbum_imageEtVidéoSeulement() {
        XCTAssertTrue(MediaSaveCoordinator.savesStraightToAlbum(.image))
        XCTAssertTrue(MediaSaveCoordinator.savesStraightToAlbum(.video))
        XCTAssertFalse(MediaSaveCoordinator.savesStraightToAlbum(.audio))
        XCTAssertFalse(MediaSaveCoordinator.savesStraightToAlbum(.pdf))
    }

    // MARK: Présentation

    func test_requestSave_publishesPendingRequestWithDestinations() {
        let (sut, _, _, _) = makeSUT()

        sut.requestSave(makeRequest(kind: .image))

        XCTAssertEqual(sut.pendingRequest?.destinations, [.photoLibrary, .files, .share])
        XCTAssertNil(sut.lastOutcome)
    }

    func test_requestSave_documentKind_neverOffersPhotoLibrary() {
        let (sut, _, _, _) = makeSUT()

        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/doc.pdf", suggestedName: "Contrat.pdf"))

        XCTAssertEqual(sut.pendingRequest?.destinations, [.files, .share])
    }

    func test_cancel_clearsPendingRequest_andInvokesNothing() async {
        let (sut, resolver, photos, _) = makeSUT()
        sut.requestSave(makeRequest())

        sut.cancel()
        await sut.pick(.photoLibrary)

        XCTAssertNil(sut.pendingRequest)
        XCTAssertEqual(resolver.callCount, 0)
        XCTAssertTrue(photos.savedImageData.isEmpty)
        XCTAssertNil(sut.lastOutcome)
    }

    func test_requestSave_resetsPreviousOutcome() async throws {
        let (sut, resolver, _, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile())
        sut.requestSave(makeRequest())
        await sut.pick(.photoLibrary)
        XCTAssertNotNil(sut.lastOutcome)

        sut.requestSave(makeRequest())

        XCTAssertNil(sut.lastOutcome)
    }

    // MARK: Photothèque

    func test_pick_photoLibrary_image_savesImageDataAndReportsSuccess() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        let payload = Data("jpeg-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg", contents: payload))
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.savedImageData, [payload])
        XCTAssertTrue(photos.savedVideoURLs.isEmpty)
        XCTAssertEqual(sut.lastOutcome, .saved(.photoLibrary))
        XCTAssertNil(sut.pendingRequest)
    }

    /// #9685 — l'image part PAR FICHIER (Photos lit le fichier), jamais relue en
    /// octets ni décodée ; le fichier du CACHE n'est jamais déplacé.
    func test_pick_photoLibrary_image_writesByFile_neverByBytes_andNeverMovesTheCacheFile() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        let source = try makeTempSourceFile(named: "p.jpg", contents: Data("jpeg-bytes".utf8))
        resolver.result = .success(source)
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.imageDataWrites, 0, "Aucune écriture par octets : le fichier part par référence")
        XCTAssertEqual(photos.imageFileWrites.map(\.url), [source])
        XCTAssertEqual(photos.imageFileWrites.map(\.moveFile), [false], "Le fichier résolu appartient au cache : jamais déplacé")
        XCTAssertTrue(FileManager.default.fileExists(atPath: source.path))
    }

    /// Régression : le `confirmationDialog` SwiftUI vide `pendingRequest`
    /// (via `cancel()` dans le setter du binding `isPresented`) au moment où
    /// il se ferme — y compris quand la fermeture est causée par le TAP d'un
    /// bouton de destination. Comme l'action du bouton lance `Task { pick() }`
    /// (asynchrone, différé d'un tour de runloop), `pendingRequest` est déjà
    /// nil quand le corps de `pick` s'exécute → la sauvegarde n'avait jamais
    /// lieu (aucun appel système, aucun toast). Le fix capture la requête au
    /// moment du tap et la passe explicitement.
    func test_pick_afterDialogClearsPendingRequest_stillSavesFromCapturedRequest() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        let payload = Data("jpeg-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg", contents: payload))
        sut.requestSave(makeRequest(kind: .image))
        // Snapshot pris synchroniquement au tap du bouton.
        let captured = sut.pendingRequest
        // Le confirmationDialog se ferme et vide pendingRequest AVANT que le
        // Task async de pick ne tourne.
        sut.cancel()
        XCTAssertNil(sut.pendingRequest)

        await sut.pick(.photoLibrary, request: captured)

        XCTAssertEqual(photos.savedImageData, [payload],
                       "Le save Photos doit aboutir même si le dialog a vidé pendingRequest à sa fermeture")
        XCTAssertEqual(sut.lastOutcome, .saved(.photoLibrary))
    }

    func test_pick_photoLibrary_video_savesVideoFileURL() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        let source = try makeTempSourceFile(named: "clip.mp4")
        resolver.result = .success(source)
        sut.requestSave(makeRequest(kind: .video, url: "https://x/clip.mp4", suggestedName: nil))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.savedVideoURLs, [source])
        XCTAssertTrue(photos.savedImageData.isEmpty)
        XCTAssertEqual(sut.lastOutcome, .saved(.photoLibrary))
    }

    func test_pick_photoLibrary_onAudio_isRefusedWithoutResolving() async {
        let (sut, resolver, _, _) = makeSUT()
        sut.requestSave(makeRequest(kind: .audio, url: "https://x/note.m4a", suggestedName: nil))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(resolver.callCount, 0)
        XCTAssertEqual(sut.lastOutcome, .failed(MediaSaveError.destinationUnsupported.localizedDescription))
    }

    func test_pick_photoLibrary_permissionDenied_surfacesFailure() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg"))
        photos.shouldThrow = MediaSaveError.photoLibraryDenied
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(sut.lastOutcome, .failed(MediaSaveError.photoLibraryDenied.localizedDescription))
    }

    // MARK: Fichiers / Partager (staging)

    func test_pick_files_stagesCopyUnderReadableName() async throws {
        let (sut, resolver, _, _) = makeSUT()
        let payload = Data("pdf-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "0a1b2c3d", contents: payload))
        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/contrat.pdf", suggestedName: "Contrat 2026.pdf"))

        await sut.pick(.files)

        let staged = try XCTUnwrap(sut.exportURL)
        XCTAssertEqual(staged.lastPathComponent, "Contrat 2026.pdf")
        XCTAssertEqual(try Data(contentsOf: staged), payload)
        XCTAssertNil(sut.lastOutcome, "l'issue Fichiers n'est acquise qu'au retour du picker")
    }

    /// Régression du bug confirmationDialog appliquée à AUDIO → Fichiers :
    /// le chemin `.files` passe par la même garde `pick` que `.photoLibrary`,
    /// donc il était tout aussi cassé (le dialog vidait `pendingRequest` avant
    /// que le Task async ne stage le fichier). Vérifie que la capture explicite
    /// stage bien l'audio pour le document picker.
    func test_pick_files_audio_afterDialogClearsPendingRequest_stillStages() async throws {
        let (sut, resolver, _, _) = makeSUT()
        let payload = Data("m4a-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "cachehash", contents: payload))
        sut.requestSave(makeRequest(kind: .audio, url: "https://x/voice.m4a", suggestedName: "Message vocal.m4a"))
        let captured = sut.pendingRequest
        sut.cancel() // le confirmationDialog vide pendingRequest à sa fermeture
        XCTAssertNil(sut.pendingRequest)

        await sut.pick(.files, request: captured)

        let staged = try XCTUnwrap(sut.exportURL,
                                   "Audio → Fichiers doit stager le fichier même après que le dialog a vidé pendingRequest")
        XCTAssertEqual(staged.lastPathComponent, "Message vocal.m4a")
        XCTAssertEqual(try Data(contentsOf: staged), payload)
    }

    func test_pick_share_stagesCopyForShareSheet() async throws {
        let (sut, resolver, _, _) = makeSUT()
        let payload = Data("audio-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "cachehash", contents: payload))
        sut.requestSave(makeRequest(kind: .audio, url: "https://x/note.m4a", suggestedName: "Note vocale.m4a"))

        await sut.pick(.share)

        let staged = try XCTUnwrap(sut.shareURL)
        XCTAssertEqual(staged.lastPathComponent, "Note vocale.m4a")
        XCTAssertEqual(try Data(contentsOf: staged), payload)
    }

    // MARK: « Partager » d'un message média (#25184)

    func test_stageForShare_returnsANamedCopy_withoutPresentingTheSaveFlow() async throws {
        let (sut, resolver, photos, _) = makeSUT()
        let payload = Data("photo-bytes".utf8)
        resolver.result = .success(try makeTempSourceFile(named: "cachehash", contents: payload))

        let staged = try await sut.stageForShare(makeRequest(kind: .image))

        XCTAssertEqual(staged.lastPathComponent, "Vacances.jpg")
        XCTAssertEqual(try Data(contentsOf: staged), payload)
        XCTAssertNil(sut.shareURL, "la feuille de partage du message se présente elle-même, jamais en double")
        XCTAssertNil(sut.pendingRequest)
        XCTAssertTrue(photos.savedImageData.isEmpty)
    }

    func test_stageForShare_closedGate_neverResolvesTheFile() async {
        let resolver = MockMediaSaveResolver()
        let sut = MediaSaveCoordinator(exitGate: nil, resolver: resolver, photoSaver: MockPhotoLibrarySaver(),
                                       downloadReporter: MockDownloadReporter(), branding: StubMediaSaveBranding())

        do {
            _ = try await sut.stageForShare(makeRequest(kind: .image))
            XCTFail("un portillon fermé ne laisse rien partir")
        } catch {
            XCTAssertEqual(resolver.callCount, 0)
        }
    }

    func test_shareOutItems_media_postsTheMessageGate_andCarriesTheFileThenTheCaption() async throws {
        let resolver = MockMediaSaveResolver()
        resolver.result = .success(try makeTempSourceFile(named: "cachehash"))
        let sut = MediaSaveCoordinator(exitGate: nil, resolver: resolver, photoSaver: MockPhotoLibrarySaver(),
                                       downloadReporter: MockDownloadReporter(), branding: StubMediaSaveBranding())
        let message = Message(id: "m1", conversationId: "c1", content: "Légende")

        let shared = await MessageExitTransport.shareOutItems(
            .media(makeRequest(kind: .image), caption: "Légende"), of: message, through: sut)
        let items = try XCTUnwrap(shared)

        XCTAssertEqual(items.count, 2, "le fichier PUIS la légende")
        XCTAssertEqual((items.first as? URL)?.lastPathComponent, "Vacances.jpg")
        XCTAssertEqual(items.last as? String, "Légende")
    }

    func test_shareOutItems_unresolvableFile_sharesNothing() async {
        let (sut, resolver, _, _) = makeSUT()
        resolver.result = .failure(MediaSaveError.sourceUnavailable)
        let message = Message(id: "m1", conversationId: "c1", content: "Légende")

        let items = await MessageExitTransport.shareOutItems(.media(makeRequest(kind: .image), caption: "Légende"), of: message, through: sut)

        XCTAssertNil(items, "jamais la légende seule à la place du média")
    }

    func test_pick_files_twoRequests_stageInDistinctDirectories() async throws {
        let (sut, resolver, _, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "a"))
        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/a.pdf", suggestedName: "Doc.pdf"))
        await sut.pick(.files)
        let first = try XCTUnwrap(sut.exportURL)

        resolver.result = .success(try makeTempSourceFile(named: "b"))
        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/b.pdf", suggestedName: "Doc.pdf"))
        await sut.pick(.files)
        let second = try XCTUnwrap(sut.exportURL)

        XCTAssertNotEqual(first.deletingLastPathComponent(), second.deletingLastPathComponent(),
                          "chaque staging vit dans son dossier unique — jamais d'écrasement")
    }

    func test_reportExportCompleted_reportsFilesSuccessAndClearsExportURL() async throws {
        let (sut, resolver, _, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile())
        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/a.pdf", suggestedName: "Doc.pdf"))
        await sut.pick(.files)

        sut.reportExportCompleted()

        XCTAssertNil(sut.exportURL)
        XCTAssertEqual(sut.lastOutcome, .saved(.files))
    }

    func test_reportExportCancelled_clearsExportURLWithoutOutcome() async throws {
        let (sut, resolver, _, _) = makeSUT()
        resolver.result = .success(try makeTempSourceFile())
        sut.requestSave(makeRequest(kind: .pdf, url: "https://x/a.pdf", suggestedName: "Doc.pdf"))
        await sut.pick(.files)

        sut.reportExportCancelled()

        XCTAssertNil(sut.exportURL)
        XCTAssertNil(sut.lastOutcome)
    }

    // MARK: Échecs de résolution

    func test_pick_resolverFailure_surfacesFailure_withoutSaverCalls() async {
        let (sut, resolver, photos, _) = makeSUT()
        resolver.result = .failure(MediaSaveError.sourceUnavailable)
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(sut.lastOutcome, .failed(MediaSaveError.sourceUnavailable.localizedDescription))
        XCTAssertTrue(photos.savedImageData.isEmpty)
        XCTAssertNil(sut.exportURL)
        XCTAssertNil(sut.shareURL)
    }

    func test_pick_withoutPendingRequest_isNoOp() async {
        let (sut, resolver, _, _) = makeSUT()

        await sut.pick(.files)

        XCTAssertEqual(resolver.callCount, 0)
        XCTAssertNil(sut.lastOutcome)
    }

    // MARK: exportFileName (règle pure)

    func test_exportFileName_keepsSuggestedNameWithExtension() {
        let request = makeRequest(kind: .pdf, url: "https://x/y.pdf", suggestedName: "Rapport final.pdf")
        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request), "Rapport final.pdf")
    }

    func test_exportFileName_appendsRemoteExtension_whenSuggestedHasNone() {
        let request = makeRequest(kind: .audio, url: "https://x/note.m4a", suggestedName: "Note vocale")
        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request), "Note vocale.m4a")
    }

    func test_exportFileName_fallsBackToRemoteLastPathComponent() {
        let request = makeRequest(kind: .image, url: "https://x/media/photo-42.jpg", suggestedName: nil)
        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request), "photo-42.jpg")
    }

    func test_exportFileName_sanitizesPathSeparators() {
        let request = makeRequest(kind: .pdf, url: "https://x/y.pdf", suggestedName: "a/b:c.pdf")
        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request), "a-b-c.pdf")
    }

    func test_exportFileName_defaultsToKindName_whenNothingUsable() {
        let request = makeRequest(kind: .other, url: "https://x/", suggestedName: "   ")
        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request), "Meeshy-other")
    }

    // MARK: Report « downloaded » (parité P7-9)

    private func makeRequestWithAttachment(kind: AttachmentKind = .image,
                                           attachmentId: String? = "att-42") -> MediaSaveRequest {
        MediaSaveRequest(kind: kind,
                         origin: .transmitted,
                         remoteURLString: "https://gate.meeshy.me/media/photo.jpg",
                         suggestedFileName: "Photo.jpg",
                         attachmentId: attachmentId)
    }

    func test_pick_photoLibrary_success_reportsDownloadedOnce() async throws {
        let (sut, resolver, _, reporter) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg"))
        sut.requestSave(makeRequestWithAttachment())

        await sut.pick(.photoLibrary)

        XCTAssertEqual(reporter.reportedAttachmentIds, ["att-42"])
    }

    func test_pick_photoLibrary_failure_doesNotReport() async throws {
        let (sut, resolver, photos, reporter) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg"))
        photos.shouldThrow = MediaSaveError.photoLibraryDenied
        sut.requestSave(makeRequestWithAttachment())

        await sut.pick(.photoLibrary)

        XCTAssertTrue(reporter.reportedAttachmentIds.isEmpty)
    }

    func test_pick_withoutAttachmentId_doesNotReport() async throws {
        let (sut, resolver, _, reporter) = makeSUT()
        resolver.result = .success(try makeTempSourceFile(named: "p.jpg"))
        sut.requestSave(makeRequestWithAttachment(attachmentId: nil))

        await sut.pick(.photoLibrary)

        XCTAssertTrue(reporter.reportedAttachmentIds.isEmpty)
    }

    func test_reportExportCompleted_reportsDownloadedOnce() async throws {
        let (sut, resolver, _, reporter) = makeSUT()
        resolver.result = .success(try makeTempSourceFile())
        sut.requestSave(makeRequestWithAttachment(kind: .pdf))
        await sut.pick(.files)

        sut.reportExportCompleted()

        await waitUntil { !reporter.reportedAttachmentIds.isEmpty }
        XCTAssertEqual(reporter.reportedAttachmentIds, ["att-42"])
    }

    func test_reportExportCancelled_doesNotReport() async throws {
        let (sut, resolver, _, reporter) = makeSUT()
        resolver.result = .success(try makeTempSourceFile())
        sut.requestSave(makeRequestWithAttachment(kind: .pdf))
        await sut.pick(.files)

        sut.reportExportCancelled()

        try? await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertTrue(reporter.reportedAttachmentIds.isEmpty)
    }

    // MARK: Marque Meeshy (demande user 2026-08-12)

    /// Copie « marquée » simulée, dans un dossier `meeshy-branded-…` comme en
    /// production — c'est ce préfixe qui autorise le nettoyage.
    private func makeStampedFile(named name: String,
                                 contents: Data = Data("meeshy-branded-bytes".utf8)) throws -> URL {
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy-branded-\(UUID().uuidString)", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let url = dir.appendingPathComponent(name)
        try contents.write(to: url)
        return url
    }

    func test_pick_photoLibrary_image_savesTheStampedBytes_notTheOriginal() async throws {
        let branding = StubMediaSaveBranding()
        let stamped = try makeStampedFile(named: "photo.jpg")
        branding.stampedURL = stamped
        let (sut, resolver, photos, _) = makeSUT(branding: branding)
        resolver.result = .success(try makeTempSourceFile(named: "photo.jpg",
                                                          contents: Data("original".utf8)))
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.savedImageData, [Data("meeshy-branded-bytes".utf8)],
                       "Ce qui atterrit dans Photos, c'est la COPIE MARQUÉE")
        XCTAssertEqual(branding.stampedKinds, [.image])
    }

    /// Le prédicat de la marque décide par l'ORIGINE (directive porteur
    /// 2026-09-12), et cette origine ne vit que sur la requête : si le
    /// coordinateur ne la transmettait pas, `MeeshyMediaSaveBranding` aurait beau
    /// être juste, il trancherait sur une valeur qui n'est pas celle du site
    /// d'appel. Les deux origines sont interrogées — une seule serait vraie par
    /// accident sur un stub qui n'en produit qu'une.
    func test_pick_handsTheRequestOrigin_toTheBranding() async throws {
        for origin in MediaOrigin.allCases {
            let branding = StubMediaSaveBranding()
            let (sut, resolver, _, _) = makeSUT(branding: branding)
            resolver.result = .success(try makeTempSourceFile(named: "photo.jpg"))
            sut.requestSave(makeRequest(kind: .image, origin: origin))

            await sut.pick(.photoLibrary)

            XCTAssertEqual(branding.stampedOrigins, [origin],
                           "L'origine déclarée par le point d'entrée doit arriver intacte au prédicat de la marque")
        }
    }

    /// #9685 — la copie MARQUÉE nous appartient : Photos la déplace au lieu de la copier.
    func test_pick_photoLibrary_stampedCopy_isMovedIntoPhotos() async throws {
        for (kind, name) in [(AttachmentKind.image, "photo.jpg"), (.video, "clip.mp4")] {
            let branding = StubMediaSaveBranding()
            branding.stampedURL = try makeStampedFile(named: name)
            let (sut, resolver, photos, _) = makeSUT(branding: branding)
            resolver.result = .success(try makeTempSourceFile(named: name))
            sut.requestSave(makeRequest(kind: kind, url: "https://x/\(name)", suggestedName: name))

            await sut.pick(.photoLibrary)

            let moves = kind == .image ? photos.imageFileWrites.map(\.moveFile) : photos.videoMoveFlags
            XCTAssertEqual(moves, [true], "\(kind) : la copie marquée est déplacée, pas recopiée")
        }
    }

    /// Recette #9681 — la marque nomme l'AUTEUR de l'œuvre, que la requête porte
    /// jusqu'au marquage ; jamais le spectateur qui enregistre.
    func test_pick_handsTheWorkAuthor_toTheBranding() async throws {
        let branding = StubMediaSaveBranding()
        let (sut, resolver, _, _) = makeSUT(branding: branding)
        resolver.result = .success(try makeTempSourceFile(named: "photo.jpg"))
        sut.requestSave(MediaSaveRequest(kind: .image, origin: .composed, remoteURLString: "https://x/photo.jpg",
                                         authorUsername: "demo-test-staging"))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(branding.stampedAuthors, ["demo-test-staging"])
    }

    func test_pick_photoLibrary_video_savesTheStampedFile() async throws {
        let branding = StubMediaSaveBranding()
        let stamped = try makeStampedFile(named: "clip.mp4")
        branding.stampedURL = stamped
        let (sut, resolver, photos, _) = makeSUT(branding: branding)
        resolver.result = .success(try makeTempSourceFile(named: "clip.mp4"))
        sut.requestSave(makeRequest(kind: .video, url: "https://x/clip.mp4", suggestedName: "Clip.mp4"))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.savedVideoURLs, [stamped])
        XCTAssertEqual(branding.stampedKinds, [.video])
    }

    func test_pick_photoLibrary_discardsTheStampedCopy_butNeverTheResolvedFile() async throws {
        let branding = StubMediaSaveBranding()
        let stamped = try makeStampedFile(named: "photo.jpg")
        branding.stampedURL = stamped
        let (sut, resolver, _, _) = makeSUT(branding: branding)
        let resolved = try makeTempSourceFile(named: "photo.jpg")
        resolver.result = .success(resolved)
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertFalse(FileManager.default.fileExists(atPath: stamped.path),
                       "Le temporaire marqué est nettoyé une fois écrit chez l'utilisateur")
        XCTAssertTrue(FileManager.default.fileExists(atPath: resolved.path),
                      "Le fichier RÉSOLU appartient au cache disque — le supprimer forcerait un re-téléchargement")
    }

    func test_pick_files_stagesTheStampedFile_underItsRealExtension() async throws {
        let branding = StubMediaSaveBranding()
        // Un audio marqué ressort en M4A quel que soit son format d'entrée.
        branding.stampedURL = try makeStampedFile(named: "voice.m4a")
        let (sut, resolver, _, _) = makeSUT(branding: branding)
        resolver.result = .success(try makeTempSourceFile(named: "voice.mp3"))
        sut.requestSave(makeRequest(kind: .audio, url: "https://x/voice.mp3",
                                    suggestedName: "Note vocale.mp3"))

        await sut.pick(.files)

        let staged = try XCTUnwrap(sut.exportURL)
        XCTAssertEqual(staged.lastPathComponent, "Note vocale.m4a",
                       "Un nom qui ment sur son format est refusé par les autres apps")
        XCTAssertEqual(try Data(contentsOf: staged), Data("meeshy-branded-bytes".utf8))
    }

    func test_pick_whenStampingIsDeclined_savesTheOriginalFile() async throws {
        let branding = StubMediaSaveBranding()   // stampedURL nil = marquage renoncé
        let (sut, resolver, photos, _) = makeSUT(branding: branding)
        let resolved = try makeTempSourceFile(named: "photo.gif", contents: Data("gif-bytes".utf8))
        resolver.result = .success(resolved)
        sut.requestSave(makeRequest(kind: .image))

        await sut.pick(.photoLibrary)

        XCTAssertEqual(photos.savedImageData, [Data("gif-bytes".utf8)],
                       "Un marquage impossible n'empêche JAMAIS un enregistrement")
        XCTAssertTrue(FileManager.default.fileExists(atPath: resolved.path))
        XCTAssertEqual(sut.lastOutcome, .saved(.photoLibrary))
    }

    // MARK: exportFileName — extension réelle du fichier écrit

    func test_exportFileName_adoptsTheStampedExtension_whenItDiffers() {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/photo.heic",
                                       suggestedFileName: "Vacances.heic")

        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request, actualExtension: "jpg"),
                       "Vacances.jpg")
    }

    func test_exportFileName_keepsTheSuggestedName_whenExtensionsAgree() {
        let request = MediaSaveRequest(kind: .image, origin: .transmitted, remoteURLString: "https://x/photo.jpg",
                                       suggestedFileName: "Vacances.jpg")

        XCTAssertEqual(MediaSaveCoordinator.exportFileName(for: request, actualExtension: "JPG"),
                       "Vacances.jpg",
                       "La casse ne doit pas provoquer un renommage cosmétique")
    }

    func test_discardStagingDirectory_refusesAnythingOutsideABrandedFolder() throws {
        let cacheLike = try makeTempSourceFile(named: "cached.jpg")

        MediaSaveCoordinator.discardStagingDirectory(of: cacheLike)

        XCTAssertTrue(FileManager.default.fileExists(atPath: cacheLike.path),
                      "La garde protège le cache disque d'une suppression accidentelle")
    }
}
