import XCTest
import SwiftUI
import WebKit
import MeeshySDK
@testable import MeeshyUI

/// #26860 — un document qu'on ouvre attend la copie que l'app rapatrie : il montre
/// son avancée, et la vue web ne télécharge pas le même fichier une seconde fois.
@MainActor
final class DocumentArrivalTests: XCTestCase {

    private var window: UIWindow?

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func attachment(_ fileUrl: String, name: String = "contrat.pdf", mimeType: String = "application/pdf") -> MeeshyMessageAttachment {
        MeeshyMessageAttachment(id: "piece", fileName: name, originalName: name, mimeType: mimeType, fileUrl: fileUrl, uploadedBy: "auteur")
    }

    private func served(_ ext: String) -> String { "2026/12/68c07400/\(UUID().uuidString.lowercased()).\(ext)" }

    private func sheet(_ attachment: MeeshyMessageAttachment) -> DocumentFullSheet {
        DocumentFullSheet(attachment: attachment, docType: .detect(from: attachment), accentColor: "6366F1")
    }

    private func webView(in view: UIView?) -> WKWebView? {
        guard let view else { return nil }
        if let web = view as? WKWebView { return web }
        return view.subviews.lazy.compactMap { self.webView(in: $0) }.first
    }

    private func show(_ view: some View) async throws {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = UIHostingController(rootView: view)
        window.makeKeyAndVisible()
        window.layoutIfNeeded()
        self.window = window
        try await Task.sleep(for: .milliseconds(300))
    }

    func test_readsFromDevice_passiveServedDocument_isTrue() {
        XCTAssertTrue(sheet(attachment(served("pdf"))).readsFromDevice)
    }

    func test_readsFromDevice_documentWithoutLocalPreview_isFalse() {
        XCTAssertFalse(sheet(attachment(served("xlsx"), name: "budget.xlsx", mimeType: "application/vnd.ms-excel")).readsFromDevice)
        XCTAssertFalse(sheet(attachment(served("html"), name: "page.html", mimeType: "text/html")).readsFromDevice)
    }

    func test_readsFromDevice_localFileOrNoFile_isFalse() {
        XCTAssertFalse(sheet(attachment("file:///tmp/contrat.pdf")).readsFromDevice)
        XCTAssertFalse(sheet(attachment("")).readsFromDevice)
    }

    func test_stage_arriving_showsTheArrival() {
        let arrival = DocumentArrival.arriving(fraction: 0.3, detail: "25,2 / 83,9 Mo")
        XCTAssertEqual(sheet(attachment(served("pdf"))).awaiting(arrival, resume: {}).stage, .arriving(arrival))
        XCTAssertEqual(sheet(attachment(served("pdf"))).awaiting(.interrupted, resume: {}).stage, .arriving(.interrupted))
    }

    func test_stage_withoutArrival_showsTheDocument() throws {
        let document = attachment(served("pdf"))
        let address = try XCTUnwrap(MeeshyConfig.resolveMediaURL(document.fileUrl))
        XCTAssertEqual(sheet(document).stage, .document(address))
        XCTAssertEqual(sheet(document).awaiting(nil, resume: {}).stage, .document(address))
    }

    func test_stage_documentWithoutLocalPreview_neverWaits() throws {
        let workbook = attachment(served("xlsx"), name: "budget.xlsx", mimeType: "application/vnd.ms-excel")
        let address = try XCTUnwrap(MeeshyConfig.resolveMediaURL(workbook.fileUrl))
        XCTAssertEqual(sheet(workbook).awaiting(.interrupted, resume: {}).stage, .document(address))
        let page = attachment(served("html"), name: "page.html", mimeType: "text/html")
        XCTAssertEqual(sheet(page).awaiting(.interrupted, resume: {}).stage, .noPreview)
    }

    func test_offering_keepsTheArrival() {
        let waiting = sheet(attachment(served("pdf"))).awaiting(.interrupted, resume: {}).offering(nil)
        XCTAssertEqual(waiting.stage, .arriving(.interrupted))
    }

    func test_arrivingSheet_opensNoWebView() async throws {
        try await show(sheet(attachment(served("pdf"))).awaiting(.arriving(fraction: 0.3, detail: "25,2 / 83,9 Mo"), resume: {}))
        XCTAssertNil(webView(in: window), "La vue web téléchargerait le même fichier une seconde fois")
    }

    func test_sheetWithItsCopy_opensTheWebView() async throws {
        let document = attachment(served("txt"), name: "note.txt", mimeType: "text/plain")
        let address = try XCTUnwrap(MeeshyConfig.resolveMediaURL(document.fileUrl)).absoluteString
        await CacheCoordinator.shared.documents.store(Data("note".utf8), for: address)
        try await show(sheet(document).awaiting(nil, resume: {}))
        XCTAssertNotNil(webView(in: window))
        await CacheCoordinator.shared.documents.remove(for: address)
    }
}
