import AVFoundation
import UniformTypeIdentifiers
import XCTest
@testable import Meeshy
import MeeshySDK

/// L'affiche d'une vidéo du Kernel (#23119) : tirée du clair EN MÉMOIRE, jamais écrite, scellée ensuite avec le
/// manifeste comme la vignette d'une image.
@MainActor
final class KernelVideoPosterTests: XCTestCase {

    func test_video_givesAJPEGPoster_atMost256Pixels() async throws {
        let data = try await Self.tinyMovie()
        let poster = await KernelVideoPoster.make(from: data, mimeType: "video/mp4")
        let image = try XCTUnwrap(poster.flatMap(UIImage.init(data:)), "une vidéo lisible a son affiche")
        XCTAssertLessThanOrEqual(max(image.size.width, image.size.height) * image.scale, 256)
        XCTAssertEqual(poster?.prefix(3), Data([0xFF, 0xD8, 0xFF]), "l'affiche est un JPEG, comme la vignette d'une image")
    }

    func test_notAVideo_orUnreadable_givesNoPoster() async {
        let notVideo = await KernelVideoPoster.make(from: Data("bonjour".utf8), mimeType: "application/pdf")
        XCTAssertNil(notVideo)
        let broken = await KernelVideoPoster.make(from: Data(repeating: 7, count: 512), mimeType: "video/mp4")
        XCTAssertNil(broken)
    }

    func test_thumbnailFor_aVideoIncoming_isItsPoster_andAnImageKeepsItsVignette() async throws {
        let movie = try await Self.tinyMovie()
        let videoThumb = await KernelThumbnail.make(from: movie, mimeType: "video/mp4", existing: nil)
        XCTAssertNotNil(videoThumb)
        let kept = Data([1, 2, 3])
        let already = await KernelThumbnail.make(from: movie, mimeType: "video/mp4", existing: kept)
        XCTAssertEqual(already, kept, "une vignette déjà faite ne se refait pas")
    }

    /// #23820 — une vidéo ajoutée depuis l'iPhone porte sa durée et ses dimensions dans son manifeste : la tuile les lit là.
    func test_manifest_ofAVideo_carriesItsDurationAndItsSize() async throws {
        var incoming = KernelIncoming(data: try await Self.tinyMovie(), name: "plage.mp4", mimeType: "video/mp4", category: .video, source: "gallery")

        let manifest = await incoming.manifest()

        let duration = try XCTUnwrap(manifest.durationMs, "la durée paraît sur la vignette")
        XCTAssertEqual(Double(duration), 1_000, accuracy: 150)
        XCTAssertEqual([manifest.width, manifest.height], [32, 32])
        XCTAssertNotNil(manifest.thumbnail)

        incoming.thumbnail = Data([1, 2, 3])
        incoming.durationMs = 42_000
        let known = await incoming.manifest()
        XCTAssertEqual(known.thumbnail, Data([1, 2, 3]))
        XCTAssertEqual(known.durationMs, 42_000, "ce que l'appelant sait déjà ne se relit pas")
        XCTAssertEqual(known.width, 32, "une vignette déjà faite ne prive pas des dimensions")
    }

    func test_manifest_ofAnUnreadableVideo_orAnImage_carriesNoDuration() async {
        for mimeType in ["video/mp4", "image/jpeg"] {
            let manifest = await KernelIncoming(data: Data(repeating: 7, count: 512), name: "x", mimeType: mimeType, category: .image,
                                                source: nil).manifest()
            XCTAssertNil(manifest.durationMs, mimeType)
            XCTAssertNil(manifest.width, mimeType)
        }
    }

