import XCTest
@testable import Meeshy

/// Retour porteur § 16 : une adresse reçue d'un tiers ne mène qu'aux origines configurées de l'app.
final class MeeshyDownloadOriginTests: XCTestCase {

    private let origins = ["https://gate.meeshy.me", "https://static.meeshy.me"]

    private func admitted(_ address: String) -> URL? {
        MeeshyDownloadOrigin.url(for: address, trusted: origins) { address in
            address.hasPrefix("/") ? URL(string: "https://gate.meeshy.me" + address) : URL(string: address)
        }
    }

    func test_url_fileScheme_refused() {
        XCTAssertNil(admitted("file:///var/mobile/Containers/Data/Application/x/Library/meeshy.sqlite"))
    }

    func test_url_plainHttpOfTheGateway_refused() {
        XCTAssertNil(admitted("http://gate.meeshy.me/api/v1/attachments/file/a.pdf"))
    }

    func test_url_foreignHost_refused() {
        XCTAssertNil(admitted("https://evil.com/a.pdf"))
    }

    func test_url_trappedSubdomain_refused() {
        XCTAssertNil(admitted("https://gate.meeshy.me.evil.com/a.pdf"))
    }

    func test_url_otherPortOfTheGateway_refused() {
        XCTAssertNil(admitted("https://gate.meeshy.me:8443/a.pdf"))
    }

    func test_url_httpsOfConfiguredOrigins_admitted() {
        XCTAssertNotNil(admitted("https://gate.meeshy.me/api/v1/attachments/file/a.pdf"))
        XCTAssertNotNil(admitted("https://static.meeshy.me/u/i/a.jpg"))
        XCTAssertNotNil(admitted("/api/v1/attachments/a1"))
    }

    func test_url_resolverReturnsFileURL_refused() {
        XCTAssertNil(MeeshyDownloadOrigin.url(for: "x", trusted: origins) { _ in URL(fileURLWithPath: "/tmp/x") })
    }
}
