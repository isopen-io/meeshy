import XCTest
import MeeshySDK
@testable import Meeshy

/// Un instant d'installation figé — partagé avec `ReceivedMediaAutoSaverTests`.
final class FixedInstallationDate: AppInstallationDateProviding {
    let installationStartedAt: Date
    init(_ date: Date) { installationStartedAt = date }
}

/// #10370 — un média n'entre qu'une fois dans l'album Meeshy, et une réinstallation
/// suivie d'une synchronisation n'y remet pas l'historique (directive porteur 2026-10-12).
@MainActor
final class MediaSaveDeduplicationTests: XCTestCase {

    // MARK: - Fabriques

    private let installedAt = Date(timeIntervalSince1970: 1_800_000_000)

    private func photo(_ id: String = "p1") -> MessageAttachment {
        MessageAttachment(id: id, messageId: "m1", fileName: "p.jpg", mimeType: "image/jpeg",
                          fileUrl: "https://staging.meeshy.me/\(id).jpg")
    }

    private func message(receivedAt date: Date, attachment: MessageAttachment) -> Message {
        Message(id: "m-\(attachment.id)", conversationId: "c1", senderId: "autre", content: "",
                createdAt: date, attachments: [attachment], isMe: false)
    }

    private func settle() async {
        for _ in 0..<5 { await Task.yield(); try? await Task.sleep(nanoseconds: 10_000_000) }
    }

    // MARK: - L'enregistrement automatique ne vise que l'installation en cours

    func test_policy_messageAntérieurÀLInstallation_nEstPasEnregistréSeul() {
        let ancien = message(receivedAt: installedAt.addingTimeInterval(-60), attachment: photo())

        XCTAssertTrue(ReceivedMediaAutoSavePolicy.eligibleMedia(in: ancien, receivedSince: installedAt).isEmpty)
    }

    func test_policy_messageReçuPendantLInstallation_estÉligible() {
        let reçu = message(receivedAt: installedAt.addingTimeInterval(60), attachment: photo())

        XCTAssertEqual(ReceivedMediaAutoSavePolicy.eligibleMedia(in: reçu, receivedSince: installedAt).map(\.id), ["p1"])
    }

    func test_autoSaver_synchroAprèsRéinstallation_nÉcritQueLesMédiasReçusDepuis() async {
        let writer = RecordingAlbumWriter()
        let sut = ReceivedMediaAutoSaver(
            isActive: true,
            setting: AlwaysOnAutoSave(),
            registry: AutoSavedAttachmentRegistry(defaults: UserDefaults(suiteName: "dedup-\(UUID().uuidString)")!),
            writer: writer,
            downloadAllowed: { _ in true },
            installation: FixedInstallationDate(installedAt))

        sut.consider([
            message(receivedAt: installedAt.addingTimeInterval(-86_400), attachment: photo("historique")),
            message(receivedAt: installedAt.addingTimeInterval(5), attachment: photo("nouveau")),
        ])
        await settle()

        XCTAssertEqual(writer.savedIds, ["nouveau"])
    }

    func test_installationClock_poséUneFois_puisStable() {
        let defaults = UserDefaults(suiteName: "install-\(UUID().uuidString)")!
        var tick = installedAt
        let clock = AppInstallationClock(defaults: defaults, now: { tick })

        let first = clock.installationStartedAt
        tick = installedAt.addingTimeInterval(3600)

        XCTAssertEqual(first, installedAt)
        XCTAssertEqual(clock.installationStartedAt, installedAt)
        XCTAssertEqual(AppInstallationClock(defaults: defaults).installationStartedAt, installedAt,
                       "un relancement garde l'instant de l'installation")
    }

    // MARK: - « Enregistrer » à la main : toujours possible, jamais en double

