// apps/ios/MeeshyTests/Performance/KernelEncodingPerformanceTests.swift
//
// La jumelle XCTest du banc `.amsf/benchmarks/kernel-encodage-ios.md` (#25159) : les mêmes opérations que le banc
// en ligne de commande du Mac, mesurées là où elles tournent — le simulateur en CI, l'iPhone pour les chiffres
// qui comptent. Les tailles restent modestes pour que la suite tienne dans la CI ordinaire (quelques secondes) :
// une part pleine (7 Mio), une photo de 12 Mpx, une vidéo de quelques Mio.
//
// Sur l'iPhone : `xcodebuild test -scheme Meeshy -destination 'platform=iOS,id=<udid>'
//   -only-testing:MeeshyTests/KernelEncodingPerformanceTests` ; Instruments lit en plus les intervalles
// `KernelSignpost` (sous-système me.meeshy.app, catégorie Kernel).

import CryptoKit
import XCTest
@testable import Meeshy
@testable import MeeshySDK

final class KernelEncodingPerformanceTests: XCTestCase {

    override class func setUp() {
        super.setUp()
        PerfEnvironment.logAndWarn()
    }

    private static let partSize = KernelCrypto.segmentSize * KernelCrypto.segmentsPerPart
    private static let part = Data((0..<partSize).map { UInt8(truncatingIfNeeded: $0 &* 31) })

    private static func options() -> XCTMeasureOptions {
        let options = XCTMeasureOptions()
        options.iterationCount = 5
        return options
    }

    /// Sceller une part pleine : la boucle de l'envoi, sept segments AES-GCM dans un tampon réservé.
    func test_sealPart_fullPart() throws {
        let dek = KernelCrypto.randomKey()
        measure(metrics: [XCTClockMetric(), XCTMemoryMetric()], options: Self.options()) {
            XCTAssertEqual((try? KernelCrypto.sealPart(Self.part, part: 0, dek: dek))?.count,
                           KernelCrypto.cipherSize(plainSize: Self.partSize))
        }
    }

    /// Ouvrir une part seule et la ranger : le chemin de la lecture en flux.
    func test_openPart_andPlace() throws {
        let dek = KernelCrypto.randomKey()
        let sealed = try KernelCrypto.sealPart(Self.part, part: 0, dek: dek)
        measure(metrics: [XCTClockMetric(), XCTMemoryMetric()], options: Self.options()) {
            guard var content = try? KernelContentAssembler(plainSize: Self.partSize),
                  let plain = try? KernelCrypto.openPart(sealed, part: 0, partCount: 1, dek: dek) else {
                return XCTFail("la part s'ouvre")
            }
            do {
                try content.place(plain, part: 0)
            } catch {
                XCTFail("la part se range : \(error)")
            }
            XCTAssertTrue(content.isComplete)
        }
    }

    /// La vignette d'une photo de 12 Mpx sans vignette embarquée : le décodeur sous-échantillonne.
    func test_thumbnail_ofA12MegapixelPhoto() throws {
        let photo = try KernelThumbnailTests.photo(width: 4_032, height: 3_024, type: .jpeg)
        measure(metrics: [XCTClockMetric(), XCTMemoryMetric()], options: Self.options()) {
            XCTAssertNotNil(KernelThumbnail.make(from: photo, mimeType: "image/jpeg"))
        }
    }

    /// L'affiche d'une vidéo de quelques Mio, servie par tranches.
    func test_poster_ofAVideo() throws {
        let movie = try produced { try await KernelVideoPosterTests.movie(side: 256, frames: 90, bitRate: 24_000_000) }
        measure(metrics: [XCTClockMetric(), XCTMemoryMetric()], options: Self.options()) {
            XCTAssertNotNil(try? produced { await KernelVideoPoster.make(from: movie, mimeType: "video/mp4") })
        }
    }

    /// Le résultat d'une opération asynchrone, attendu depuis un bloc mesuré (qui est synchrone).
    private func produced<Value: Sendable>(_ work: @escaping @Sendable () async throws -> Value) throws -> Value {
        let done = expectation(description: "opération")
        let box = ResultBox<Value>()
        Task {
            box.set(await Result(catching: work))
            done.fulfill()
        }
        wait(for: [done], timeout: 60)
        return try XCTUnwrap(box.value).get()
    }
}

private final class ResultBox<Value: Sendable>: @unchecked Sendable {
    private let lock = NSLock()
    private var stored: Result<Value, Error>?
    var value: Result<Value, Error>? { lock.withLock { stored } }
    func set(_ result: Result<Value, Error>) { lock.withLock { stored = result } }
}

private extension Result where Failure == Error {
    init(catching body: () async throws -> Success) async {
        do { self = .success(try await body()) } catch { self = .failure(error) }
    }
}
