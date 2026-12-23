import XCTest
import MeeshySDK
@testable import MeeshyUI

/// #25945 — un document déjà sur l'appareil s'ouvre depuis sa copie, hors ligne compris.
final class DocumentLocalCopyTests: XCTestCase {

    private func servedDocument() throws -> (key: String, address: String) {
        let key = "2026/10/68c07400/\(UUID().uuidString.lowercased()).pdf"
        return (key, try XCTUnwrap(MeeshyConfig.resolveMediaURL(key)).absoluteString)
    }

    func test_readableURL_copyOnDevice_isTheLocalFile() async throws {
        let document = try servedDocument()
        await CacheCoordinator.shared.documents.store(Data("pdf".utf8), for: document.address)

        let url = try XCTUnwrap(DocumentPreviewLaw.readableURL(for: document.key))

        XCTAssertTrue(url.isFileURL)
        XCTAssertEqual(try Data(contentsOf: url), Data("pdf".utf8))
        await CacheCoordinator.shared.documents.remove(for: document.address)
    }

    func test_readableURL_noCopy_isTheServedAddress() throws {
        let document = try servedDocument()

        XCTAssertEqual(DocumentPreviewLaw.readableURL(for: document.key)?.absoluteString, document.address)
    }

    func test_forgetMedia_document_leavesNoCopy() async throws {
        let document = try servedDocument()
        await CacheCoordinator.shared.documents.store(Data("pdf".utf8), for: document.address)

        await CacheCoordinator.shared.forgetMedia(at: document.key)

        XCTAssertNil(CacheCoordinator.documentLocalFileURL(for: document.address))
    }
}
