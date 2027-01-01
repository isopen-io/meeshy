import MeeshySDK
import XCTest
import UIKit
@testable import Meeshy

/// #22449 — un élément qui quitte le Kernel n'est écrit qu'UNE fois, comme la
/// pièce jointe qui part ; rien ne passe par `tmp/sources/`. Depuis #23822, il
/// part sans confirmation et emporte sa vignette jusqu'à la zone d'envoi.
@MainActor
final class KernelExitTests: XCTestCase {

    private var sourcesFolder: URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("sources", isDirectory: true)
    }

    private func sourcesEntries() -> Set<String> {
        Set((try? FileManager.default.contentsOfDirectory(atPath: sourcesFolder.path)) ?? [])
    }

    func test_kernelExit_isAdmittedAsOneCopy_withItsName_andNothingInSources() throws {
        let before = sourcesEntries()
        let item = KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf")

        let report = ComposerFileImporter.importKernelExits([item])
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        let copy = try XCTUnwrap(report.copies.first)
        XCTAssertEqual(report.copies.count, 1)
        XCTAssertEqual(copy.fileName, "contrat.pdf")
        XCTAssertEqual(copy.mimeType, "application/pdf")
        XCTAssertEqual(copy.fileSize, 6)
        XCTAssertEqual(try Data(contentsOf: copy.tempURL), Data("secret".utf8))
        XCTAssertEqual(sourcesEntries(), before)
    }

    /// #26581 — une copie qu'un arrêt de l'app a laissée part au lancement suivant, sans attendre une semaine ; celle du
    /// lancement en cours reste.
    func test_kernelExit_leftByAnEarlierLaunch_isGoneAtTheNextOne() throws {
        let item = KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf")
        let copy = try XCTUnwrap(ComposerFileImporter.importKernelExits([item]).copies.first)
        let files = FileManager.default
        let tmp = files.temporaryDirectory.appendingPathComponent("lancement-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock {
            try? FileManager.default.removeItem(at: copy.tempURL)
            try? FileManager.default.removeItem(at: tmp)
        }
        XCTAssertTrue(KernelExitFile.holds(copy.tempURL))
        let exits = tmp.appendingPathComponent(KernelExitFile.folder.lastPathComponent, isDirectory: true)
        let current = exits.appendingPathComponent(copy.tempURL.deletingLastPathComponent().lastPathComponent, isDirectory: true)
        let earlier = exits.appendingPathComponent("lancement-precedent", isDirectory: true)
        for folder in [current, earlier] {
            try files.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data("secret".utf8).write(to: folder.appendingPathComponent("contrat.pdf"))
        }

        TemporaryMediaSweeper.sweep(in: tmp)

        XCTAssertFalse(files.fileExists(atPath: earlier.path))
        XCTAssertTrue(files.fileExists(atPath: current.appendingPathComponent("contrat.pdf").path))
    }

    /// #23823 — la vignette déchiffrée du manifeste voyage avec la copie : la zone d'envoi montre l'image.
    func test_kernelExit_carriesItsThumbnail_andItsArrival() throws {
        let thumbnail = Data([0xFF, 0xD8, 0xFF])
        let item = KernelPickedItem(data: Data("secret".utf8), name: "photo.jpg", mimeType: "image/jpeg",
                                    thumbnail: thumbnail, arrivalId: "arrivee-1")

        let report = ComposerFileImporter.importKernelExits([item])
        report.copies.forEach { copy in addTeardownBlock { try? FileManager.default.removeItem(at: copy.tempURL) } }

        let copy = try XCTUnwrap(report.copies.first)
        XCTAssertEqual(copy.thumbnail, thumbnail)
        XCTAssertEqual(FileImportRequest(urls: [], kernelExits: [item]).kernelArrivalIds, ["arrivee-1"])
    }

    /// #23823 — la pièce paraît dans la zone DÈS le choix, avec son image, et son pourcentage avance.
    func test_receive_started_showsTheTileWithItsImage_thenItsProgress() {
        var state = ConversationComposerState()

        state.receive(.started(KernelPickStart(id: "k1", name: "photo.jpg", mimeType: "image/jpeg", thumbnail: Self.jpeg())))
        state.receive(.progressed(id: "k1", fraction: 0.4))

        let prep = state.preparingAttachments.first
        XCTAssertEqual(state.preparingAttachments.map(\.id), ["k1"])
        XCTAssertEqual(prep?.kind, .image)
        XCTAssertNotNil(prep?.thumbnail, "la tuile de la zone n'a pas son image")
        XCTAssertEqual(prep?.progress, 0.4)
    }

    /// La pièce livrée part à l'import, sa tuile reste jusqu'à ce que la copie la remplace : aucun clignement.
    func test_receive_delivered_queuesTheImport_andKeepsTheTileUntilItsCopyLands() throws {
        var state = ConversationComposerState()
        state.receive(.started(KernelPickStart(id: "k1", name: "a.pdf", mimeType: "application/pdf", thumbnail: nil)))

        state.receive(.delivered(id: "k1", KernelPickedItem(data: Data("x".utf8), name: "a.pdf", mimeType: "application/pdf")))

        let request = state.pendingFileImports.first
        XCTAssertEqual(request?.kernelArrivalIds, ["k1"])
        XCTAssertEqual(state.preparingAttachments.map(\.id), ["k1"])

        state.settleKernelArrivals(of: try XCTUnwrap(request))
        XCTAssertTrue(state.preparingAttachments.isEmpty)
    }

    /// Retirée de la zone (✕) pendant que sa copie s'écrit : la copie n'est plus attendue.
    func test_awaitsKernelArrivals_tileWithdrawnDuringTheCopy_isNoLongerAwaited() throws {
        var state = ConversationComposerState()
        state.receive(.started(KernelPickStart(id: "k1", name: "a.pdf", mimeType: "application/pdf", thumbnail: nil)))
        state.receive(.delivered(id: "k1", KernelPickedItem(data: Data("x".utf8), name: "a.pdf", mimeType: "application/pdf")))
        let request = try XCTUnwrap(state.pendingFileImports.first)
        XCTAssertTrue(state.awaitsKernelArrivals(of: request))

        _ = state.detach(["k1"])

        XCTAssertFalse(state.awaitsKernelArrivals(of: request))
        XCTAssertTrue(state.awaitsKernelArrivals(of: FileImportRequest(urls: [])), "un import ordinaire est toujours attendu")
    }

    /// Retirée de la zone pendant sa lecture (✕), en échec, ou quittée avec le Kernel : la pièce n'arrive pas.
    func test_receive_cancelledFailedOrLeft_nothingArrives() {
        var state = ConversationComposerState()
        state.receive(.started(KernelPickStart(id: "k1", name: "a.pdf", mimeType: "application/pdf", thumbnail: nil)))
        state.receive(.started(KernelPickStart(id: "k2", name: "b.pdf", mimeType: "application/pdf", thumbnail: nil)))
        state.receive(.started(KernelPickStart(id: "k3", name: "c.pdf", mimeType: "application/pdf", thumbnail: nil)))
        _ = state.detach(["k1"])

        state.receive(.delivered(id: "k1", KernelPickedItem(data: Data("x".utf8), name: "a.pdf", mimeType: "application/pdf")))
        state.receive(.failed(id: "k2"))
        state.receive(.left(id: "k3"))

        XCTAssertTrue(state.pendingFileImports.isEmpty)
        XCTAssertTrue(state.preparingAttachments.isEmpty)
    }

    // MARK: - L'ordre des coches (#22931)

    private static func announced(_ ids: String...) -> ConversationComposerState {
        var state = ConversationComposerState()
        ids.forEach { state.receive(.started(KernelPickStart(id: $0, name: $0, mimeType: "application/pdf", thumbnail: nil))) }
        return state
    }

    private static func delivered(_ id: String) -> KernelPickEvent {
        .delivered(id: id, KernelPickedItem(data: Data(id.utf8), name: id, mimeType: "application/pdf"))
    }

    private static func entered(_ state: ConversationComposerState) -> [String] { state.pendingFileImports.flatMap(\.kernelArrivalIds) }

    /// Deux pièces se lisent à la fois : la plus légère finit la première, et ne passe pas devant.
    func test_receive_deliveredOutOfOrder_entersInTheOrderOfTheTicks() {
        var state = Self.announced("k1", "k2", "k3")

        state.receive(Self.delivered("k2"))
        XCTAssertEqual(Self.entered(state), [], "la première cochée n'est pas encore lue")
        XCTAssertEqual(state.preparingAttachments.map(\.progress), [0, 1, 0])
        state.receive(Self.delivered("k1"))
        XCTAssertEqual(Self.entered(state), ["k1", "k2"])
        state.receive(Self.delivered("k3"))

        XCTAssertEqual(Self.entered(state), ["k1", "k2", "k3"])
        XCTAssertEqual(state.preparingAttachments.map(\.id), ["k1", "k2", "k3"], "les tuiles restent jusqu'à leurs copies")
    }

    /// Illisible, quittée ou retirée (✕) : la pièce attendue ne retient pas les suivantes.
    func test_receive_theAwaitedPieceNeverComes_theNextOnesEnter() {
        for end in [KernelPickEvent.failed(id: "k1"), .left(id: "k1")] {
            var state = Self.announced("k1", "k2")
            state.receive(Self.delivered("k2"))
            state.receive(end)
            XCTAssertEqual(Self.entered(state), ["k2"])
        }
        var state = Self.announced("k1", "k2")
        state.receive(Self.delivered("k2"))
        _ = state.detach(["k1"])
        state.receive(.progressed(id: "k1", fraction: 0.5))
        XCTAssertEqual(Self.entered(state), ["k2"], "la lecture d'une pièce retirée n'est plus attendue")
        state.receive(Self.delivered("k1"))
        XCTAssertEqual(Self.entered(state), ["k2"])
    }

    /// Retirée (✕) alors qu'elle attend son tour : elle n'entre pas.
    func test_receive_aPieceWithdrawnWhileWaitingItsTurn_neverEnters() {
        var state = Self.announced("k1", "k2")
        state.receive(Self.delivered("k2"))
        _ = state.detach(["k2"])
        state.receive(Self.delivered("k1"))
        XCTAssertEqual(Self.entered(state), ["k1"])
    }

    /// La copie admise dans la zone garde l'image du Kernel : la tuile ne retombe pas sur une icône.
    func test_appendFilePiece_kernelCopyWithAThumbnail_keepsItsImage() throws {
        var state = ConversationComposerState()
        let copy = ImportedFileCopy(tempURL: URL(fileURLWithPath: "/tmp/k.jpg"), fileName: "k.jpg", mimeType: "image/jpeg",
                                    fileSize: 3, isKernelExit: true, thumbnail: Self.jpeg())

        let id = state.appendFilePiece(copy)

        XCTAssertNotNil(state.pendingThumbnails[id])
    }

    private static func jpeg() -> Data? {
        UIGraphicsImageRenderer(size: CGSize(width: 4, height: 4)).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 4, height: 4))
        }.jpegData(compressionQuality: 0.8)
    }

    func test_kernelExit_beyondItsCeiling_isRefusedByName_andNotWritten() {
        let item = KernelPickedItem(data: Data(count: 1), name: "lourd.pdf", mimeType: "application/pdf")

        let report = ComposerFileImporter.importKernelExits([item], byteCount: { _ in 501 * 1024 * 1024 })

        XCTAssertTrue(report.copies.isEmpty)
        guard case .tooLarge(let name, _) = report.issues.first else { return XCTFail("refus attendu, reçu \(report.issues)") }
        XCTAssertEqual(name, "lourd.pdf")
    }

    // MARK: - Ce que reçoit l'hôte de l'onglet My Kernel (#22449, porté de l'espace Meeshy par #23117)

    private final class HostRecord {
        var files: [[URL]] = []
        var kernelEvents: [KernelPickEvent] = []
    }

    func test_spaceDelivery_handsFilesOnly_andNothingEmpty() {
        let record = HostRecord()
        let delivery = SourcesDelivery(onPick: { record.files.append($0) })

        delivery.files([])
        delivery.files([URL(fileURLWithPath: "/tmp/a.pdf")])

        XCTAssertEqual(record.files.map { $0.map(\.lastPathComponent) }, [["a.pdf"]])
    }

    /// Le mode que l'onglet My Kernel remet à `KernelRootView` : choisir un élément le
    /// remet EN MÉMOIRE à l'hôte, jamais comme fichier.
    func test_myKernelMode_picksInMemory_andNeverAsAFile() throws {
        let record = HostRecord()
        guard case .pick(let pick) = MyKernelPage.mode(onKernelPick: { record.kernelEvents.append($0) }) else {
            return XCTFail("l'onglet My Kernel n'est pas en mode choix")
        }

        pick(.delivered(id: "a", KernelPickedItem(data: Data("secret".utf8), name: "contrat.pdf", mimeType: "application/pdf")))

        guard case .delivered(_, let item) = record.kernelEvents.first else { return XCTFail("rien n'est arrivé à l'hôte") }
        XCTAssertEqual(item.name, "contrat.pdf")
        XCTAssertEqual(item.data, Data("secret".utf8))
        XCTAssertTrue(record.files.isEmpty, "un élément du Kernel est arrivé à l'hôte comme fichier")
    }

    /// Garde de SOURCE, réduite à la LIAISON : l'onglet My Kernel monte le mode testé ci-dessus — rien d'autre.
    func test_myKernelPage_bindsToTheInMemoryDelivery_neverToFiles() throws {
        let source = try String(
            contentsOf: URL(fileURLWithPath: #filePath)
                .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
                .deletingLastPathComponent()
                .appendingPathComponent("Meeshy/Features/Kernel/SourcesSheet.swift"),
            encoding: .utf8
        )
        let page = String(source[try XCTUnwrap(source.range(of: "struct MyKernelPage")).lowerBound...])
        XCTAssertTrue(page.contains("mode: MyKernelPage.mode(onKernelPick: onKernelPick)"))
        XCTAssertFalse(page.contains("onPick:"))
        XCTAssertFalse(page.contains("SourceFiles."))
        XCTAssertFalse(source.contains("case .kernel"), "l'espace Meeshy n'a plus de branche Kernel")
    }

    // MARK: - N4 : la pause finie rend le pavé

    func test_pauseOver_asksTheHostToReread_afterWaitingTheRemainingTime() async {
        let now = Date(timeIntervalSince1970: 1_000)
        var slept: [Duration] = []
        var elapsed = 0

        await KernelLockoutView.waitOut(now.addingTimeInterval(90), now: now, sleep: { slept.append($0) }, onElapsed: { elapsed += 1 })

        XCTAssertEqual(slept, [.seconds(90)])
        XCTAssertEqual(elapsed, 1)
    }

    func test_pauseLeftBeforeItsEnd_rereadsNothing() async {
        var elapsed = 0

        await KernelLockoutView.waitOut(Date().addingTimeInterval(90), sleep: { _ in throw CancellationError() }, onElapsed: { elapsed += 1 })

        XCTAssertEqual(elapsed, 0)
    }
}

