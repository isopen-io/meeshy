import XCTest
import SwiftUI
import UIKit
import Combine
@testable import MeeshyUI

/// **Une page du pager vertical = tout l'écran, bord à bord** (#24944).
///
/// Le pager est monté pour de bon dans une fenêtre qui a les marges sûres d'un
/// iPhone à îlot dynamique (haut 62, bas 34) — la forme du lecteur de réels,
/// qui ignore la zone sûre pour que son média aille bord à bord. Chaque page y
/// publie son cadre dans l'espace de la fenêtre : au repos, la page affichée
/// doit COUVRIR la fenêtre, ni plus courte (le réel suivant apparaîtrait sous
/// elle) ni décalée (le défilement serait à cheval sur deux réels).
@MainActor
final class AdaptiveVerticalPagerFullPageTests: XCTestCase {

    private struct Page: Identifiable { let id: String }

    private final class Frames {
        var byId: [String: CGRect] = [:]
    }

    private final class Selection: ObservableObject {
        @Published var id: String?
        init(_ id: String?) { self.id = id }
    }

    private struct Host: View {
        let pages: [Page]
        let frames: Frames
        @ObservedObject var selection: Selection

        var body: some View {
            ZStack {
                Color.black.ignoresSafeArea()
                AdaptiveVerticalPager(items: pages, currentPageID: $selection.id) { _, page in
                    Color.gray
                        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frames.byId[page.id] = $0 }
                }
                .ignoresSafeArea()
            }
        }
    }

    private let screen = CGRect(x: 0, y: 0, width: 402, height: 874)
    private let islandInsets = UIEdgeInsets(top: 62, left: 0, bottom: 34, right: 0)

    private func pages(_ count: Int) -> [Page] { (0..<count).map { Page(id: "p\($0)") } }

    private func mount(start: String?, frames: Frames, selection: Selection, insets: UIEdgeInsets? = nil) -> (UIWindow, UIHostingController<Host>) {
        let window = UIWindow(frame: screen)
        let host = UIHostingController(rootView: Host(pages: pages(8), frames: frames, selection: selection))
        host.additionalSafeAreaInsets = insets ?? islandInsets
        window.rootViewController = host
        window.isHidden = false
        settle(window)
        return (window, host)
    }

    private func settle(_ window: UIWindow) {
        for _ in 0..<6 {
            window.layoutIfNeeded()
            RunLoop.main.run(until: Date().addingTimeInterval(0.1))
        }
    }

    private func assertCoversTheWindow(_ frame: CGRect?, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        guard let frame else { return XCTFail("\(what) : la page n'a publié aucun cadre", file: file, line: line) }
        XCTAssertEqual(frame.minY, screen.minY, accuracy: 0.5, "\(what) : le haut de la page est le haut de l'écran (\(frame))", file: file, line: line)
        XCTAssertEqual(frame.height, screen.height, accuracy: 0.5, "\(what) : la page a la hauteur de l'écran (\(frame))", file: file, line: line)
        XCTAssertEqual(frame.width, screen.width, accuracy: 0.5, "\(what) : la page a la largeur de l'écran (\(frame))", file: file, line: line)
    }

    func test_firstPage_atRest_coversTheWholeWindow_underTheSafeArea() {
        let frames = Frames()
        let selection = Selection("p0")
        let (window, _) = mount(start: "p0", frames: frames, selection: selection)
        defer { window.isHidden = true }

        assertCoversTheWindow(frames.byId["p0"], "première page au repos")
    }

    func test_openedOnALaterPage_thatPage_coversTheWholeWindow() {
        let frames = Frames()
        let selection = Selection("p3")
        let (window, _) = mount(start: "p3", frames: frames, selection: selection)
        defer { window.isHidden = true }

        assertCoversTheWindow(frames.byId["p3"], "ouvert sur le 4e réel (depuis le fil)")
    }

    func test_movedToAnotherPage_thatPage_coversTheWholeWindow() {
        let frames = Frames()
        let selection = Selection("p0")
        let (window, _) = mount(start: "p0", frames: frames, selection: selection)
        defer { window.isHidden = true }

        selection.id = "p2"
        settle(window)

        assertCoversTheWindow(frames.byId["p2"], "après un passage au 3e réel")
    }

    func test_safeAreaChangesWhileOpen_thePageStillCoversTheWholeWindow() {
        let frames = Frames()
        let selection = Selection("p2")
        let (window, host) = mount(start: "p2", frames: frames, selection: selection)
        defer { window.isHidden = true }

        // La barre d'état masquée, le clavier d'une feuille ou une rotation
        // changent les marges sûres pendant que le lecteur est ouvert.
        host.additionalSafeAreaInsets = UIEdgeInsets(top: 0, left: 0, bottom: 0, right: 0)
        settle(window)
        host.additionalSafeAreaInsets = islandInsets
        settle(window)

        assertCoversTheWindow(frames.byId["p2"], "après un changement de marges sûres")
    }

    func test_restingOffset_isAnExactMultipleOfTheWindowHeight() throws {
        let frames = Frames()
        let selection = Selection("p3")
        let (window, host) = mount(start: "p3", frames: frames, selection: selection)
        defer { window.isHidden = true }

        let scroll = try XCTUnwrap(Self.firstScrollView(in: host.view), "le pager défile par un UIScrollView")
        let top = scroll.contentOffset.y + scroll.adjustedContentInset.top
        XCTAssertEqual(scroll.adjustedContentInset.top, 0, accuracy: 0.5, "aucune marge de contenu : la page 0 commence au bord haut")
        XCTAssertEqual(scroll.adjustedContentInset.bottom, 0, accuracy: 0.5, "aucune marge de contenu en bas")
        XCTAssertEqual(top, 3 * screen.height, accuracy: 0.5, "au repos sur la 4e page, le décalage est 3 × la hauteur de l'écran")
    }

    // MARK: - Le conteneur change de hauteur pendant la lecture

    private final class Band: ObservableObject {
        @Published var height: CGFloat
        init(_ height: CGFloat) { self.height = height }
    }

    /// La racine de l'app pose ses bandeaux (appel, mini-lecteur, bannière du
    /// joueur) AU-DESSUS du contenu, dans une pile qui comprime son cadre :
    /// le pager change de hauteur quand l'un d'eux entre ou sort.
    private struct BandedHost: View {
        let pages: [Page]
        let frames: Frames
        @ObservedObject var selection: Selection
        @ObservedObject var band: Band

        var body: some View {
            VStack(spacing: 0) {
                Color.red.frame(height: band.height)
                ZStack {
                    Color.black
                    AdaptiveVerticalPager(items: pages, currentPageID: $selection.id) { _, page in
                        Color.gray
                            .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frames.byId[page.id] = $0 }
                    }
                }
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { frames.byId["pager"] = $0 }
            }
            .ignoresSafeArea()
        }
    }

    func test_containerHeightChangesWhileRestingOnAPage_thePageStillFillsTheContainer() {
        let frames = Frames()
        let selection = Selection("p3")
        let band = Band(110)
        let window = UIWindow(frame: screen)
        let host = UIHostingController(rootView: BandedHost(pages: pages(8), frames: frames, selection: selection, band: band))
        host.additionalSafeAreaInsets = islandInsets
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        settle(window)

        let banded = frames.byId["p3"]
        XCTAssertEqual(banded?.minY ?? -1, 110, accuracy: 0.5, "précondition : sous le bandeau, la page commence sous lui — page \(String(describing: banded)), pager \(String(describing: frames.byId["pager"]))")

        // Le bandeau sort (la bannière du joueur cède la place aux réels).
        band.height = 0
        settle(window)
        assertCoversTheWindow(frames.byId["p3"], "le bandeau sorti, la page posée remplit de nouveau tout l'écran")

        // Il revient (un mini-lecteur audio, une pilule d'appel).
        band.height = 64
        settle(window)
        let back = frames.byId["p3"]
        XCTAssertEqual(back?.minY ?? -1, 64, accuracy: 0.5, "la page posée suit le haut du conteneur (\(String(describing: back)))")
        XCTAssertEqual(back?.height ?? -1, screen.height - 64, accuracy: 0.5, "et en prend toute la hauteur")
    }

    func test_reachedByTheFinger_thenContainerGrows_thePageStillFillsTheContainer() throws {
        let frames = Frames()
        let selection = Selection("p0")
        let band = Band(110)
        let window = UIWindow(frame: screen)
        let host = UIHostingController(rootView: BandedHost(pages: pages(8), frames: frames, selection: selection, band: band))
        host.additionalSafeAreaInsets = islandInsets
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        settle(window)

        // Le doigt a posé le défilement sur la 3e page (deux balayages).
        let scroll = try XCTUnwrap(Self.firstScrollView(in: host.view))
        scroll.setContentOffset(CGPoint(x: 0, y: 2 * (screen.height - 110)), animated: false)
        settle(window)
        XCTAssertEqual(frames.byId["p2"]?.minY ?? -1, 110, accuracy: 0.5, "précondition : posé sur la 3e page")

        band.height = 0
        settle(window)
        assertCoversTheWindow(frames.byId["p2"], "le bandeau sorti après deux balayages, la page posée remplit tout l'écran")
    }

    private static func firstScrollView(in view: UIView) -> UIScrollView? {
        if let scroll = view as? UIScrollView { return scroll }
        for sub in view.subviews { if let found = firstScrollView(in: sub) { return found } }
        return nil
    }
}