    private func coordinator(_ photos: DedupPhotoSaver, branding: MediaSaveBranding = PassThroughBranding(),
                             origins: GalleryOriginLinking? = nil,
                             originProbe: GalleryOriginProbing = FixedOriginProbe(.unknown))
        -> (MediaSaveCoordinator, URL) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("dedup-\(UUID().uuidString).jpg")
        try? Data("la photo reçue".utf8).write(to: file)
        let resolver = FixedFileResolver(file: file)
        let sut = MediaSaveCoordinator(exitGate: .open, resolver: resolver, photoSaver: photos,
                                       downloadReporter: SilentDownloadReporter(), branding: branding,
                                       origins: origins ?? isolatedLedger(), originProbe: originProbe)
        return (sut, file)
    }

    private func isolatedLedger() -> SentMediaOriginLedger {
        SentMediaOriginLedger(defaults: UserDefaults(suiteName: "origin-\(UUID().uuidString)")!)
    }

    private func request() -> MediaSaveRequest {
        MediaSaveRequest(kind: .image, origin: .transmitted,
                         remoteURLString: "https://staging.meeshy.me/p1.jpg", attachmentId: "p1")
    }

    func test_manuel_médiaAbsentDeLAlbum_estEnregistré() async {
        let photos = DedupPhotoSaver(contains: false)
        let (sut, _) = coordinator(photos)

        await sut.pick(.photoLibrary, request: request())

        XCTAssertEqual(photos.writes, 1)
        XCTAssertEqual(sut.lastOutcome, .saved(.photoLibrary))
    }

    /// Un média de l'historique (antérieur à l'installation) reste enregistrable à la main.
    func test_manuel_médiaDéjàDansLAlbum_rienNEstÉcrit_etCeLeDit() async {
        let photos = DedupPhotoSaver(contains: true)
        let branding = PassThroughBranding()
        let (sut, _) = coordinator(photos, branding: branding)

        await sut.pick(.photoLibrary, request: request())

        XCTAssertEqual(photos.writes, 0)
        XCTAssertEqual(branding.stamps, 0, "rien à préparer pour un média déjà présent")
        XCTAssertEqual(sut.lastOutcome, .alreadyInPhotoLibrary)
        XCTAssertEqual(photos.aliases, ["p1"])
    }

    /// #26952 — un lot dit « déjà dans le téléphone » une fois tout écrit : la copie demandée ne lit pas pendant le lot.
    func test_lot_leDéjàPrésentSeDitÀLaFin() async {
        let photos = DedupPhotoSaver(contains: true)
        let (sut, _) = coordinator(photos)
        var shownDuring = false
        let seen = sut.$isProcessing.sink { busy in if busy, sut.alreadyInPhone != nil { shownDuring = true } }
        defer { seen.cancel() }

        await sut.saveInTurn([request(), request()])

        XCTAssertFalse(shownDuring)
        XCTAssertNotNil(sut.alreadyInPhone)
        await sut.processingEnds()
    }

    /// La course (auto-enregistrement pendant le toucher) se règle à l'écriture.
    func test_manuel_écritureDédoublonnée_rendDéjàPrésent() async {
        let photos = DedupPhotoSaver(contains: false, writeOutcome: .alreadyPresent)
        let (sut, _) = coordinator(photos)

        await sut.pick(.photoLibrary, request: request())

        XCTAssertEqual(sut.lastOutcome, .alreadyInPhotoLibrary)
    }

    /// L'empreinte est celle de la SOURCE, jamais celle de la copie marquée.
    func test_manuel_lEmpreinteEstCelleDeLaSource() async throws {
        let photos = DedupPhotoSaver(contains: false)
        let (sut, file) = coordinator(photos)

        await sut.pick(.photoLibrary, request: request())

        let expected = try await PhotoLibraryMediaSignature.of(fileAt: file)
        XCTAssertEqual(photos.signatures, [expected])
    }

    // MARK: - #14640 — à la main puis automatiquement (ou deux fois) : un seul asset

    /// Le coordinateur et l'enregistrement automatique passent par le MÊME
    /// dédoublonneur que `PhotoLibraryManager` (empreinte du fichier source, alias
    /// = identifiant de la pièce) ; seule la photothèque est remplacée.
    private func sharedAlbum() -> (album: LiveDedupAlbum, coordinator: MediaSaveCoordinator, file: URL) {
        let album = LiveDedupAlbum()
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("dedup-\(UUID().uuidString).jpg")
        try? Data("la même photo reçue".utf8).write(to: file)
        let coordinator = MediaSaveCoordinator(exitGate: .open, resolver: FixedFileResolver(file: file), photoSaver: album,
                                               downloadReporter: SilentDownloadReporter(), branding: PassThroughBranding(),
                                               origins: isolatedLedger(), originProbe: FixedOriginProbe(.unknown))
        return (album, coordinator, file)
    }

    func test_manuelPuisAutomatique_unSeulAsset() async throws {
        let (album, coordinator, file) = sharedAlbum()

        await coordinator.pick(.photoLibrary, request: request())
        let auto = await album.autoSave(file, attachmentId: "p1")

        XCTAssertEqual(coordinator.lastOutcome, .saved(.photoLibrary))
        XCTAssertEqual(auto, .alreadyPresent)
        XCTAssertEqual(album.assetCount, 1)
    }

    func test_automatiquePuisManuel_unSeulAsset_etLeCoordinateurDitDéjàEnregistré() async throws {
        let (album, coordinator, file) = sharedAlbum()

        let auto = await album.autoSave(file, attachmentId: "p1")
        await coordinator.pick(.photoLibrary, request: request())

        XCTAssertEqual(auto, .saved)
        XCTAssertEqual(coordinator.lastOutcome, .alreadyInPhotoLibrary)
        XCTAssertEqual(album.assetCount, 1)
    }

    func test_manuelDeuxFoisDeSuite_unSeulAsset_leSecondDitDéjàEnregistré() async {
        let (album, coordinator, _) = sharedAlbum()

        await coordinator.pick(.photoLibrary, request: request())
        await coordinator.pick(.photoLibrary, request: request())

        XCTAssertEqual(coordinator.lastOutcome, .alreadyInPhotoLibrary)
        XCTAssertEqual(album.assetCount, 1)
    }

    func test_automatiqueDeuxFoisDeSuite_unSeulAsset() async {
        let (album, _, file) = sharedAlbum()

        let first = await album.autoSave(file, attachmentId: "p1")
        let second = await album.autoSave(file, attachmentId: "p1")

        XCTAssertEqual([first, second], [.saved, .alreadyPresent])
        XCTAssertEqual(album.assetCount, 1)
    }

    // MARK: - #25142 — la loi : enregistrer, signaler, ou doublon demandé

    private static let intents: [GallerySaveIntent] = [.automatic, .explicit, .explicitCopy]
    private static let presences: [GalleryPresence] = [.absent, .inPhone]

    func test_loi_médiaAbsent_sEnregistre_quelleQueSoitLIntention() {
        for intent in Self.intents {
            XCTAssertEqual(GallerySaveLaw.decide(intent: intent, presence: .absent), .write, "\(intent)")
        }
    }

    func test_loi_enregistrerSurUnMédiaDéjàLà_leSignale_sansÉcrire() {
        let decision = GallerySaveLaw.decide(intent: .explicit, presence: .inPhone)

        XCTAssertEqual(decision, .signalAlreadyInPhone)
        XCTAssertFalse(decision.writes)
    }

    func test_loi_lAutomatiqueSurUnMédiaDéjàLà_seTait_sansÉcrireNiSignaler() {
        let decision = GallerySaveLaw.decide(intent: .automatic, presence: .inPhone)

        XCTAssertEqual(decision, .skip)
        XCTAssertFalse(decision.writes)
    }

    func test_loi_laCopieDemandéeEstLaSeuleVoieVersUnDoublon() {
        for intent in Self.intents {
            for presence in Self.presences {
                let duplicates = GallerySaveLaw.decide(intent: intent, presence: presence) == .writeCopy
                XCTAssertEqual(duplicates, intent == .explicitCopy && presence == .inPhone, "\(intent) · \(presence)")
            }
        }
    }

    func test_loi_présence_lAlbumOuLAssetDOrigineSuffisent() {
        XCTAssertEqual(GallerySaveLaw.presence(inAlbum: true, originAsset: nil), .inPhone)
        XCTAssertEqual(GallerySaveLaw.presence(inAlbum: false, originAsset: .present), .inPhone)
        XCTAssertEqual(GallerySaveLaw.presence(inAlbum: false, originAsset: .unknown), .inPhone,
                       "photothèque illisible : l'absence n'y prouverait rien")
        XCTAssertEqual(GallerySaveLaw.presence(inAlbum: false, originAsset: .absent), .absent)
        XCTAssertEqual(GallerySaveLaw.presence(inAlbum: false, originAsset: nil), .absent)
    }

    func test_loi_lEmpreinteDUneCopie_nEstNiCelleDeLaSource_niCelleDUneAutreCopie() {
        let source = PhotoLibraryMediaSignature(data: Data("la photo".utf8))

        let first = GallerySaveLaw.copySignature(of: source, nonce: "a")
        let second = GallerySaveLaw.copySignature(of: source, nonce: "b")

        XCTAssertNotEqual(first, source)
        XCTAssertNotEqual(first, second)
        XCTAssertEqual(first, GallerySaveLaw.copySignature(of: source, nonce: "a"))
    }

    func test_loi_laFeuilleProposeVoirPuisCopier_dansCetOrdre() {
        XCTAssertEqual(GallerySaveLaw.alreadyInPhoneActions, [.viewInPhotos, .saveCopy])
    }

    func test_loi_liensDOrigine_neRetiennentQueLesPiècesVenuesDeLaPhotothèque() {
        let links = GallerySaveLaw.originLinks(serverIdsByLocalId: ["local-1": "att-1", "local-2": "att-2", "local-3": ""],
                                               libraryAssetLinks: ["local-1": "asset-A", "local-3": "asset-C", "autre": "asset-Z"])

        XCTAssertEqual(links, ["att-1": "asset-A"])
    }

    func test_loi_repèreDeLaTuile_seulementPourUnMédiaVisibleDéjàDansLeTéléphone() {
        XCTAssertTrue(GallerySaveLaw.showsInPhoneMark(isRecordedInAlbum: true, hasOriginLink: false, isHiddenByProtection: false))
        XCTAssertTrue(GallerySaveLaw.showsInPhoneMark(isRecordedInAlbum: false, hasOriginLink: true, isHiddenByProtection: false))
        XCTAssertFalse(GallerySaveLaw.showsInPhoneMark(isRecordedInAlbum: false, hasOriginLink: false, isHiddenByProtection: false))
        XCTAssertFalse(GallerySaveLaw.showsInPhoneMark(isRecordedInAlbum: true, hasOriginLink: true, isHiddenByProtection: true),
                       "une pièce masquée ne dit rien d'elle")
    }

    // MARK: - #25142 — « Enregistrer » sur un média déjà là ouvre la feuille

    func test_manuel_médiaDéjàDansLeTéléphone_ouvreLaFeuille_sansToast() async {
        let photos = DedupPhotoSaver(contains: true)
        let (sut, _) = coordinator(photos)
        let asked = request()

        await sut.pick(.photoLibrary, request: asked)

        XCTAssertEqual(sut.alreadyInPhone?.request, asked)
        XCTAssertEqual(photos.writes, 0)
    }

    func test_manuel_médiaAbsent_nOuvrePasLaFeuille() async {
        let (sut, _) = coordinator(DedupPhotoSaver(contains: false))

        await sut.pick(.photoLibrary, request: request())

        XCTAssertNil(sut.alreadyInPhone)
    }

    func test_manuel_courseÀLÉcriture_ouvreAussiLaFeuille() async {
        let (sut, _) = coordinator(DedupPhotoSaver(contains: false, writeOutcome: .alreadyPresent))

        await sut.pick(.photoLibrary, request: request())

        XCTAssertNotNil(sut.alreadyInPhone)
    }

    func test_copieDemandée_créeUnSecondAsset_etRienDAutreNeLePeut() async throws {
        let (album, coordinator, _) = sharedAlbum()
        await coordinator.pick(.photoLibrary, request: request())
        await coordinator.pick(.photoLibrary, request: request())
        XCTAssertEqual(album.assetCount, 1, "un second « Enregistrer » n'écrit rien")
        let notice = try XCTUnwrap(coordinator.alreadyInPhone)

        await coordinator.saveCopy(notice)

        XCTAssertEqual(album.assetCount, 2)
        XCTAssertEqual(coordinator.lastOutcome, .saved(.photoLibrary))
        XCTAssertNil(coordinator.alreadyInPhone)
    }

    func test_aprèsUneCopie_enregistrerSignaleEncore_sansTroisièmeAsset() async throws {
        let (album, coordinator, file) = sharedAlbum()
        await coordinator.pick(.photoLibrary, request: request())
        await coordinator.pick(.photoLibrary, request: request())
        await coordinator.saveCopy(try XCTUnwrap(coordinator.alreadyInPhone))

        await coordinator.pick(.photoLibrary, request: request())
        let auto = await album.autoSave(file, attachmentId: "p1")

        XCTAssertEqual(coordinator.lastOutcome, .alreadyInPhotoLibrary)
        XCTAssertEqual(auto, .alreadyPresent)
        XCTAssertEqual(album.assetCount, 2)
    }

    func test_copieDemandée_partSousUneEmpreinteDistincte_etNeDéplacePasLAliasDeLaPièce() async throws {
        let photos = DedupPhotoSaver(contains: true)
        let (sut, file) = coordinator(photos)
        await sut.pick(.photoLibrary, request: request())

        await sut.saveCopy(try XCTUnwrap(sut.alreadyInPhone))

        let source = try await PhotoLibraryMediaSignature.of(fileAt: file)
        XCTAssertEqual(photos.writes, 1)
        XCTAssertEqual(photos.signatures.count, 1)
        XCTAssertNotEqual(photos.signatures.first, source)
        XCTAssertEqual(photos.writeAliases, [nil])
    }

    func test_copieDemandée_surUnMédiaDisparuDuTéléphone_lEnregistreNormalement() async throws {
        let photos = DedupPhotoSaver(contains: false)
        let (sut, file) = coordinator(photos)

        await sut.saveCopy(AlreadyInPhoneNotice(request: request()))

        let source = try await PhotoLibraryMediaSignature.of(fileAt: file)
        XCTAssertEqual(photos.signatures, [source])
        XCTAssertEqual(photos.writeAliases, ["p1"])
    }

    // MARK: - #25142 — mon propre média : relié à l'asset dont il vient

    func test_monPropreMédia_reliéÀSonAssetDOrigine_ditDéjàDansLeTéléphone() async {
        let photos = DedupPhotoSaver(contains: false)
        let ledger = isolatedLedger()
        ledger.link(["p1": "asset-origine"])
        let probe = FixedOriginProbe(.present)
        let (sut, _) = coordinator(photos, origins: ledger, originProbe: probe)

        await sut.pick(.photoLibrary, request: request())

        XCTAssertEqual(photos.writes, 0, "le fichier recompressé a une autre empreinte : c'est le lien qui répond")
        XCTAssertNotNil(sut.alreadyInPhone)
        XCTAssertEqual(probe.asked, ["asset-origine"])
    }

    func test_monPropreMédia_assetDOrigineSupprimé_sEnregistre_etLeLienSOublie() async {
        let photos = DedupPhotoSaver(contains: false)
        let ledger = isolatedLedger()
        ledger.link(["p1": "asset-origine"])
        let (sut, _) = coordinator(photos, origins: ledger, originProbe: FixedOriginProbe(.absent))

        await sut.pick(.photoLibrary, request: request())

        XCTAssertEqual(photos.writes, 1)
        XCTAssertNil(sut.alreadyInPhone)
        XCTAssertNil(ledger.originAssetId(forAttachment: "p1"))
    }

    func test_registreDOrigine_survitAuRelancement_etResteBorné() {
        let defaults = UserDefaults(suiteName: "origin-\(UUID().uuidString)")!
        let ledger = SentMediaOriginLedger(defaults: defaults, capacity: 2)

        ledger.link(["a": "asset-a"])
        ledger.link(["b": "asset-b"])
        ledger.link(["c": "asset-c"])

        let relaunched = SentMediaOriginLedger(defaults: defaults, capacity: 2)
        XCTAssertNil(relaunched.originAssetId(forAttachment: "a"), "la plus ancienne sort")
        XCTAssertEqual(relaunched.originAssetId(forAttachment: "b"), "asset-b")
        XCTAssertEqual(relaunched.originAssetId(forAttachment: "c"), "asset-c")
    }

    // MARK: - #25142 — l'automatique n'a aucun chemin vers la feuille ni vers la copie

    func test_lEnregistrementAutomatique_neConnaîtNiLaFeuilleNiLaCopie() throws {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Meeshy/Features/Main/Services/ReceivedMediaAutoSaver.swift")
        let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))

        for forbidden in ["alreadyInPhone", "saveCopy", "explicitCopy", "copySignature", "AlreadyInPhoneSheet"] {
            XCTAssertFalse(code.contains(forbidden), forbidden)
        }
    }
}

