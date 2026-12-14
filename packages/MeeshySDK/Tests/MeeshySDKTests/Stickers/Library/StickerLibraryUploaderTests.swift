import Foundation
import XCTest
@testable import MeeshySDK

/// **Une source devient une `UserStickerRef` : résolue, puis téléversée UNE fois (#23150).**
final class StickerLibraryUploaderTests: XCTestCase {

    private let png = StickerLibraryImage(bytes: Data([0x89, 0x50, 0x4E, 0x47, 1, 2, 3]), mimeType: "image/png")

    private func makeSUT(known: [StickerSourceKey: String] = [:]) -> (sut: StickerLibraryUploader, api: MockStickerLibraryAPI) {
        let api = MockStickerLibraryAPI(known: known)
        return (StickerLibraryUploader(api: api), api)
    }

    private func genmoji(_ id: String = "GENMOJI-1") -> StickerSourceKey {
        StickerSourceKey.genmoji(contentIdentifier: id)!
    }

    func test_reference_genmojiPastedTwice_uploadsOnce() async throws {
        let (sut, api) = makeSUT()
        let image = png
        let first = try await sut.reference(for: genmoji(), alt: "Chat qui danse", origin: .paste, account: .testA, image: { image })
        let second = try await sut.reference(for: genmoji(), alt: "Chat qui danse", origin: .paste, account: .testA, image: { image })
        let uploads = await api.uploads
        XCTAssertEqual(uploads.count, 1)
        XCTAssertEqual(first, second)
        XCTAssertEqual(first.alt, "Chat qui danse")
    }

    func test_reference_knownSource_readsAndSendsZeroByte() async throws {
        let key = genmoji()
        let (sut, api) = makeSUT(known: [key: MockStickerLibraryAPI.publicID(7)])
        let reads = StickerReadCounter()
        let image = png
        let ref = try await sut.reference(for: key, alt: "Chat", origin: .paste, account: .testA, image: { await reads.increment(); return image })
        let uploads = await api.uploads
        let readCount = await reads.count
        XCTAssertEqual(ref.id, MockStickerLibraryAPI.publicID(7))
        XCTAssertTrue(uploads.isEmpty)
        XCTAssertEqual(readCount, 0, "une source connue ne lit même pas ses octets")
    }

    /// Le second collage arrive PENDANT que le premier résout : il rejoint son vol. La doublure tient la
    /// résolution ouverte jusqu'à ce que le second l'ait rejoint — le chevauchement est garanti, pas tiré au sort
    /// par l'ordonnanceur (deux `async let` peuvent aussi s'exécuter l'un après l'autre, run iOS SDK 49127902832).
    func test_reference_concurrentPastesOfOneSource_resolveAndUploadOnce() async throws {
        let (sut, api) = makeSUT()
        let image = png
        let key = genmoji()
        await api.holdResolves()
        let first = Task { try await sut.reference(for: key, alt: "A", origin: .paste, account: .testA, image: { image }) }
        let opened = await Self.eventually { await api.resolveCallCount == 1 }
        XCTAssertTrue(opened, "le premier collage ouvre le vol")
        let second = Task { try await sut.reference(for: key, alt: "A", origin: .paste, account: .testA, image: { image }) }
        let joined = await Self.eventually { await sut.joinedFlights == 1 }
        XCTAssertTrue(joined, "le second collage rejoint le vol ouvert")
        await api.releaseResolves()
        let (a, b) = try await (first.value, second.value)
        let uploads = await api.uploads
        let resolves = await api.resolveCallCount
        XCTAssertEqual(a.id, b.id)
        XCTAssertEqual(uploads.count, 1)
        XCTAssertEqual(resolves, 1)
    }

    private static func eventually(_ condition: () async -> Bool) async -> Bool {
        for _ in 0..<2_000 {
            if await condition() { return true }
            try? await Task.sleep(nanoseconds: 1_000_000)
        }
        return await condition()
    }

    func test_reference_uploadsTheGivenBytesUnderTheSourceKey() async throws {
        let (sut, api) = makeSUT()
        let key = StickerSourceKey.bytes(Data([9, 9]))
        let image = png
        _ = try await sut.reference(for: key, alt: "Photo détourée", origin: .lift, account: .testA, image: { image })
        let upload = await api.uploads.first
        XCTAssertEqual(upload?.sourceKey, key)
        XCTAssertEqual(upload?.bytes, png.bytes)
        XCTAssertEqual(upload?.origin, .lift)
    }

