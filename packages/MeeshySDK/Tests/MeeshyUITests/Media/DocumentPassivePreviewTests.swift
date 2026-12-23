import XCTest
import SwiftUI
import WebKit
import Network
import MeeshySDK
@testable import MeeshyUI

/// #25945 — un document ouvert depuis l'appareil a perdu les en-têtes de la réponse :
/// il ne peut ni exécuter un script, ni sortir sur le réseau, et ce qui est un
/// document ACTIF (HTML, SVG, XML) n'a pas d'aperçu.
@MainActor
final class DocumentPassivePreviewTests: XCTestCase {

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func show(_ view: some View) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        self.window = window
    }

    private func webView(in view: UIView?) -> WKWebView? {
        guard let view else { return nil }
        if let web = view as? WKWebView { return web }
        return view.subviews.lazy.compactMap { self.webView(in: $0) }.first
    }

    private func settledWebView() async throws -> WKWebView {
        var web: WKWebView?
        for _ in 0..<100 {
            web = webView(in: window)
            if let web, web.url != nil, !web.isLoading { break }
            try await Task.sleep(for: .milliseconds(100))
        }
        try await Task.sleep(for: .milliseconds(700))
        return try XCTUnwrap(web)
    }

    private func file(_ name: String, _ data: Data) throws -> URL {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: directory) }
        let url = directory.appendingPathComponent(name)
        try data.write(to: url)
        return url
    }

    // MARK: - Ce qui est actif n'a pas d'aperçu

    func test_activeDocument_hasNoPreview_whateverItIsCalled() {
        let active: [(name: String, mime: String, url: String)] = [
            ("page.html", "text/html", "2026/10/68c07400/a.html"),
            ("page.HTM", "application/octet-stream", "2026/10/68c07400/a"),
            ("page.xhtml", "application/octet-stream", "2026/10/68c07400/a"),
            ("dessin.svg", "image/svg+xml", "2026/10/68c07400/a.svg"),
            ("flux.xml", "application/xml", "2026/10/68c07400/a.xml"),
            ("contrat.pdf", "text/html; charset=utf-8", "2026/10/68c07400/a.pdf"),
            ("contrat.pdf", "application/atom+xml", "2026/10/68c07400/a.pdf"),
            ("contrat.pdf", "application/pdf", "2026/10/68c07400/a.html"),
            ("contrat.html ", "application/pdf", "2026/10/68c07400/a.pdf")
        ]
        for piece in active {
            let attachment = MeeshyMessageAttachment(originalName: piece.name, mimeType: piece.mime, fileUrl: piece.url)
            XCTAssertNil(DocumentPreviewLaw.previewURL(for: attachment), "\(piece.name) · \(piece.mime) · \(piece.url)")
        }
    }

    func test_passiveDocument_keepsItsPreview() {
        let office = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        for (name, mime) in [("contrat.pdf", "application/pdf"), ("lettre.docx", office), ("note.txt", "text/plain")] {
            let attachment = MeeshyMessageAttachment(originalName: name, mimeType: mime, fileUrl: "2026/10/68c07400/\(name)")
            XCTAssertNotNil(DocumentPreviewLaw.previewURL(for: attachment), name)
        }
    }

    func test_localCopyThatIsNotPassive_isNotOpenedFromTheDevice() async throws {
        for ext in ["", "bin", "html", "xlsx"] {
            let key = "2026/10/68c07400/\(UUID().uuidString.lowercased())" + (ext.isEmpty ? "" : ".\(ext)")
            let address = try XCTUnwrap(MeeshyConfig.resolveMediaURL(key)).absoluteString
            await CacheCoordinator.shared.documents.store(Data("<script></script>".utf8), for: address)

            XCTAssertEqual(DocumentPreviewLaw.readableURL(for: key)?.isFileURL, false, "extension « \(ext) »")
            await CacheCoordinator.shared.documents.remove(for: address)
        }
    }

    // MARK: - Un fichier local ne fait que se lire

    func test_localFile_runsNoScript() async throws {
        let page = try file("page.html", Data("<title>lu</title><script>document.title='script'</script>texte".utf8))
        show(DocumentWebView(url: page, mayLeave: true))

        let title = try await settledWebView().title

        XCTAssertEqual(title, "lu")
    }

    func test_localFile_neverReachesTheNetwork() async throws {
        let server = try LocalServer()
        defer { server.stop() }
        let port = try await server.start()
        let origin = "http://127.0.0.1:\(port)"
        let page = try file("page.html", Data("""
        <title>lu</title><link rel=stylesheet href="\(origin)/a.css"><img src="\(origin)/a.png">
        <iframe src="\(origin)/f"></iframe><meta http-equiv=refresh content="0;url=\(origin)/suite">
        """.utf8))
        show(DocumentWebView(url: page, mayLeave: true))

        let web = try await settledWebView()
        try await Task.sleep(for: .seconds(1))

        XCTAssertEqual(server.connections, 0)
        XCTAssertEqual(web.url?.isFileURL, true)
    }

    // MARK: - Les documents ordinaires s'affichent toujours

    func test_localTextAndOfficeFiles_areStillRead() async throws {
        let files: [(name: String, data: Data, expected: String)] = [
            ("note.txt", Data("Une ligne de texte bien visible.".utf8), "Une ligne de texte"),
            ("lettre.docx", try XCTUnwrap(Data(base64Encoded: OfficeFixtures.docx)), "Bonjour, une ligne du contrat.")
        ]
        for (name, data, expected) in files {
            show(DocumentWebView(url: try file(name, data), mayLeave: true))
            let web = try await settledWebView()
            var read = ""
            for _ in 0..<50 where !read.contains(expected) {
                try await Task.sleep(for: .milliseconds(200))
                read = try await web.evaluateJavaScript("document.documentElement.innerText") as? String ?? ""
            }
            XCTAssertTrue(read.contains(expected), "\(name) : « \(read.prefix(200)) »")
        }
    }

    func test_localPDF_isStillOpened() async throws {
        let pdf = UIGraphicsPDFRenderer(bounds: CGRect(x: 0, y: 0, width: 300, height: 400)).pdfData { $0.beginPage() }
        show(DocumentWebView(url: try file("contrat.pdf", pdf), mayLeave: true))

        let web = try await settledWebView()

        let type = try await web.evaluateJavaScript("document.contentType") as? String
        XCTAssertEqual(type, "application/pdf")
        XCTAssertEqual(web.url?.lastPathComponent, "contrat.pdf")
    }
}