// MARK: - Doubles

/// Une photothèque en mémoire derrière le VRAI `PhotoLibraryDeduplicator`.
nonisolated private final class LiveDedupAlbum: PhotoLibrarySaving, PhotoLibraryAssetProbing, PhotoLibraryAssetCreating,
                                    @unchecked Sendable {
    private let lock = NSLock()
    private var assets: [String] = []
    private var deduplicator: PhotoLibraryDeduplicator {
        PhotoLibraryDeduplicator(registry: registry, probe: self, creator: self)
    }
    private let registry = PhotoLibraryMediaRegistry(defaults: UserDefaults(suiteName: "live-dedup-\(UUID().uuidString)")!)

    var assetCount: Int { lock.withLock { assets.count } }

    /// Ce que fait `PhotoAlbumReceivedMediaWriter` : `addImageFile(at:alias:)`, empreinte du fichier.
    func autoSave(_ file: URL, attachmentId: String) async -> PhotoLibrarySaveOutcome {
        guard let signature = try? await PhotoLibraryMediaSignature.of(fileAt: file) else { return .failed }
        return await deduplicator.save(request(file), signature: signature, alias: attachmentId)
    }

    private func request(_ file: URL) -> PhotoLibraryAssetRequest {
        PhotoLibraryAssetRequest(kind: .photo, source: .file(file, move: false), originalFileName: file.lastPathComponent)
    }

    func saveImage(_ data: Data) async throws {}
    func saveVideo(at url: URL) async throws {}

    func albumContains(_ signature: PhotoLibraryMediaSignature, alias: String?) async -> Bool {
        await deduplicator.isAlreadyInAlbum(signature)
    }

    func addToAlbum(_ file: URL, kind: AttachmentKind, moveFile: Bool,
                    signature: PhotoLibraryMediaSignature?, alias: String?) async throws -> PhotoLibrarySaveOutcome {
        let resolved: PhotoLibraryMediaSignature?
        if let signature { resolved = signature } else { resolved = try? await PhotoLibraryMediaSignature.of(fileAt: file) }
        guard let resolved else { return .failed }
        return await deduplicator.save(request(file), signature: resolved, alias: alias)
    }

    func presence(ofAsset localIdentifier: String) -> PhotoLibraryAssetPresence {
        lock.withLock { assets.contains(localIdentifier) ? .present : .absent }
    }

    func albumMarks() -> [PhotoLibraryMediaSignature: String]? { nil }

    func create(_ request: PhotoLibraryAssetRequest) async -> String? {
        lock.withLock {
            let id = "asset-\(assets.count + 1)"
            assets.append(id)
            return id
        }
    }
}

