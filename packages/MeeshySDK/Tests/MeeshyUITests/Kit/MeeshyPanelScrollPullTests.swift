import UIKit
import MapKit
import XCTest
@testable import MeeshyUI

/// **Le défilement d'une page tire le panneau** (#26178) : vers le haut quand il est posé, vers le bas quand il est
/// étendu et la liste en haut. Partout ailleurs, la liste défile.
@MainActor
final class MeeshyPanelScrollPullTests: XCTestCase {
    private let down = CGPoint(x: 4, y: 300), up = CGPoint(x: 4, y: -300), side = CGPoint(x: 300, y: 40)

    private struct Page {
        let zone: MeeshyPanelScrollPullView
        let list: UIScrollView
        let row: UIView
    }

    /// La zone des pages et une liste de la même taille, comme le panneau les pose.
    private func page(grows: Bool, shrinks: Bool, listHeight: CGFloat = 600) -> Page {
        let host = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 800))
        let zone = MeeshyPanelScrollPullView()
        zone.frame = CGRect(x: 0, y: 200, width: 400, height: 600)
        zone.pull = MeeshyPanelScrollPull(grows: grows, shrinks: shrinks, move: { _ in }, end: {})
        let list = UIScrollView(frame: CGRect(x: 0, y: 200, width: 400, height: listHeight))
        list.contentInsetAdjustmentBehavior = .never
        list.contentInset.top = 44
        list.contentSize = CGSize(width: 400, height: 2_000)
        list.contentOffset.y = -44
        let row = UIView(frame: CGRect(x: 0, y: 0, width: 400, height: 60))
        list.addSubview(row)
        host.addSubview(zone)
        host.addSubview(list)
        return Page(zone: zone, list: list, row: row)
    }

    private func takes(_ page: Page, _ velocity: CGPoint) -> Bool {
        page.zone.takes(velocity: velocity, scrolls: page.zone.pageScrolls(under: page.row))
    }

    func test_whole_listAtTop_pulledDown_shrinks() {
        let whole = page(grows: false, shrinks: true)
        XCTAssertTrue(takes(whole, down))
        XCTAssertFalse(takes(whole, up), "vers le haut, la liste défile")
        XCTAssertFalse(takes(whole, side), "de côté, on change d'onglet")
    }

    func test_whole_listScrolled_keepsItsScroll() {
        let whole = page(grows: false, shrinks: true)
        whole.list.contentOffset.y = 200
        XCTAssertFalse(takes(whole, down))
    }

    func test_placed_scrolledUp_grows_downKeepsItsScroll() {
        let placed = page(grows: true, shrinks: false)
        XCTAssertTrue(takes(placed, up))
        XCTAssertFalse(takes(placed, down))
        XCTAssertFalse(takes(placed, side))
    }

    func test_chipRowOrMap_isNotAPage() {
        let chips = page(grows: true, shrinks: true, listHeight: 44)
        XCTAssertFalse(takes(chips, up), "la rangée de puces tire déjà par la zone de titre")
        let placed = page(grows: true, shrinks: true)
        let map = MKMapView(frame: placed.row.bounds)
        placed.row.addSubview(map)
        XCTAssertTrue(placed.zone.pageScrolls(under: map).isEmpty, "une carte garde ses gestes")
    }

    /// Une ligne à actions se glisse avant de changer d'onglet : son geste passe devant celui des pages.
    func test_rowSwipe_goesBeforeThePages() {
        let list = UIScrollView(), pages = UIScrollView(), swipe = UIPanGestureRecognizer()
        list.addGestureRecognizer(swipe)
        XCTAssertEqual(MeeshyPanelRowSwipe.swipes(of: list), [swipe], "le défilement de la liste n'en est pas un")
        XCTAssertEqual(MeeshyPanelRowSwipe.pairs(in: [list, pages]).map(\.row), [swipe])
        XCTAssertEqual(MeeshyPanelRowSwipe.pairs(in: [list, pages]).map(\.pages), [pages.panGestureRecognizer])
        XCTAssertTrue(MeeshyPanelRowSwipe.pairs(in: [pages]).isEmpty, "une page sans liste garde ses gestes")
    }

    func test_withoutAPanelToPull_everythingScrolls() {
        let alone = page(grows: true, shrinks: true)
        alone.zone.pull = nil
        XCTAssertFalse(takes(alone, up))
        XCTAssertFalse(takes(alone, down))
    }

    /// Une seule pose, sur la zone des pages : aucun onglet ne peut l'oublier.
    func test_everyTab_isServedByTheOnePlace() throws {
        let kit = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/MeeshyUI/Kit")
        let panel = try String(contentsOf: kit.appendingPathComponent("MeeshyAddPanel.swift"), encoding: .utf8)
        XCTAssertEqual(panel.components(separatedBy: ".meeshyPanelScrollPulls()").count, 2)
    }

    /// Le champ des stickers floute sous sa capsule, jamais sur toute la largeur : le panneau garde un seul fond.
    func test_floatingSearch_blursItsCapsuleOnly() throws {
        let ui = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Sources/MeeshyUI/Story")
        let flat = try String(contentsOf: ui.appendingPathComponent("StickerPickerView+Flat.swift"), encoding: .utf8)
        let search = try XCTUnwrap(flat.components(separatedBy: "struct StickerFlatFloatingSearch: View {").last)
        XCTAssertTrue(search.contains(".background(.regularMaterial, in: Capsule())"))
        XCTAssertFalse(search.contains("Rectangle()"))
    }
}