/// #22449 N11 — un élément de la pellicule porte un nom lisible, jamais un UUID,
/// et deux éléments ne portent jamais le même nom, même choisis dans la même seconde.
@MainActor
final class KernelIncomingNameTests: XCTestCase {

    private let instant = ISO8601DateFormatter().date(from: "2026-12-07T15:33:12Z")!
    private let paris = TimeZone(identifier: "Europe/Paris")!

    func test_libraryPhoto_isNamedByKindAndInstant() {
        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "image/heic", fileExtension: "heic", at: instant, taken: [], timeZone: paris),
                       "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12.heic")
    }

    func test_aSecondSelection_inTheSameSecond_isNumbered_notRepeated() {
        let first = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [], timeZone: paris)
        let second = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [first], timeZone: paris)
        let third = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [first, second], timeZone: paris)

        XCTAssertEqual(second, "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12 (2).jpeg")
        XCTAssertEqual(third, "\(KernelIncomingName.photoWord) 2026-12-07 16.33.12 (3).jpeg")
    }

    func test_aVideo_doesNotTakeTheNumberOfAPhoto_ofTheSameInstant() {
        let photo = KernelIncomingName.libraryItem(mimeType: "image/jpeg", fileExtension: "jpeg", at: instant, taken: [], timeZone: paris)

        XCTAssertEqual(KernelIncomingName.libraryItem(mimeType: "video/quicktime", fileExtension: "mov", at: instant, taken: [photo], timeZone: paris),
                       "\(KernelIncomingName.videoWord) 2026-12-07 16.33.12.mov")
    }

    // MARK: - #26139 : un lot ne répète aucun nom

    func test_batch_tenPhotosOfTheSameInstant_haveTenNames_inTheChosenOrder() {
        let photos = (0..<10).map { KernelIncoming.fromGallery(Data([0xFF, 0xD8, 0xFF, UInt8($0)]), kind: .image, fileExtension: "jpg", at: instant) }

        let batch = KernelKeepBatch(items: photos, owner: nil)

        let first = photos[0].name
        let stem = (first as NSString).deletingPathExtension
        XCTAssertEqual(batch.items.map(\.name), [first] + (2...10).map { "\(stem) (\($0)).jpg" })
        XCTAssertEqual(batch.items.map(\.data), photos.map(\.data), "l'ordre du choix")
        XCTAssertEqual(batch.items.map(\.clientItemId), photos.map(\.clientItemId), "un nom ne change pas l'identité de l'élément")
    }

    func test_batch_presentedAgain_keepsTheNamesItAlreadyGave() {
        let photos = (0..<3).map { _ in KernelIncoming.fromGallery(Data([0xFF, 0xD8, 0xFF]), kind: .image, fileExtension: "jpg", at: instant) }
        let rest = Array(KernelKeepBatch(items: photos, owner: nil).items.dropFirst())

        XCTAssertEqual(KernelKeepBatch(items: rest, isRetry: true, owner: nil).items.map(\.name), rest.map(\.name))
    }

    func test_free_numbersBeforeTheExtension_andNeverCutsATimeInTwo() {
        XCTAssertEqual(KernelIncomingName.free("contrat.pdf", taken: []), "contrat.pdf")
        XCTAssertEqual(KernelIncomingName.free("contrat.pdf", taken: ["contrat.pdf"]), "contrat (2).pdf")
        XCTAssertEqual(KernelIncomingName.free("Document 2026-12-07 16.33.12", taken: ["Document 2026-12-07 16.33.12"]),
                       "Document 2026-12-07 16.33.12 (2)")
    }

    // MARK: - Un nom fabriqué par une app ne se montre pas

    private let technical = "compressed_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.mp4"

    func test_chosen_dropsTheNamesAnAppMadeUp_andKeepsTheOnesAPersonChose() {
        let uuid = "3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0"
        for (name, mime) in [(technical, "video/mp4"), ("\(uuid).jpg", "image/jpeg"), ("video-\(uuid.lowercased()).mov", "video/quicktime"),
                             ("\(uuid).pdf", "application/pdf"), ("6b2d833944d0c1e157d13f2c.mp4", "video/mp4"), ("", "image/png")] {
            XCTAssertNil(KernelIncomingName.chosen(name, mimeType: mime), name)
        }
        for (name, mime) in [("Vacances.mp4", "video/mp4"), ("IMG_0111.jpeg", "image/jpeg"), ("contrat-\(uuid).pdf", "application/pdf"),
                             ("20261225.jpg", "image/jpeg")] {
            XCTAssertEqual(KernelIncomingName.chosen(name, mimeType: mime), name)
        }
        XCTAssertEqual(KernelIncomingName.chosen("file_\(uuid)_plage.jpg", mimeType: "image/jpeg"), "plage.jpg", "le nom choisi que porte une copie")
    }

    func test_shownName_ofAnElementAlreadyKept_saysItsKindAndItsInstant() {
        let kept = KernelManifest(name: technical, mimeType: "video/mp4", plainSize: 1, addedAt: instant)
        XCTAssertEqual(kept.shownName, KernelIncomingName.libraryItem(mimeType: "video/mp4", fileExtension: "mp4", at: instant, taken: []))
        XCTAssertEqual(KernelManifest(name: "Vacances.mp4", mimeType: "video/mp4", plainSize: 1, addedAt: instant).shownName, "Vacances.mp4")
    }

    /// La vidéo d'une conversation, ou celle qui attend dans la zone de saisie : elle entre déjà sous un nom lisible.
    func test_keeping_neverSealsATechnicalName() {
        let readable = KernelIncomingName.libraryItem(mimeType: "video/mp4", fileExtension: "mp4", at: instant, taken: [])
        let fromMessage = KernelIncoming.fromConversation(Data([1]), kind: .video, declaredMimeType: "video/mp4", suggestedName: technical,
                                                          fileExtension: "mp4", source: .conversation, at: instant)
        let pending = KernelIncoming.fromLocalFile(
            Data([1]), file: KernelLocalFile(url: URL(fileURLWithPath: "/tmp/\(technical)"), name: technical, mimeType: "video/mp4"), at: instant)
        XCTAssertEqual(fromMessage.name, readable)
        XCTAssertEqual(pending.name, readable)
    }
}

