import SwiftUI
import UniformTypeIdentifiers
import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// #22774 — exporter depuis le Kernel sans rien écrire en clair, et dire d'un document ou d'un son ce qu'il est.
@MainActor
final class KernelExportTests: XCTestCase {

    private func kept(_ data: Data, name: String, mimeType: String, category: KernelCategory) async throws -> (KernelPhone, KernelVaultModel, KernelEntry) {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        _ = await model.add(KernelIncoming(data: data, name: name, mimeType: mimeType, category: category, source: nil))
        return (phone, model, try XCTUnwrap(model.entries[category]?.first))
    }

    private func load(_ provider: NSItemProvider, _ type: UTType) async -> Data? {
        await withCheckedContinuation { continuation in
            _ = provider.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, _ in continuation.resume(returning: data) }
        }
    }

    private func files() throws -> Set<String> {
        Set(try FileManager.default.contentsOfDirectory(atPath: FileManager.default.temporaryDirectory.path))
    }

    func test_export_givesTheClearContent_onDemand_withoutWritingAnyFile() async throws {
        let plain = Data("le contrat".utf8)
        let (_, model, entry) = try await kept(plain, name: "contrat.txt", mimeType: "text/plain", category: .document)
        let before = try files()

        let provider = try XCTUnwrap(KernelExport([entry], from: model).providers.first)

        XCTAssertEqual(provider.suggestedName, "contrat.txt")
        XCTAssertEqual(provider.registeredTypeIdentifiers, [UTType.plainText.identifier])
        let read = await load(provider, .plainText)
        XCTAssertEqual(read, plain)
        XCTAssertEqual(try files().subtracting(before).filter { $0.contains("contrat") }, [], "aucun clair sur le disque")
    }

    /// Une feuille restée ouverte après la sortie ne livre plus rien.
    func test_onceTheKernelIsLeft_theExportGivesNothing() async throws {
        let (_, model, entry) = try await kept(Data("secret".utf8), name: "s.txt", mimeType: "text/plain", category: .document)
        let provider = try XCTUnwrap(KernelExport([entry], from: model).providers.first)
        await model.leave().value
        let read = await load(provider, .plainText)
        XCTAssertNil(read)
    }

    // MARK: - #22775 — les actions de la visionneuse

    /// Ce que la visionneuse a déjà ouvert part sans être relu.
    func test_exportFromTheViewer_doesNotReadTheContentAgain() async throws {
        let plain = Data("déjà lu".utf8)
        let (phone, model, entry) = try await kept(plain, name: "a.txt", mimeType: "text/plain", category: .document)
        phone.gateway.forgetTape()
        let provider = try XCTUnwrap(KernelExport([entry], from: model, data: plain).providers.first)
        let read = await load(provider, .plainText)
        XCTAssertEqual(read, plain)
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

        await model.readMissingDuration(of: entry, from: Self.oneSecondOfSound())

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
        XCTAssertTrue(KernelKeptVoice().load(Self.oneSecondOfSound()), "ces octets se jouent sans fichier")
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