    /// L'affiche ne lit qu'une partie de la vidéo (#25159) : l'en-tête, l'index et la première image. Le chargeur
    /// sert par tranches et AVFoundation annule la demande dès qu'il a ce qu'il lui faut — l'ancien chargeur
    /// recopiait la vidéo entière à chaque affiche.
    func test_poster_ofAVideoOfSeveralMegabytes_readsOnlyAPartOfIt() async throws {
        let data = try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000)
        XCTAssertGreaterThan(data.count, 16 * KernelMemoryResourceLoader.chunk, "le témoin vaut de nombreuses tranches")
        let poster = await KernelVideoPoster.poster(from: data, mimeType: "video/mp4")
        let result = try XCTUnwrap(poster)
        XCTAssertEqual(result.poster.prefix(3), Data([0xFF, 0xD8, 0xFF]))
        XCTAssertLessThan(result.servedBytes, data.count / 2, "servi \(result.servedBytes) sur \(data.count) octets")
    }

    /// Une demande « jusqu'à la fin » est servie par FENÊTRE, puis close : AVFoundation redemande la suite s'il en
    /// a besoin. Sur iOS 26.1, il n'annulait pas la première demande avant d'aller lire l'index en fin de fichier,
    /// et le chargeur poussait la vidéo entière (24,9 Mo servis sur 24,9 Mo). Une plage explicite reste servie
    /// telle quelle.
    func test_servedEnd_ofAnOpenEndedRequest_stopsAtTheWindow() {
        let count = 40 * KernelMemoryResourceLoader.chunk
        let window = KernelMemoryResourceLoader.window
        XCTAssertEqual(KernelMemoryResourceLoader.servedEnd(start: 0, requestedLength: count, toEnd: true, count: count),
                       window)
        XCTAssertEqual(KernelMemoryResourceLoader.servedEnd(start: count - 10, requestedLength: 2, toEnd: true, count: count),
                       count, "une fenêtre ne dépasse jamais la fin du média")
        XCTAssertEqual(KernelMemoryResourceLoader.servedEnd(start: 100, requestedLength: 3 * window, toEnd: false, count: count),
                       100 + 3 * window, "une plage explicite est servie entière")
        XCTAssertLessThan(window, count / 2)
    }

    // MARK: - #23136 — une vidéo gardée avant les affiches

    /// Sa tuile ne montrait qu'un pictogramme : l'ouvrir la dessine, sans rien envoyer.
    @MainActor
    func test_openingAnOldVideo_drawsItsPoster_inMemoryOnly() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        let entry = Self.oldVideo()
        model.setEntries([entry], for: .video)
        phone.gateway.forgetTape()

        await model.readMissing(of: entry, from: try await Self.tinyMovie())

        let shown = try XCTUnwrap(model.entries[.video]?.first)
        XCTAssertNotNil(shown.manifest.thumbnail, "la tuile a de quoi se dessiner, même évincée du cache")
        XCTAssertNotNil(shown.manifest.durationMs)
        XCTAssertNotNil(model.thumbnails.image(for: entry.id))
        XCTAssertEqual(phone.gateway.tape, [], "rien ne part vers la passerelle")
        await model.leave().value
        XCTAssertNil(model.thumbnails.image(for: entry.id), "elle s'efface avec les clés")
    }

    /// #23820 — une vidéo gardée avec son affiche mais sans sa durée : l'ouvrir donne la durée, l'affiche ne bouge pas.
    @MainActor
    func test_openingAVideoWithItsPoster_readsTheMissingDuration_andKeepsThePoster() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        let entry = Self.oldVideo(thumbnail: Data([1, 2, 3]))
        model.setEntries([entry], for: .video)
        phone.gateway.forgetTape()

        await model.readMissing(of: entry, from: try await Self.tinyMovie())

        let shown = try XCTUnwrap(model.entries[.video]?.first)
        let duration = try XCTUnwrap(shown.manifest.durationMs, "la vignette porte la durée")
        XCTAssertEqual(Double(duration), 1_000, accuracy: 150)
        XCTAssertEqual(shown.manifest.thumbnail, Data([1, 2, 3]))
        XCTAssertEqual(phone.gateway.tape, [], "rien ne part vers la passerelle")
    }

    @MainActor
    func test_leavingBeforeThePosterIsDrawn_keepsNothing() async throws {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        let entry = Self.oldVideo()
        model.setEntries([entry], for: .video)
        let movie = try await Self.tinyMovie()

        let drawing = Task { await model.readMissing(of: entry, from: movie) }
        await Task.yield()
        await model.leave().value
        await drawing.value

        XCTAssertNil(model.entries[.video])
        XCTAssertNil(model.thumbnails.image(for: entry.id))
    }

    /// Ce qu'on a lu survit à une relecture du dossier : une suppression, un passage par les Réglages. Il s'efface avec les clés.
    @MainActor
    func test_whatWasRead_survivesRereadingTheFolder_notLeavingTheKernel() async throws {
        let (phone, model, entry) = try await Self.keptWithoutReading()
        await model.readMissing(of: entry, from: try await Self.tinyMovie())
        await model.loadEntries(.video)
        XCTAssertNotNil(model.entries[.video]?.first?.manifest.durationMs)
        XCTAssertNotNil(model.entries[.video]?.first?.manifest.thumbnail)
        await model.leave().value
        phone.gateway.forgetTape()
        let reopened = try await phone.openKernel()
        await reopened.loadEntries(.video)
        XCTAssertNil(reopened.entries[.video]?.first?.manifest.durationMs, "rien n'est resté sur l'appareil")
    }

    /// Une vidéo gardée sans sa durée la montre d'elle-même dès qu'on la voit, sans qu'on l'ouvre ; lue une fois.
    @MainActor
    func test_anOldVideo_oncePutOnScreen_getsItsDurationByItself_once() async throws {
        let (phone, model, _) = try await Self.keptWithoutReading()
        await model.loadEntries(.video)
        phone.gateway.forgetTape()
        let shown = try XCTUnwrap(model.entries[.video]?.first)
        let screen = RenderedScreen(KernelCategoryView(model: model, category: .video, selection: KernelSelection(), onTouch: { _ in }, onHold: { _ in },
                                                       onBack: {}), size: CGSize(width: 402, height: 874))
        defer { screen.dismount() }
        for _ in 0..<200 where model.entries[.video]?.first?.manifest.durationMs == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNotNil(model.entries[.video]?.first?.manifest.durationMs)
        await model.readShown(shown, sparing: false)
        XCTAssertEqual(phone.gateway.tape, ["GET /me/kernel/items/\(shown.id)/parts/0"])
    }

    /// Un contenu qui ne se lit pas ne se retélécharge pas à chaque passage.
    @MainActor
    func test_anUnreadableVideo_isTriedOnce() async throws {
        let (phone, model, entry) = try await Self.keptWithoutReading(Data("abîmé".utf8))
        phone.gateway.forgetTape()
        for _ in 0..<2 { await model.readShown(entry, sparing: false) }
        XCTAssertEqual(phone.gateway.tape.count, 1)
        XCTAssertNil(model.lastError)
    }

    /// Une longue vidéo n'est jamais lue entière pour sa durée : ses bouts suffisent. Un son, ou une vidéo énorme, attend qu'on l'ouvre.
    func test_whatIsReadForADuration_isBounded() {
        let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        func parts(_ size: Int, _ mime: String = "video/mp4", sparing: Bool = false, durationMs: Int? = nil) -> [Int]? {
            KernelShownReading.parts(of: KernelManifest(name: "v", mimeType: mime, plainSize: size, durationMs: durationMs, thumbnail: Data([1])), sparing: sparing)
        }
        XCTAssertEqual(parts(10), [0])
        XCTAssertEqual(parts(2 * part), [0, 1])
        XCTAssertEqual(parts(10 * part), [0, 9])
        XCTAssertEqual(parts(9 * part + 10), [0, 8, 9], "l'index d'une vidéo peut déborder d'une dernière part minuscule")
        XCTAssertEqual(parts(2 * part, "audio/mpeg"), [0, 1])
        XCTAssertNil(parts(3 * part, "audio/mpeg"), "un son troué donnerait une durée fausse")
        XCTAssertNil(parts(KernelShownReading.largest + 1))
        XCTAssertNil(parts(10, "application/pdf"))
        XCTAssertNil(parts(10, durationMs: 1_000), "rien ne manque")
        XCTAssertEqual(parts(10, sparing: true), [0])
        XCTAssertNil(parts(KernelShownReading.sparingLimit + 1, sparing: true), "hors du Wi-Fi, on épargne le forfait")
    }

    /// Les bouts d'une vidéo de plusieurs parts donnent sa durée et son affiche.
    @MainActor
    func test_aLongVideo_isReadFromItsEnds() async throws {
        let movie = try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000)
        let (phone, model, entry) = try await Self.keptWithoutReading(movie)
        XCTAssertGreaterThan(entry.row.partCount, 2)
        phone.gateway.forgetTape()
        await model.readShown(entry, sparing: false)
        let shown = try XCTUnwrap(model.entries[.video]?.first?.manifest)
        XCTAssertEqual(Double(try XCTUnwrap(shown.durationMs)), 10_000, accuracy: 200)
        XCTAssertNotNil(shown.thumbnail)
        XCTAssertFalse(phone.gateway.tape.contains { $0.hasSuffix("/parts/1") }, "\(phone.gateway.tape)")
    }

    /// Les bouts d'un MP4 fragmenté annonçaient « 0:01 » pour quarante secondes, et l'ouvrir n'y changeait rien (#23821).
    @MainActor
    func test_aLongFragmentedVideo_saysNoDuration_untilItIsOpened() async throws {
        let movie = try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000, fragmented: true)
        let (_, model, entry) = try await Self.keptWithoutReading(movie)
        XCTAssertGreaterThan(entry.row.partCount, 2)

        await model.readShown(entry, sparing: false)
        XCTAssertNil(model.entries[.video]?.first?.manifest.durationMs, "ses bouts ne disent pas sa durée")

        await model.readMissing(of: entry, from: movie)
        XCTAssertEqual(Double(try XCTUnwrap(model.entries[.video]?.first?.manifest.durationMs)), 10_000, accuracy: 200)
    }

    /// La fenêtre du chargeur se fermait au milieu des fragments : AVFoundation y voyait parfois la fin du fichier et
    /// annonçait de 1 à 8 s pour dix. Plusieurs lectures ensemble le provoquaient presque à chaque fois (#26640).
    func test_aFragmentedVideo_saysItsWholeDuration_howeverManyAreReadTogether() async throws {
        let movie = try await KernelNoiseMovie.make(side: 256, frames: 300, bitRate: 24_000_000, fragmented: true)
        let durations = await withTaskGroup(of: Int?.self) { group in
            for _ in 0..<32 {
                group.addTask { await KernelVideoPoster.read(from: movie, mimeType: "video/mp4", withPoster: false)?.durationMs }
            }
            var all: [Int?] = []
            for await duration in group { all.append(duration) }
            return all
        }
        XCTAssertEqual(durations.count, 32)
        XCTAssertTrue(durations.allSatisfy { abs(($0 ?? 0) - 10_000) <= 200 }, "\(durations)")
    }

    /// Le lecteur du Kernel passe par le même chargeur : une vidéo plus lourde qu'une fenêtre se lit jusqu'à sa fin.
    @MainActor
    func test_aFragmentedVideo_playsToItsEnd() async throws {
        let movie = try await KernelNoiseMovie.make(side: 256, frames: 90, bitRate: 24_000_000, fragmented: true)
        XCTAssertGreaterThan(movie.count, KernelMemoryResourceLoader.window)
        let loader = KernelMemoryResourceLoader(data: movie, mimeType: "video/mp4")
        let item = AVPlayerItem(asset: try XCTUnwrap(loader.asset(scheme: "kernel-memory")))
        let player = AVPlayer(playerItem: item)
        player.isMuted = true
        let ended = expectation(forNotification: AVPlayerItem.didPlayToEndTimeNotification, object: item)
        player.play()
        await fulfillment(of: [ended], timeout: 30)
        XCTAssertEqual(player.currentTime().seconds, 3, accuracy: 0.2)
        withExtendedLifetime(loader) { player.pause() }
    }

    func test_onlyAFragmentedVideo_isServedWithoutWindow() async throws {
        let fragmented = try await KernelNoiseMovie.make(side: 64, frames: 60, bitRate: 1_000_000, fragmented: true)
        XCTAssertTrue(KernelMemoryResourceLoader.isFragmented(fragmented))
        XCTAssertTrue(KernelMemoryResourceLoader.isFragmented((Data([9, 9, 9]) + fragmented).dropFirst(3)), "une tranche de Data ne commence pas à zéro")
        let ordinary = try await KernelNoiseMovie.make(side: 64, frames: 60, bitRate: 1_000_000)
        XCTAssertFalse(KernelMemoryResourceLoader.isFragmented(ordinary))
        for unreadable in [Data(), Data([1, 2, 3]), Data(count: 64), Data(repeating: 0xFF, count: 64)] {
            XCTAssertFalse(KernelMemoryResourceLoader.isFragmented(unreadable))
        }
    }

    func test_contentReadByItsEnds_tellsItsDuration_onlyWithItsWholeIndexAndNoFragment() {
        let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        func movie(_ boxes: (String, Int)...) -> Data {
            var data = Data(count: boxes.reduce(0) { $0 + $1.1 })
            var offset = 0
            for (kind, size) in boxes {
                data.replaceSubrange(offset..<offset + 8, with: withUnsafeBytes(of: UInt32(size).bigEndian) { Data($0) } + Data(kind.utf8))
                offset += size
            }
            return data
        }
        func tells(_ content: Data) -> Bool { KernelShownReading.tellsItsDuration(content, parts: [0, 3]) }
        XCTAssertTrue(tells(movie(("ftyp", 24), ("mdat", 3 * part), ("moov", part - 24))), "l'index à la fin")
        XCTAssertTrue(tells(movie(("ftyp", 24), ("moov", 900), ("mdat", 4 * part - 924))), "l'index au début")
        XCTAssertFalse(tells(movie(("ftyp", 24), ("moov", 900), ("moof", 100), ("mdat", 4 * part - 1024))), "des fragments")
        XCTAssertFalse(tells(movie(("ftyp", 24), ("moov", part), ("mdat", 3 * part - 24))), "un index à demi lu")
        XCTAssertFalse(tells(movie(("ftyp", part + 8), ("mdat", 2 * part), ("moov", part - 8))), "une boîte dans un trou")
        XCTAssertFalse(tells(movie(("ftyp", 24), ("mdat", 4 * part - 24))), "aucun index")
        XCTAssertFalse(tells(Data(count: 4 * part)))
        XCTAssertTrue(KernelShownReading.tellsItsDuration(Data(count: 4 * part), parts: [0, 1, 2, 3]), "tout est lu : le lecteur tranche")
    }

    /// Une vidéo rangée comme avant #23820 : son manifeste scellé ne dit ni son affiche ni sa durée.
    @MainActor
    private static func keptWithoutReading(_ data: Data? = nil) async throws -> (KernelPhone, KernelVaultModel, KernelEntry) {
        let phone = KernelPhone(KernelGatewayDouble())
        let model = try await phone.openKernel()
        let content: Data
        if let data { content = data } else { content = try await tinyMovie() }
        let (token, dek, clientItemId) = (try model.session(), KernelCrypto.randomKey(), UUID().uuidString)
        let manifest = KernelManifest(name: "plage.mp4", mimeType: "video/mp4", plainSize: content.count)
        let parts = try KernelCrypto.sealParts(content, dek: dek)
        let created = try await phone.service.createItem(
            clientItemId: clientItemId, category: .video, encryptedManifest: try KernelCrypto.sealManifest(manifest, dek: dek),
            wrappedDek: try KernelCrypto.wrapItemKey(dek, categoryKey: try model.key(for: .video), clientItemId: clientItemId),
            cipherSize: parts.reduce(0) { $0 + $1.count }, partCount: parts.count, session: token)
        for (index, part) in parts.enumerated() { try await phone.service.uploadPart(itemId: created.id, index: index, bytes: part, session: token) }
        try await phone.service.commitItem(itemId: created.id, session: token)
        await model.loadEntries(.video)
        return (phone, model, try XCTUnwrap(model.entries[.video]?.first))
    }

    private static func oldVideo(thumbnail: Data? = nil) -> KernelEntry {
        KernelEntry(id: "ancienne", row: KernelItemRow(id: "ancienne", clientItemId: "c", category: .video, cipherSize: 1, partCount: 1,
                                                       encryptedManifest: "", wrappedDek: "", createdAt: Date()),
                    manifest: KernelManifest(name: "plage.mp4", mimeType: "video/mp4", plainSize: 1, thumbnail: thumbnail))
    }

    /// Une seconde de vidéo H.264 32×32, écrite par le TÉMOIN seul (le code de production n'écrit jamais rien).
    static func tinyMovie() async throws -> Data {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("poster-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let writer = try AVAssetWriter(outputURL: url, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: 32, AVVideoHeightKey: 32
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: 32, kCVPixelBufferHeightKey as String: 32
        ])
        writer.add(input)
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        for frame in 0..<10 {
            while !input.isReadyForMoreMediaData { try await Task.sleep(for: .milliseconds(5)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, 32, 32, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw URLError(.cannotCreateFile) }
            CVPixelBufferLockBaseAddress(buffer, [])
            memset(CVPixelBufferGetBaseAddress(buffer), Int32(frame * 20), CVPixelBufferGetDataSize(buffer))
            CVPixelBufferUnlockBaseAddress(buffer, [])
            adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 10))
        }
        input.markAsFinished()
        await writer.finishWriting()
        return try Data(contentsOf: url)
    }
}