/// **Choisir dans le Kernel et le voir partir** (#22931) : la sélection s'envoie d'un geste, et l'hôte montre sa zone.
@MainActor
final class KernelSendFromPanelTests: XCTestCase {

    @MainActor
    private final class Host {
        var events: [KernelPickEvent] = []
        var reveals = 0
        var sending: [Bool] = []
        var zone = ConversationComposerState()
        nonisolated deinit {}
    }

    private func opened() async throws -> KernelVaultModel {
        let model = try await KernelPhone(KernelGatewayDouble()).openKernel()
        for name in ["plage.jpg", "compressed_3A3871B0-3DB8-4C5D-A42A-24E6E49FC1D0.jpg", "chat.jpg"] {
            _ = await model.add(KernelIncoming(data: Data(name.utf8), name: name, mimeType: "image/jpeg", category: .image, source: nil))
        }
        return model
    }

    func test_sendingASelection_announcesEveryPiece_underAReadableName_andRevealsTheBarOnce() async throws {
        let model = try await opened()
        let host = Host()
        let names = try XCTUnwrap(model.entries[.image]).map(\.manifest.shownName)
        let screen = RenderedScreen(
            KernelHomeView(model: model, mode: .pick { host.events.append($0); host.zone.receive($0) }, onExit: {})
                .environment(\.composerPanelRevealBar) { host.reveals += 1 }
                .environment(\.composerPanelPageSends) { host.sending.append($0) },
            size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }

        XCTAssertTrue(screen.perform(action: KernelHomeCopy.select, on: names[0]), "\(screen.labels)")
        for name in names.dropFirst() { XCTAssertTrue(screen.activate(labeled: name)) }
        XCTAssertEqual(host.reveals, 0, "cocher ne bouge pas le panneau")
        XCTAssertEqual(host.sending, [true], "le Kernel porte l'envoi : le panneau retire le sien")
        XCTAssertTrue(screen.activate(labeled: ComposerAddPanelVerbLaw.Action.attach(count: 3).title))

        XCTAssertEqual(host.reveals, 1)
        XCTAssertEqual(host.sending, [true, false])
        let started = host.events.compactMap { event -> String? in
            guard case .started(let start) = event else { return nil }
            return start.name
        }
        XCTAssertEqual(started, names)
        for _ in 0..<100 where delivered(host).count < 3 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(entered(host), names, "l'ordre des coches")
        XCTAssertFalse(names.contains { $0.contains("compressed_") })
    }

    /// Les deux dernières sont déjà lues quand la première part se lire : elles l'attendent.
    func test_send_piecesReadyBeforeTheFirst_enterTheZoneInTheOrderOfTheTicks() async throws {
        let model = try await opened()
        let host = Host()
        let picked = try XCTUnwrap(model.entries[.image])
        let names = picked.map(\.manifest.shownName)
        let ready = Dictionary(uniqueKeysWithValues: picked.dropFirst().map { ($0.id, Data([1])) })

        await model.send(picked, decoded: ready) { host.events.append($0); host.zone.receive($0) }.value

        XCTAssertNotEqual(delivered(host), names, "la première est la dernière lue")
        XCTAssertEqual(Set(delivered(host)), Set(names))
        XCTAssertEqual(entered(host), names)
    }

    private func entered(_ host: Host) -> [String] { host.zone.pendingFileImports.flatMap(\.kernelExits).map(\.name) }

    private func delivered(_ host: Host) -> [String] {
        host.events.compactMap { event in
            guard case .delivered(_, let item) = event else { return nil }
            return item.name
        }
    }
}
