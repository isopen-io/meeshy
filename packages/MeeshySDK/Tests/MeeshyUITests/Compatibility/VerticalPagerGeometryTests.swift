import XCTest
import CoreGraphics
@testable import MeeshyUI

/// **Une page du pager vertical a la hauteur du PAGER, et le repos tombe sur
/// un bord de page** (#24944).
final class VerticalPagerGeometryTests: XCTestCase {

    private let ids = ["a", "b", "c", "d", "e"]

    func test_pageSize_isThePagersOwnFrame_neverTheWindow() {
        let underABand = CGSize(width: 402, height: 764)
        XCTAssertEqual(VerticalPagerGeometry.pageSize(pagerFrame: underABand), underABand,
                       "sous un bandeau qui comprime le pager, la page suit le pager : sinon le paging avance de 764 pendant que les pages en font 874")
    }

    func test_pageSize_isEmptyUntilThePagerIsMeasured() {
        XCTAssertEqual(VerticalPagerGeometry.pageSize(pagerFrame: .zero), .zero)
        XCTAssertEqual(VerticalPagerGeometry.pageSize(pagerFrame: CGSize(width: -1, height: 300)), .zero,
                       "une mesure négative n'est pas une taille")
    }

    func test_anchorAfterResize_keepsTheDisplayedPage() {
        XCTAssertEqual(VerticalPagerGeometry.anchorAfterResize(currentId: "c", ids: ids), "c")
    }

    func test_anchorAfterResize_withoutADisplayedPageInTheSuite_anchorsNothing() {
        XCTAssertNil(VerticalPagerGeometry.anchorAfterResize(currentId: nil, ids: ids))
        XCTAssertNil(VerticalPagerGeometry.anchorAfterResize(currentId: "gone", ids: ids), "un réel retiré de la suite ne se réancre pas")
        XCTAssertNil(VerticalPagerGeometry.anchorAfterResize(currentId: "a", ids: []))
    }
}