/// Hors de la classe de test : une méthode statique `async` à paramètres `Int` d'une sous-classe d'`XCTestCase`
/// reçoit un thunk Objective-C, et sa génération fait planter le compilateur Swift 6.2.1 de la CI.
enum KernelNoiseMovie {
    /// Une vidéo de bruit, assez lourde pour peser plusieurs tranches, écrite par le TÉMOIN seul. L'écrivain d'un Mac chargé
    /// peut s'arrêter en route sans le dire : une vidéo plus courte que demandé se réécrit, elle n'accuse pas qui la lit.
    static func make(side: Int, frames: Int, bitRate: Int, fragmented: Bool = false) async throws -> Data {
        var failure: any Error = URLError(.cannotCreateFile)
        for _ in 0..<3 {
            do {
                let movie = try await write(side: side, frames: frames, bitRate: bitRate, fragmented: fragmented)
                let (written, asked) = (try await seconds(of: movie), Double(frames) / 30)
                if abs(written - asked) < 0.2 { return movie }
                failure = Truncated(written: written, asked: asked)
            } catch {
                failure = error
            }
        }
        throw failure
    }

    private struct Truncated: Error {
        let written: Double
        let asked: Double
    }

    /// Sa durée, lue d'un FICHIER : pas par le chargeur en mémoire que ces témoins jugent.
    private static func seconds(of movie: Data) async throws -> Double {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("whole-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        try movie.write(to: url)
        return try await AVURLAsset(url: url).load(.duration).seconds
    }

    private static func write(side: Int, frames: Int, bitRate: Int, fragmented: Bool) async throws -> Data {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("poster-\(UUID().uuidString).mp4")
        defer { try? FileManager.default.removeItem(at: url) }
        let fragments = KernelMovieFragments()
        let writer = fragmented ? AVAssetWriter(contentType: .mpeg4Movie) : try AVAssetWriter(outputURL: url, fileType: .mp4)
        if fragmented {
            writer.outputFileTypeProfile = .mpeg4AppleHLS
            writer.preferredOutputSegmentInterval = CMTime(value: 1, timescale: 1)
            writer.initialSegmentStartTime = .zero
            writer.delegate = fragments
        }
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: side, AVVideoHeightKey: side,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bitRate],
        ])
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: side, kCVPixelBufferHeightKey as String: side,
        ])
        writer.add(input)
        writer.startWriting()
        writer.startSession(atSourceTime: .zero)
        var seed: UInt32 = 0x9E37_79B9
        for frame in 0..<frames {
            while !input.isReadyForMoreMediaData, writer.status == .writing { try await Task.sleep(for: .milliseconds(5)) }
            var buffer: CVPixelBuffer?
            CVPixelBufferCreate(nil, side, side, kCVPixelFormatType_32BGRA, nil, &buffer)
            guard let buffer else { throw URLError(.cannotCreateFile) }
            CVPixelBufferLockBaseAddress(buffer, [])
            let words = CVPixelBufferGetDataSize(buffer) / 4
            let base = CVPixelBufferGetBaseAddress(buffer)?.assumingMemoryBound(to: UInt32.self)
            for index in 0..<words {
                seed ^= seed << 13; seed ^= seed >> 17; seed ^= seed << 5
                base?[index] = seed
            }
            CVPixelBufferUnlockBaseAddress(buffer, [])
            guard adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(frame), timescale: 30)) else {
                throw writer.error ?? URLError(.cannotWriteToFile)
            }
        }
        input.markAsFinished()
        await writer.finishWriting()
        guard writer.status == .completed else { throw writer.error ?? URLError(.cannotWriteToFile) }
        return fragmented ? fragments.movie : try Data(contentsOf: url)
    }
}

/// Les morceaux d'un MP4 fragmenté, mis bout à bout dans l'ordre où l'écrivain les rend.
private final class KernelMovieFragments: NSObject, AVAssetWriterDelegate, @unchecked Sendable {
    private let lock = NSLock()
    private var written = Data()
    var movie: Data { lock.withLock { written } }

    func assetWriter(_ writer: AVAssetWriter, didOutputSegmentData segmentData: Data, segmentType: AVAssetSegmentType,
                     segmentReport: AVAssetSegmentReport?) {
        lock.withLock { written.append(segmentData) }
    }
}
