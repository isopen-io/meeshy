import MeeshySDK
import XCTest
@testable import Meeshy

/// #26578 — la loi de nom du Kernel, rejouée sur les cas communs aux trois apps
/// (`packages/shared/fixtures/kernel-names.vectors.json`, copié dans le bundle de tests).
final class KernelNameVectorTests: XCTestCase {
    private struct Vectors: Decodable {
        struct Chosen: Decodable {
            let name: String
            let mimeType: String
            let expected: String?
        }
        struct Shown: Decodable {
            let name: String
            let mimeType: String
            let addedAt: Date
            let timeZone: String
            let expected: String
        }
        struct Free: Decodable {
            let name: String
            let taken: [String]
            let expected: String
        }

        let chosen: [Chosen]
        let shown: [Shown]
        let free: [Free]
    }

    private func vectors() throws -> Vectors {
        let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "kernel-names.vectors", withExtension: "json", subdirectory: "fixtures"),
                                "les cas communs ne sont pas dans le bundle de tests")
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(Vectors.self, from: Data(contentsOf: url))
    }

    /// Un jeu amputé resterait vert : le compte se vérifie.
    func test_vectors_areAllThere() throws {
        let vectors = try vectors()

        XCTAssertEqual([vectors.chosen.count, vectors.shown.count, vectors.free.count], [14, 7, 5])
    }

    func test_chosen_keepsThePersonsName_andRefusesTheOneAnAppMade() throws {
        for vector in try vectors().chosen {
            XCTAssertEqual(KernelIncomingName.chosen(vector.name, mimeType: vector.mimeType), vector.expected, vector.name)
        }
    }

    func test_shownName_ofAnElementNobodyNamed_saysItsKindAndItsInstant() throws {
        let words = ["{photo}": KernelIncomingName.photoWord, "{video}": KernelIncomingName.videoWord,
                     "{audio}": KernelIncomingName.audioWord, "{document}": KernelIncomingName.documentWord]
        for vector in try vectors().shown {
            let manifest = KernelManifest(name: vector.name, mimeType: vector.mimeType, plainSize: 1, addedAt: vector.addedAt)
            let expected = words.reduce(vector.expected) { $0.replacingOccurrences(of: $1.key, with: $1.value) }

            XCTAssertEqual(manifest.shownName(in: try XCTUnwrap(TimeZone(identifier: vector.timeZone))), expected, vector.name)
        }
    }

    func test_free_numbersANameAlreadyTaken() throws {
        for vector in try vectors().free {
            XCTAssertEqual(KernelIncomingName.free(vector.name, taken: Set(vector.taken)), vector.expected, "\(vector.name) \(vector.taken)")
        }
    }
}