private final class AlwaysOnAutoSave: ReceivedMediaAutoSaveSetting {
    var isEnabled: Bool { true }
}

private final class RecordingAlbumWriter: ReceivedMediaAlbumWriting, @unchecked Sendable {
    private let lock = NSLock()
    private var ids: [String] = []
    var savedIds: [String] { lock.withLock { ids } }

    func save(_ attachment: MessageAttachment) async -> ReceivedMediaSaveOutcome {
        lock.withLock { ids.append(attachment.id) }
        return .saved
    }
}

private final class DedupPhotoSaver: PhotoLibrarySaving, @unchecked Sendable {
    let contains: Bool
    let writeOutcome: PhotoLibrarySaveOutcome
    private(set) var writes = 0
    private(set) var aliases: [String?] = []
    private(set) var signatures: [PhotoLibraryMediaSignature?] = []
    private(set) var writeAliases: [String?] = []

    init(contains: Bool, writeOutcome: PhotoLibrarySaveOutcome = .saved) {
        self.contains = contains
        self.writeOutcome = writeOutcome
    }

    func saveImage(_ data: Data) async throws { writes += 1 }
    func saveVideo(at url: URL) async throws { writes += 1 }

    func albumContains(_ signature: PhotoLibraryMediaSignature, alias: String?) async -> Bool {
        aliases.append(alias)
        return contains
    }

