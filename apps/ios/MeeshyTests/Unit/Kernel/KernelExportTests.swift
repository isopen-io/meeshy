import AVFoundation
import SwiftUI
import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// #22774 — exporter depuis le Kernel par la feuille de Meeshy, sans laisser de copie, et dire d'un document ou d'un son ce qu'il est.
@MainActor
final class KernelExportTests: XCTestCase {

    private func kept(_ data: Data, name: String, mimeType: String, category: KernelCategory) async throws -> (KernelPhone, KernelVaultModel, KernelEntry) {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        _ = await model.add(KernelIncoming(data: data, name: name, mimeType: mimeType, category: category, source: nil))
        return (phone, model, try XCTUnwrap(model.entries[category]?.first))
    }

    private func files() throws -> Set<String> {
        Set(try FileManager.default.contentsOfDirectory(atPath: FileManager.default.temporaryDirectory.path))
    }

    private func exportRun() throws -> KernelExportRun {
        let home = FileManager.default.temporaryDirectory.appendingPathComponent("export-\(UUID().uuidString)", isDirectory: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: home) }
        return try KernelExportRun(home: { home })
    }

    func test_export_handsItsPiecesUnderTheirOwnName() async throws {
        let plain = Data("le contrat".utf8)
        let (_, model, entry) = try await kept(plain, name: "contrat.txt", mimeType: "text/plain", category: .document)
        let run = try exportRun()
        let pieces = try await KernelExport([entry, entry], from: model).write(into: run)
        XCTAssertEqual(pieces.count, 2)
        for piece in pieces {
            let url = try XCTUnwrap(piece.fileURL)
            XCTAssertEqual(url.lastPathComponent, "contrat.txt")
            XCTAssertEqual(piece.mimeType, "text/plain")
            XCTAssertEqual(try Data(contentsOf: url), plain)
        }
        XCTAssertNotEqual(pieces[0].fileURL, pieces[1].fileURL, "deux pièces du même nom ne s'écrasent pas")
    }

    /// Le Kernel quitté entre-temps ne livre plus rien.
    func test_onceTheKernelIsLeft_theExportGivesNothing() async throws {
        let (_, model, entry) = try await kept(Data("secret".utf8), name: "s.txt", mimeType: "text/plain", category: .document)
        let run = try exportRun()
        await model.leave().value
        do {
            _ = try await KernelExport([entry], from: model).write(into: run)
            XCTFail("rien ne doit sortir")
        } catch {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: run.folder.path))
    }

    /// La feuille fermée n'efface pas ce que la galerie lit encore.
    func test_copies_leaveWithTheLastThingThatHoldsThem() async throws {
        let run = try exportRun()
        let url = try await run.write(Data("a".utf8), named: "a.jpg")
        run.hold(.saving)
        run.release(.sheet)
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
        run.release(.saving)
        XCTAssertFalse(FileManager.default.fileExists(atPath: run.folder.path))
    }

    func test_oneExportEnding_leavesTheOtherAlone() async throws {
        let first = try exportRun(), second = try exportRun()
        _ = try await first.write(Data("a".utf8), named: "a.jpg")
        let url = try await second.write(Data("b".utf8), named: "b.jpg")
        first.erase()
        XCTAssertTrue(FileManager.default.fileExists(atPath: url.path))
    }

    func test_erased_anExportWritesNothingMore() async throws {
        let run = try exportRun()
        run.erase()
        do {
            _ = try await run.write(Data("a".utf8), named: "a.jpg")
            XCTFail("rien ne doit s'écrire")
        } catch {}
        XCTAssertFalse(FileManager.default.fileExists(atPath: run.folder.path))
    }

    /// Quitté sans rien fermer, un export emporte ses copies.
    func test_forgotten_anExportTakesItsCopiesAway() async throws {
        var run: KernelExportRun? = try exportRun()
        let folder = try XCTUnwrap(run?.folder)
        _ = try await run?.write(Data("a".utf8), named: "a.jpg")
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.path))
        run = nil
        XCTAssertFalse(FileManager.default.fileExists(atPath: folder.path))
    }

    func test_aName_neverLeavesItsFolder() {
        XCTAssertEqual(KernelExportRun.fileName("../../a.txt"), "a.txt")
        for name in ["", ".", "..", "/"] { XCTAssertEqual(KernelExportRun.fileName(name), "Meeshy") }
    }

    private func sheet(_ mimeTypes: [String]) -> ShareSheetViewModel {
        let media = mimeTypes.enumerated().map { index, type in
            ShareIncomingMedia(id: "\(index)", mimeType: type, bytes: 3, fileURL: URL(fileURLWithPath: "/tmp/\(index)"))
        }
        return ShareSheetViewModel(subject: .incoming(ShareIncoming(media: media, text: nil)))
    }

    private func offers(_ action: ShareAction, _ sheet: ShareSheetViewModel, _ actions: ShareSheetHostActions) -> Bool {
        ShareSheetView(model: sheet, actions: actions, onDismiss: {}).toolActions(sheet.plan).contains(action)
    }

    /// « Enregistrer » n'est offert que si tout peut aller dans la galerie, et revient quand le document est retiré.
    func test_savingToTheGallery_isOfferedForPhotosAndVideosOnly() {
        let actions = ShareSheetHostActions(onSave: {})
        XCTAssertTrue(offers(.save, sheet(["image/jpeg", "video/mp4"]), actions))
        let mixed = sheet(["image/jpeg", "application/pdf"])
        XCTAssertFalse(offers(.save, mixed, actions))
        mixed.removeIncoming("1")
        XCTAssertTrue(offers(.save, mixed, actions))
    }

    /// Un document sort de Meeshy par « Partager » : la feuille le montre dès que l'hôte sait le remettre.
    func test_theSheet_offersToShareADocumentOutsideMeeshy() {
        XCTAssertTrue(offers(.shareOut, sheet(["application/pdf"]), ShareSheetHostActions(onShareOut: { [] })))
        XCTAssertFalse(offers(.shareOut, sheet(["application/pdf"]), ShareSheetHostActions()))
    }

    func test_aPieceTakenOffTheSheet_doesNotLeave() {
        let sheet = sheet(["image/jpeg", "image/png"])
        sheet.removeIncoming("0")
        XCTAssertEqual(KernelExport.remaining(in: sheet).map(\.id), ["1"])
    }

    // MARK: - #22775 — les actions de la visionneuse

    /// Ce que la visionneuse a déjà ouvert part sans être relu.
    func test_exportFromTheViewer_doesNotReadTheContentAgain() async throws {
        let plain = Data("déjà lu".utf8)
        let (phone, model, entry) = try await kept(plain, name: "a.txt", mimeType: "text/plain", category: .document)
        phone.gateway.forgetTape()
        let run = try exportRun()
        let pieces = try await KernelExport([entry], from: model, data: plain).write(into: run)
        XCTAssertEqual(try pieces.map { try Data(contentsOf: try XCTUnwrap($0.fileURL)) }, [plain])
        XCTAssertEqual(phone.gateway.tape, [])
    }

    func test_deletingFromTheViewer_saysWhetherTheItemIsGone() async throws {
        let (_, model, entry) = try await kept(Data("x".utf8), name: "x.txt", mimeType: "text/plain", category: .document)
        let gone = await model.deletes(entry)
        XCTAssertTrue(gone)
        XCTAssertFalse(model.entries[.document]?.contains { $0.id == entry.id } ?? false)
        await model.leave().value
        let refused = await model.deletes(entry)
        XCTAssertFalse(refused, "Kernel fermé : rien n'est supprimé, et on le sait")
    }

    func test_viewer_offersItsActions_onlyWhenManaging() async throws {
        let (_, model, entry) = try await kept(Data("x".utf8), name: "x.txt", mimeType: "text/plain", category: .document)
        for sends in [false, true] {
            let screen = RenderedScreen(KernelViewerView(model: model, entry: entry, onSend: sends ? { _ in } : nil),
                                        size: CGSize(width: 402, height: 874))
            XCTAssertEqual(screen.frame(labeled: KernelExportCopy.export) != nil, !sends)
            XCTAssertEqual(screen.frame(labeled: KernelHomeCopy.delete) != nil, !sends)
            screen.dismount()
        }
    }

    /// #26949 — refusé, ou tu par une passerelle plus ancienne : le geste n'existe pas, le reste demeure.
    func test_viewer_withoutTheExportRight_keepsOnlyDelete() async throws {
        for right in [false, nil] {
            let (phone, model, entry) = try await kept(Data("x".utf8), name: "x.txt", mimeType: "text/plain", category: .document)
            XCTAssertTrue(model.allowsExport)
            phone.gateway.serveExport(right)
            await model.refresh()
            XCTAssertFalse(model.allowsExport)
            let screen = RenderedScreen(KernelViewerView(model: model, entry: entry), size: CGSize(width: 402, height: 874))
            XCTAssertNil(screen.frame(labeled: KernelExportCopy.export))
            XCTAssertNotNil(screen.frame(labeled: KernelHomeCopy.delete))
            screen.dismount()
        }
    }

    func test_selectionBar_withoutTheExportRight_keepsOnlyDelete() {
        let screen = RenderedScreen(KernelSelectionBar(count: 2, sends: false, onCancel: {}, onSend: {}, onDelete: {}),
                                    size: CGSize(width: 402, height: 200))
        XCTAssertNil(screen.frame(labeled: KernelExportCopy.export))
        XCTAssertNotNil(screen.frame(labeled: KernelHomeCopy.delete))
        screen.dismount()
    }

    // MARK: - #22775 — la liste d'un zip

    func test_zip_listsItsFiles_inOrder_withoutItsFolders() throws {
        let zip = Self.zip(["photos/", "photos/plage.jpg", "contrat.pdf", "__MACOSX/photos/._plage.jpg"])
        let listing = try XCTUnwrap(KernelZipListing(zip))
        XCTAssertEqual(listing.names, ["photos/plage.jpg", "contrat.pdf"])
        XCTAssertFalse(listing.isCut)
        XCTAssertEqual(KernelZipListing((Data([1, 2, 3]) + zip).dropFirst(3)), listing, "une tranche se lit comme le tout")
        XCTAssertEqual(KernelZipListing(Self.zip(["contrat.pdf"], comment: "fait par un vieux logiciel"))?.names, ["contrat.pdf"])
        XCTAssertEqual(KernelZipListing(Self.zip([]))?.names, [])
    }

    func test_zip64_listsItsFiles() {
        XCTAssertEqual(KernelZipListing(Self.zip(["a.txt", "b.txt"], isLarge: true))?.names, ["a.txt", "b.txt"])
    }

    /// Un nom ne ment pas sur ce qu'il est, et ne remonte nulle part.
    func test_zip_hostileNames_areShownPlainly() {
        let names = ["../../etc/passwd", "/absolu.txt", "C:\\Temp\\x.txt", "photo\u{202E}gpj.exe", "deux\nlignes.txt", "../..", String(repeating: "n", count: 60_000)]
        let shown = KernelZipListing(Self.zip(names))?.names ?? []
        XCTAssertEqual(shown.dropLast(), ["etc/passwd", "absolu.txt", "C:/Temp/x.txt", "photogpj.exe", "deuxlignes.txt"])
        XCTAssertLessThanOrEqual(shown.last?.count ?? .max, 255)
        XCTAssertEqual(KernelZipListing(Self.zip(encoded: [Data([0x82, 0x74, 0x82]) + Data(".txt".utf8)]))?.names, ["été.txt"], "un vieux zip de Windows")
    }

    func test_zip_tooManyFiles_theListStops_andSaysSo() throws {
        let many = try XCTUnwrap(KernelZipListing(Self.zip((0..<800).map { "\($0).txt" })))
        XCTAssertEqual(many.names.count, KernelZipListing.limit)
        XCTAssertTrue(many.isCut)
        let folders = try XCTUnwrap(KernelZipListing(Self.zip((0..<6_000).map { "\($0)/" })))
        XCTAssertEqual(folders.names, [])
        XCTAssertTrue(folders.isCut)
        XCTAssertEqual(KernelZipListing(Self.zip(["a.txt", "b.txt"], announced: 1))?.isCut, true, "il en cache un")
    }

    func test_zip_malformed_hasNoList() {
        let zip = Self.zip(["contrat.pdf"])
        for length in 0..<zip.count { XCTAssertNil(KernelZipListing(zip.prefix(length)), "coupé à \(length)") }
        XCTAssertNil(KernelZipListing(Data("pas un zip".utf8) + Data(count: 70_000)))
        XCTAssertNil(KernelZipListing(Self.zip(["a.txt"], announced: 9)), "il en annonce trop")
        for start in [UInt64(1), 4_000, 0xFFFF_FFFF, .max] {
            XCTAssertNil(KernelZipListing(Self.zip(["a.txt"], start: start)), "début \(start)")
            XCTAssertNil(KernelZipListing(Self.zip(["a.txt"], start: start, isLarge: true)), "début zip64 \(start)")
        }
        XCTAssertNil(KernelZipListing(Self.zip(["a.txt"], announced: .max, isLarge: true)))
    }

    func test_viewer_aZip_showsItsNames_andWritesNothing() throws {
        let before = try files()
        let unreadable = String(localized: "kernel.viewer.noPreview", defaultValue: "Aperçu indisponible pour ce type de fichier")
        let foldersOnly = Self.zip((0..<6_000).map { "\($0)/" })
        for (data, said) in [(Self.zip(["photos/plage.jpg", "contrat.pdf"]), "contrat.pdf"), (Self.zip([]), KernelViewerCopy.emptyZip),
                             (Data("abîmé".utf8), unreadable), (foldersOnly, unreadable)] {
            let manifest = KernelManifest(name: "voyage.zip", mimeType: "application/zip", plainSize: data.count)
            let screen = RenderedScreen(KernelContentView(data: data, manifest: manifest))
            defer { screen.dismount() }
            XCTAssertTrue(screen.says(said), "\(said) — \(screen.labels)")
            XCTAssertEqual(screen.says(unreadable), said == unreadable)
        }
        XCTAssertEqual(try files().subtracting(before).filter { $0.contains("plage") || $0.contains("contrat") }, [])
    }

    private static func zip(_ names: [String], comment: String = "", announced: UInt64? = nil, start: UInt64? = nil, isLarge: Bool = false) -> Data {
        zip(encoded: names.map { Data($0.utf8) }, comment: comment, announced: announced, start: start, isLarge: isLarge)
    }

    /// Un zip écrit à la main : son répertoire et sa fin. `announced` et `start` le font mentir.
    private static func zip(encoded names: [Data], comment: String = "", announced: UInt64? = nil, start: UInt64? = nil, isLarge: Bool = false) -> Data {
        var file = Data("contenu".utf8)
        func put<T: FixedWidthInteger>(_ value: T, thenZeros zeros: Int = 0) {
            withUnsafeBytes(of: value.littleEndian) { file.append(contentsOf: $0) }
            file.append(Data(count: zeros))
        }
        let begin = start ?? UInt64(file.count), count = announced ?? UInt64(names.count)
        for name in names {
            put(UInt32(0x0201_4B50), thenZeros: 24)
            put(UInt16(name.count), thenZeros: 16)
            file.append(name)
        }
        if isLarge {
            let record = UInt64(file.count)
            put(UInt32(0x0606_4B50), thenZeros: 28)
            put(count, thenZeros: 8)
            put(begin)
            put(UInt32(0x0706_4B50), thenZeros: 4)
            put(record, thenZeros: 4)
        }
        put(UInt32(0x0605_4B50), thenZeros: 6)
        put(isLarge ? UInt16.max : UInt16(truncatingIfNeeded: count), thenZeros: 4)
        put(isLarge ? UInt32.max : UInt32(truncatingIfNeeded: begin))
        put(UInt16(comment.utf8.count))
        file.append(Data(comment.utf8))
        return file
    }

    func test_aLine_saysTheTypeTheDurationAndTheSize() {
        let pdf = KernelManifest(name: "Contrat.pdf", mimeType: "application/pdf", plainSize: 2_048)
        XCTAssertEqual(KernelEntryDetail.text(pdf), "PDF · \(MediaFormat.bytes(2_048))")
        let unnamed = KernelManifest(name: "Contrat", mimeType: "application/pdf", plainSize: 2_048)
        XCTAssertEqual(KernelEntryDetail.type(of: unnamed), "PDF")
        let song = KernelManifest(name: "refrain.m4a", mimeType: "audio/mp4", plainSize: 2_048, durationMs: 65_000)
        XCTAssertEqual(KernelEntryDetail.text(song), "M4A · \(MediaFormat.duration(Double(65))) · \(MediaFormat.bytes(2_048))")
    }

    // MARK: - La durée d'un son

    func test_aSoundEntersWithItsDuration() async throws {
        let manifest = await KernelIncoming(data: Self.oneSecondOfSound(), name: "note.wav", mimeType: "audio/wav", category: .audio, source: nil).manifest()
        XCTAssertEqual(Double(try XCTUnwrap(manifest.durationMs)), 1_000, accuracy: 100)
        let notASound = await KernelVideoPoster.soundDurationMs(from: Self.oneSecondOfSound(), mimeType: "application/pdf")
        XCTAssertNil(notASound)
    }

    func test_openingAnOldSound_readsItsDuration_inMemoryOnly() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        let row = KernelItemRow(id: "ancien", clientItemId: "c", category: .audio, cipherSize: 1, partCount: 1, encryptedManifest: "", wrappedDek: "",
                                createdAt: Date())
        let entry = KernelEntry(id: "ancien", row: row, manifest: KernelManifest(name: "note.wav", mimeType: "audio/wav", plainSize: 1))
        model.setEntries([entry], for: .audio)
        phone.gateway.forgetTape()

        await model.readMissing(of: entry, from: Self.oneSecondOfSound())

        XCTAssertNotNil(model.entries[.audio]?.first?.manifest.durationMs)
        XCTAssertEqual(phone.gateway.tape, [], "rien ne part vers la passerelle")
    }

    // MARK: - Un son se lit depuis sa ligne

    func test_aSoundLine_offersToPlay_exceptWhileSelecting_andADocumentNever() async throws {
        let play = MeeshyMediaTransferWords.name(of: .play(caption: nil, isPlaying: false))
        let sound = try await kept(Self.oneSecondOfSound(), name: "note.wav", mimeType: "audio/wav", category: .audio)
        let text = try await kept(Data("x".utf8), name: "x.txt", mimeType: "text/plain", category: .document)
        var selecting = KernelSelection()
        selecting.begin(with: sound.2.id)
        for (item, selection, offered) in [(sound, KernelSelection(), true), (sound, selecting, false), (text, KernelSelection(), false)] {
            let screen = list(item.1, item.2, selection)
            XCTAssertTrue(screen.says(item.2.manifest.name))
            XCTAssertEqual(screen.frame(labeled: play) != nil, offered)
            screen.dismount()
        }
    }

    func test_playingASoundFromItsLine_readsItOnce_andWritesNoFile() async throws {
        let (phone, model, entry) = try await kept(Self.oneSecondOfSound(), name: "note.wav", mimeType: "audio/wav", category: .audio)
        let before = try files()
        phone.gateway.forgetTape()
        let screen = list(model, entry, KernelSelection())
        defer { screen.dismount() }

        XCTAssertTrue(screen.activate(labeled: MeeshyMediaTransferWords.name(of: .play(caption: nil, isPlaying: false))))
        try await Task.sleep(for: .milliseconds(400))

        XCTAssertEqual(phone.gateway.tape.filter { $0.contains("/parts/") }, ["GET /me/kernel/items/\(entry.id)/parts/0"])
        XCTAssertEqual(try files().subtracting(before).filter { $0.contains("note") || $0.contains("wav") }, [], "aucun clair sur le disque")
        let plays = await KernelKeptVoice().load(Self.oneSecondOfSound(), mimeType: "audio/wav")
        XCTAssertTrue(plays, "ces octets se jouent sans fichier")
    }

    /// Dans le panneau, la liste est posée sur du verre : elle ne pose aucun fond opaque.
    func test_theList_letsWhatIsBehindShow() async throws {
        let (_, model, entry) = try await kept(Data("x".utf8), name: "x.txt", mimeType: "text/plain", category: .document)
        let screen = RenderedScreen(KernelEntryList(model: model, entries: [entry], selection: KernelSelection(), onTouch: { _ in }, onHold: { _ in })
            .background(Color(red: 1, green: 0, blue: 0)), size: CGSize(width: 402, height: 400))
        defer { screen.dismount() }
        let line = try XCTUnwrap(screen.frame(labeledPrefix: entry.manifest.name))
        let image = try XCTUnwrap(screen.snapshotPNG().flatMap(UIImage.init(data:))?.cgImage)
        let scale = CGFloat(image.width) / 402
        for point in [CGPoint(x: 390, y: line.midY), CGPoint(x: 201, y: 380)] {
            var rgba = [UInt8](repeating: 0, count: 4)
            let pixel = try XCTUnwrap(image.cropping(to: CGRect(x: point.x * scale, y: point.y * scale, width: 1, height: 1)))
            let context = try XCTUnwrap(CGContext(data: &rgba, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
                                                  space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
            context.draw(pixel, in: CGRect(x: 0, y: 0, width: 1, height: 1))
            XCTAssertGreaterThan(rgba[0], 200, "\(point)")
            XCTAssertLessThan(rgba[1], 60, "un fond opaque cache le verre en \(point)")
        }
    }

    /// Un son ouvert a le lecteur du kit et sa durée, jamais le lecteur vidéo du système sur fond noir.
    func test_viewer_aSound_playsInTheKitPlayer_andWritesNothing() async throws {
        let before = try files()
        let play = MeeshyWavePlayerWords.toggleLabel(label: "note.wav", isPlaying: false, locale: .current)
        for (data, mimeType, isSound) in [(Self.oneSecondOfSound(), "audio/wav", true), (try Self.oneSecondOfOpus(), "audio/ogg", true),
                                          (Data("abîmé".utf8), "audio/wav", false)] {
            let screen = RenderedScreen(KernelContentView(data: data, manifest: KernelManifest(name: "note.wav", mimeType: mimeType, plainSize: data.count)))
            defer { screen.dismount() }
            for _ in 0..<100 where screen.says(KernelViewerCopy.failed) == isSound { try await Task.sleep(for: .milliseconds(20)) }
            XCTAssertEqual(screen.frame(labeled: play) != nil, isSound, "\(mimeType) \(screen.labels)")
            XCTAssertEqual(screen.says(KernelViewerCopy.failed), !isSound, mimeType)
        }
        XCTAssertEqual(try files().subtracting(before).filter { $0.contains("note") || $0.contains("wav") }, [])
    }

    /// Un vocal WhatsApp (Ogg/Opus) : le lecteur simple le refuse, il se joue, avance et se rejoue quand même.
    func test_anOggVoice_playsToItsEnd_andAgain() async throws {
        let opus = try Self.oneSecondOfOpus()
        XCTAssertNotEqual(try? AVAudioPlayer(data: opus).prepareToPlay(), true, "sans ce refus, le témoin ne prouve rien")
        let voice = KernelKeptVoice()
        let loads = await voice.load(opus, mimeType: "audio/ogg")
        XCTAssertTrue(loads)
        XCTAssertEqual(voice.duration, 1, accuracy: 0.25)
        for _ in 0..<2 {
            voice.play()
            XCTAssertTrue(voice.isPlaying)
            for _ in 0..<100 where voice.isPlaying { try await Task.sleep(for: .milliseconds(100)) }
            XCTAssertFalse(voice.isPlaying)
            XCTAssertEqual(voice.progress, 1)
        }
        voice.unload()
        XCTAssertFalse(voice.isLoaded)
        let broken = await voice.load(Data("abîmé".utf8), mimeType: "audio/ogg")
        XCTAssertFalse(broken)
    }

    /// Le Kernel quitté pendant que le son se prépare : il ne se pose plus, donc ne sonne jamais.
    func test_aVoiceLeftWhileItLoads_neverPlays() async throws {
        let opus = try Self.oneSecondOfOpus()
        let voice = KernelKeptVoice()
        let loading = Task { await voice.load(opus, mimeType: "audio/ogg") }
        await Task.yield()
        voice.unload()
        let loads = await loading.value
        XCTAssertFalse(loads)
        XCTAssertFalse(voice.isLoaded)
        let again = await voice.load(opus, mimeType: "audio/ogg")
        XCTAssertTrue(again, "un nouveau toucher le recharge")
        voice.unload()
    }

    /// La feuille du vocal fermée pendant le téléchargement : la lecture s'arrête là.
    func test_keptVoiceView_closedWhileItReads_stopsReading() async throws {
        let ended = Ended()
        let screen = RenderedScreen(KernelKeptVoiceView(pieces: [KernelKeptPiece(mimeType: "audio/wav")], bytes: { _, _ in
            do { try await Task.sleep(for: .seconds(30)) } catch { ended.cancelled = true; throw error }
            return Data()
        }, rank: 0, languages: []), size: CGSize(width: 402, height: 400))
        XCTAssertTrue(screen.activate(labeled: MeeshyWavePlayerWords.toggleLabel(label: KernelKeptCopy.kind("audio"), isPlaying: false, locale: .current)))
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertFalse(ended.cancelled)
        screen.dismount()
        for _ in 0..<100 where !ended.cancelled { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(ended.cancelled)
    }

    @MainActor private final class Ended {
        var cancelled = false
        nonisolated deinit {}
    }

    private func list(_ model: KernelVaultModel, _ entry: KernelEntry, _ selection: KernelSelection) -> RenderedScreen {
        RenderedScreen(KernelEntryList(model: model, entries: [entry], selection: selection, onTouch: { _ in }, onHold: { _ in }),
                       size: CGSize(width: 402, height: 400))
    }

    // MARK: - La barre de la sélection

    func test_selectionBar_managing_offersToExport_sendingDoesNot() {
        for sends in [false, true] {
            let screen = RenderedScreen(KernelSelectionBar(count: 2, sends: sends, onCancel: {}, onSend: {}, onDelete: {}, onExport: {}),
                                        size: CGSize(width: 402, height: 200))
            XCTAssertEqual(screen.frame(labeled: KernelExportCopy.export) != nil, !sends)
            screen.dismount()
        }
    }

    /// À la largeur d'un iPhone, la phrase entière : le nombre seul ne dit pas ce qu'il compte.
    func test_selectionBar_managing_saysThePhrase_onAnIPhone() throws {
        for count in [1, 12, 120] {
            let screen = RenderedScreen(KernelSelectionBar(count: count, sends: false, onCancel: {}, onSend: {}, onDelete: {}, onExport: {}),
                                        size: CGSize(width: 375, height: 200))
            defer { screen.dismount() }
            let said = try XCTUnwrap(screen.frame(labeled: KernelHomeCopy.selected(count)), "\(screen.labels)")
            let phrase = (KernelHomeCopy.selected(count) as NSString).size(withAttributes: [.font: UIFont.preferredFont(forTextStyle: .caption1)])
            XCTAssertGreaterThan(said.width, phrase.width * 0.95)
            XCTAssertNotNil(screen.frame(labeled: KernelHomeCopy.delete))
        }
    }

    /// Le compte tient sur UNE ligne à côté des trois boutons : jamais « sélec-tionnés » coupé sur trois lignes.
    func test_selectionBar_managing_saysTheCountOnOneLine() throws {
        for count in [1, 3, 128] {
            let screen = RenderedScreen(KernelSelectionBar(count: count, sends: false, onCancel: {}, onSend: {}, onDelete: {}, onExport: {}),
                                        size: CGSize(width: 402, height: 200))
            let said = try XCTUnwrap(screen.frame(labeled: KernelHomeCopy.selected(count)), "\(screen.labels)")
            XCTAssertLessThan(said.height, 30, "\(count)")
            screen.dismount()
        }
    }

    /// Une seconde de son en Ogg/Opus.
    private static func oneSecondOfOpus() throws -> Data {
        try XCTUnwrap(Data(base64Encoded: """
        T2dnUwACAAAAAAAAAABRi/SwAAAAAOeimD8BE09wdXNIZWFkAQE4AYC7AAAAAABPZ2dTAAAAAAAAAAAAAFGL9LABAAAAeJTCXQE+T3B1c1RhZ3MNAAAATGF2ZjYzLjE2LjEwMAEAAAAd
        AAAAZW5jb2Rlcj1MYXZjNjMuMjQuMTAwIGxpYm9wdXNPZ2dTAACAuwAAAAAAAFGL9LACAAAAbAlQSTINFg8PDxIQEw0REA0QEBEOFQ0QDg8ODhAPDA4ODg0NDgsNDg0OCwsODBALDQ0O
        DgsODQiDbYLQHP3qSf4BP8AIpxqlq/ryRdNu5zt1esUQ7swv0LzgCKEvEOSEYb9hM1x9hGx8CKE40HcyqlxL7V1flQrwCKE40Hcyql5SjyBgjm+QCKFMwD3q5pmNDiIWsloMXqcQCKE4
        0Hcyqla+uSRlyWhfIAig30jG6dz5l3tGJ86GfuWaZJgIoTjQdzKqVz3+ccwGCKE40Hcyql6USXXiIrS7E4AIoUgDRtVSc2HLULufowmECKE40HcyqlabbpH6OwihONB3Mqpb8L4gRxL3
        hbAIoS8Q5F37iI0CxkrvNdTOCKE40Hcyql5YTBMq2ToRjoAIoUgDRtVSfcnuNh18sAihOM78BkY9tnHDO1/WKw2+Fo6tgAihONB3MqpeUskrtuMIoS8Q5F37iIz2o0qGeYY4CKE40Hcy
        ql6P9uRoAYAIoUgDRtVSfcniGjIRIYAIoS8Q5KP4gsEPHMeO1wihSANG1VJ9bEVxZ0zYCKLxiPcY6RGQ7ccFAUMz7AiigS78AjMYNsU5915+4Aiii4Sx5bMg7W3pgAiii4SxuwKQhrMD
        dQVRCKKLhLHic1JO4SN2m7oIoouEseWzIO1uZoKp8AiigS78AjMYNsU58qAIOpRFnjEwX+xtncEeCDquAmrKin92VcEAbIAIO2S1njE4n7OU7Qg6lEWeMTBiVh72c7AIOpRFni8xbbP3
        KjmGgAg6lEWeLxulT1V4M60IOpEGop5LmBKbG6G+nwg6lEWeMTie3GhjCDqURZ4xMEbNwvMIOpRFni8xbbfQgum9gAg6lEWeLxuNHDzv8Qg6kQainnddOTvZ5qELXWAIOpRFnjE4n7OU
        7Qg6lEWeMTC+DlwsBCoIOpRFni8xcsVDWcbICDqURZ4vHHXwiy9HtYAIOpEGop5L6oqrNNpt0Ag6lEWeMTBV34LwCDqURZ4xMMK5htxZp8AIOpRFni8xR0/axq24T2dnUwAEuLwAAAAA
        AABRi/SwAwAAAAqqZcwBDwgGOn5CN68Eqrxayw2WIA==
        """, options: .ignoreUnknownCharacters))
    }

    /// Un WAV d'une seconde : 8 000 échantillons de 8 bits, un canal.
    private static func oneSecondOfSound() -> Data {
        func little(_ value: Int, _ bytes: Int) -> [UInt8] { (0..<bytes).map { UInt8((value >> ($0 * 8)) & 0xFF) } }
        var wav = Data("RIFF".utf8)
        wav.append(contentsOf: little(36 + 8_000, 4))
        wav.append(contentsOf: Data("WAVEfmt ".utf8))
        for (value, bytes) in [(16, 4), (1, 2), (1, 2), (8_000, 4), (8_000, 4), (1, 2), (8, 2)] { wav.append(contentsOf: little(value, bytes)) }
        wav.append(contentsOf: Data("data".utf8))
        wav.append(contentsOf: little(8_000, 4))
        wav.append(Data(repeating: 128, count: 8_000))
        return wav
    }
}