/// Un serveur de boucle locale qui compte les connexions reçues.
private final class LocalServer: @unchecked Sendable {
    private let listener: NWListener
    private let lock = NSLock()
    private var count = 0

    init() throws { listener = try NWListener(using: .tcp, on: .any) }

    var connections: Int { lock.withLock { count } }

    func start() async throws -> UInt16 {
        listener.newConnectionHandler = { [weak self] connection in
            guard let self else { return }
            self.lock.withLock { self.count += 1 }
            connection.cancel()
        }
        listener.start(queue: .global())
        for _ in 0..<50 {
            if let port = listener.port?.rawValue, port != 0, listener.state == .ready { return port }
            try await Task.sleep(for: .milliseconds(50))
        }
        throw URLError(.cannotConnectToHost)
    }

    func stop() { listener.cancel() }
}

/// Un Word de huit lignes, au plus petit.
private enum OfficeFixtures {
    static let docx = """
    UEsDBBQAAAAIAFIRl115bjPX6AAAAK0BAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbH1QyU7DMBD9FWuuKHHggBCK0wPLETiUDxjZk8SqN3nc0v49Tlt6QIXjzFv1+tXeO7GjzDYGBbdt\
    B4KCjsaGScHn+rV5AMEFg0EXAyk4EMNq6NeHRCyqNrCCuZT0KCXrmTxyGxOFiowxeyz1zJNMqDc4kbzrunupYygUSlMWDxj6Zxpx64p42df3qUcmxyCeTsQlSwGm5KzGUnG5C+ZXSnNO\
    aKvyyOHZJr6pBJBXExbk74Cz7r0Ok60h8YG5vKGvLPkVs5Em6q2vyvZ/mys94zhaTRf94pZy1MRcF/euvSAebfjpL49zD99QSwMEFAAAAAgAUhGXXZv9N+qtAAAAKQEAAAsAAABfcmVs\
    cy8ucmVsc43POw7CMAwG4KtE3mlaBoRQ0y4IqSsqB7ASN61oHkrCo7cnAwNFDIy2f3+W6/ZpZnanECdnBVRFCYysdGqyWsClP232wGJCq3B2lgQsFKFt6jPNmPJKHCcfWTZsFDCm5A+c\
    RzmSwVg4TzZPBhcMplwGzT3KK2ri27Lc8fBpwNpknRIQOlUB6xdP/9huGCZJRydvhmz6ceIrkWUMmpKAhwuKq3e7yCzwpuarF5sXUEsDBBQAAAAIAFIRl13su690ywAAANgDAAARAAAA\
    d29yZC9kb2N1bWVudC54bWztk01uwjAQha9izbrNpKiqUISD1AXrLsoBjO2GIHvGsh0CnB47Vds7VGy+p/l7bzWb7cU7cbYxjUwSXpoWhCXNZqRBwv5z97wGkbIioxyTlXC1Cbb9Zu4M\
    68lbyqIYUOpmCcecQ4eY9NF6lRoOlsrsi6NXuZRxwJmjCZG1Tan4e4ertn1Dr0aCanlgc60aKuKCj0UOWJluYu7Oykl4XUPp4O889+9MJ57ik5jICjcOhWYSmilHlZu6mr8PFoZHyiPl\
    v6Tgz+Pg31P2d1BLAQIUAxQAAAAIAFIRl115bjPX6AAAAK0BAAATAAAAAAAAAAAAAACAAQAAAABbQ29udGVudF9UeXBlc10ueG1sUEsBAhQDFAAAAAgAUhGXXZv9N+qtAAAAKQEAAAsA\
    AAAAAAAAAAAAAIABGQEAAF9yZWxzLy5yZWxzUEsBAhQDFAAAAAgAUhGXXey7r3TLAAAA2AMAABEAAAAAAAAAAAAAAIAB7wEAAHdvcmQvZG9jdW1lbnQueG1sUEsFBgAAAAADAAMAuQAA\
    AOkCAAAAAA==
    """
}