    func addToAlbum(_ file: URL, kind: AttachmentKind, moveFile: Bool,
                    signature: PhotoLibraryMediaSignature?, alias: String?) async throws -> PhotoLibrarySaveOutcome {
        signatures.append(signature)
        writeAliases.append(alias)
        if writeOutcome == .saved { writes += 1 }
        return writeOutcome
    }
}

private final class PassThroughBranding: MediaSaveBranding, @unchecked Sendable {
    private(set) var stamps = 0
    func stamp(_ file: URL, kind: AttachmentKind, origin: MediaOrigin, author: String?) async -> BrandedMedia {
        stamps += 1
        return .original(file)
    }
}

private struct FixedFileResolver: MediaSaveSourceResolving {
    let file: URL
    func resolveLocalFile(for request: MediaSaveRequest) async throws -> URL { file }
}

private struct SilentDownloadReporter: MediaSaveDownloadReporting {
    func reportDownloaded(attachmentId: String) async {}
}

private final class FixedOriginProbe: GalleryOriginProbing, @unchecked Sendable {
    private let answer: PhotoLibraryAssetPresence
    private let lock = NSLock()
    private var identifiers: [String] = []
    var asked: [String] { lock.withLock { identifiers } }

    init(_ answer: PhotoLibraryAssetPresence) { self.answer = answer }

    func presence(ofAsset localIdentifier: String) -> PhotoLibraryAssetPresence {
        lock.withLock { identifiers.append(localIdentifier) }
        return answer
    }
}
