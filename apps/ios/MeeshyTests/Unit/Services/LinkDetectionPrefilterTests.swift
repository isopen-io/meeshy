import XCTest
import MeeshySDK

/// #24171 — chaque bulle de texte cherche ses liens à sa construction, sur le fil principal, à l'ouverture
/// d'une conversation (≈ 15 ms mesurés sur iPhone pour une ouverture). Un texte qui ne peut contenir aucun
/// lien ne passe plus par `NSDataDetector`, et un texte déjà vu rend sa réponse mémorisée — sans qu'aucune
/// réponse ne change.
final class LinkDetectionPrefilterTests: XCTestCase {

    func test_plainSentences_haveNoLinks() {
        XCTAssertEqual(LinkPreviewFetcher.urls(in: "Bonjour. Ça va ? On se voit demain, d'accord !"), [])
        XCTAssertEqual(LinkPreviewFetcher.urls(in: "ok"), [])
    }

    func test_bareDomains_schemes_andAddresses_areStillFound() {
        XCTAssertEqual(LinkPreviewFetcher.urls(in: "regarde meeshy.me stp"), ["http://meeshy.me"])
        XCTAssertEqual(LinkPreviewFetcher.urls(in: "https://meeshy.me/p/1 et http://example.com"),
                       ["https://meeshy.me/p/1", "http://example.com"])
        XCTAssertTrue(LinkPreviewFetcher.urls(in: "Fin de phrase.Puis www.example.org").contains("http://www.example.org"))
    }

    func test_aTextSeenTwice_answersTheSame() {
        let text = "deux fois https://meeshy.me/x"
        XCTAssertEqual(LinkPreviewFetcher.urls(in: text), LinkPreviewFetcher.urls(in: text))
        XCTAssertEqual(LinkPreviewFetcher.urls(in: text), ["https://meeshy.me/x"])
    }

    func test_mightContainALink_isTheCheapGate() {
        XCTAssertFalse(LinkPreviewFetcher.mightContainLink("Salut. À plus !"))
        XCTAssertTrue(LinkPreviewFetcher.mightContainLink("voir a.b"))
        XCTAssertTrue(LinkPreviewFetcher.mightContainLink("ftp:x"))
        XCTAssertTrue(LinkPreviewFetcher.mightContainLink("192.168.0.1"))
    }
}