    func test_reference_unknownSourceWithoutImage_throws() async {
        let (sut, _) = makeSUT()
        do {
            _ = try await sut.reference(for: genmoji(), alt: "A", origin: .paste, account: .testA, image: { nil })
            XCTFail("une source inconnue sans octets ne se range pas")
        } catch {
            XCTAssertEqual(error as? StickerLibraryUploadError, .imageUnavailable)
        }
    }

    func test_reference_blankAlt_throwsBeforeAnyNetwork() async {
        let (sut, api) = makeSUT()
        let image = png
        do {
            _ = try await sut.reference(for: genmoji(), alt: "  \n ", origin: .paste, account: .testA, image: { image })
            XCTFail("un texte de remplacement vide est refusé")
        } catch {
            XCTAssertEqual(error as? StickerLibraryUploadError, .invalidAlt)
        }
        let resolves = await api.resolveCallCount
        XCTAssertEqual(resolves, 0)
    }

    func test_reference_failedUpload_canBeRetried() async throws {
        let (sut, api) = makeSUT()
        let image = png
        await api.failUpload(with: StickerLibraryAPIError.status(503))
        do {
            _ = try await sut.reference(for: genmoji(), alt: "A", origin: .paste, account: .testA, image: { image })
            XCTFail("l'échec du téléversement remonte")
        } catch {}
        await api.failUpload(with: nil)
        let ref = try await sut.reference(for: genmoji(), alt: "A", origin: .paste, account: .testA, image: { image })
        XCTAssertEqual(ref.id, MockStickerLibraryAPI.publicID(1))
    }

    func test_reference_twoAccounts_neverShareARangement() async throws {
        let (sut, api) = makeSUT()
        let image = png
        let key = genmoji()
        async let first = sut.reference(for: key, alt: "A", origin: .paste, account: .testA, image: { image })
        async let second = sut.reference(for: key, alt: "A", origin: .paste, account: .testB, image: { image })
        let (a, b) = try await (first, second)
        let accounts = await api.uploadAccounts
        XCTAssertNotEqual(a.id, b.id, "l'identifiant rangé pour A ne vaut rien pour B")
        XCTAssertEqual(Set(accounts), ["user-a", "user-b"])
    }

    func test_servedAlt_isOneLine_boundedInUTF16_andNeverSplitsAnEmoji() throws {
        XCTAssertEqual(StickerLibraryUploader.servedAlt("  Chat\nqui danse  "), "Chat qui danse")
        XCTAssertNil(StickerLibraryUploader.servedAlt(" \n "))
        let emojis = String(repeating: "👩‍👩‍👧", count: 30)
        let served = try XCTUnwrap(StickerLibraryUploader.servedAlt(emojis))
        XCTAssertFalse(served.isEmpty)
        XCTAssertLessThanOrEqual(served.utf16.count, StickerRefLimits.maxAltLength)
        XCTAssertTrue(served.allSatisfy { $0 == "👩‍👩‍👧" })
    }

    func test_multipart_carriesTheKeyAndOriginBeforeTheFile() throws {
        let upload = StickerLibraryUpload(sourceKey: genmoji(), bytes: Data("IMG".utf8), mimeType: "image/png", origin: .paste)
        let form = StickerLibraryMultipart(upload: upload, boundary: "B")
        let text = try XCTUnwrap(String(data: form.body, encoding: .utf8))
        let key = try XCTUnwrap(text.range(of: "name=\"sourceKey\"\r\n\r\ngenmoji:GENMOJI-1\r\n"))
        let origin = try XCTUnwrap(text.range(of: "name=\"origin\"\r\n\r\npaste\r\n"))
        let file = try XCTUnwrap(text.range(of: "name=\"file\"; filename=\"sticker.png\"\r\nContent-Type: image/png\r\n\r\nIMG\r\n--B--\r\n"))
        XCTAssertLessThan(key.lowerBound, file.lowerBound)
        XCTAssertLessThan(origin.lowerBound, file.lowerBound)
        XCTAssertEqual(form.contentType, "multipart/form-data; boundary=B")
    }
}
