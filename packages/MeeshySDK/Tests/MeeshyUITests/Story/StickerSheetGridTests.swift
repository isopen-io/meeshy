import XCTest
@testable import MeeshyUI

/// **#22882 — dans la feuille, les stickers se touchent et prennent toute la
/// largeur de leur colonne.** La règle est pure : elle se mesure sans monter
/// la feuille.
final class StickerSheetGridTests: XCTestCase {

    /// Les largeurs de contenu d'un téléphone : l'écran moins les deux marges
    /// de 20 pt de la feuille, du plus étroit (375) au plus large (440).
    private static let phoneWidths: [CGFloat] = [335, 350, 353, 362, 390, 400]

    // MARK: - Les colonnes

    func test_columns_aPhoneShowsThree() {
        for width in Self.phoneWidths + [280, 420] {
            XCTAssertEqual(StickerSheetGrid.columns(contentWidth: width), 3, "\(width)")
        }
    }

    func test_columns_aWideSheetAddsColumnsRatherThanGiantCells() {
        XCTAssertEqual(StickerSheetGrid.columns(contentWidth: 421), 4)
        XCTAssertEqual(StickerSheetGrid.columns(contentWidth: 700), 5)
        XCTAssertEqual(StickerSheetGrid.columns(contentWidth: 984), 8)
    }

    // MARK: - Le côté d'une case

    func test_cellSide_cellsShareTheWholeWidth_withNothingBetweenThem() {
        for width in Self.phoneWidths + [421, 700, 984] {
            let columns = CGFloat(StickerSheetGrid.columns(contentWidth: width))
            let side = StickerSheetGrid.cellSide(contentWidth: width)

            XCTAssertLessThanOrEqual(side * columns, width, "\(width)")
            XCTAssertGreaterThan(side * columns, width - columns, "\(width) : moins d'un point perdu par colonne")
        }
    }

    func test_cellSide_isLargerThanYesterdayOnEveryPhone() {
        for width in Self.phoneWidths {
            XCTAssertGreaterThan(StickerSheetGrid.cellSide(contentWidth: width), 96, "\(width)")
        }
    }

    func test_cellSide_neverExceedsTheLargestCell() {
        for width in stride(from: CGFloat(300), through: 1400, by: 7) {
            XCTAssertLessThanOrEqual(
                StickerSheetGrid.cellSide(contentWidth: width), StickerSheetGrid.largestCellSide, "\(width)")
        }
    }

    func test_cellSide_isAWholeNumberOfPoints() {
        for width in Self.phoneWidths {
            let side = StickerSheetGrid.cellSide(contentWidth: width)
            XCTAssertEqual(side, side.rounded(), "\(width)")
        }
    }

    // MARK: - Avant la mesure

    func test_unmeasuredSheet_hasADefaultGrid() {
        for width: CGFloat? in [nil, 0, -12] {
            XCTAssertEqual(StickerSheetGrid.columns(contentWidth: width), StickerSheetGrid.minimumColumns)
            XCTAssertEqual(StickerSheetGrid.cellSide(contentWidth: width), StickerSheetGrid.unmeasuredCellSide)
        }
    }

    // MARK: - L'image fixe

    /// Une case plus grande garde la netteté d'hier, et une petite case ne la perd pas.
    func test_stillPixelCap_followsTheCell_andNeverDropsBelowYesterday() {
        XCTAssertEqual(StickerSheetGrid.stillPixelCap(cellSide: 96), 180)
        XCTAssertEqual(StickerSheetGrid.stillPixelCap(cellSide: 80), 180)
        XCTAssertEqual(StickerSheetGrid.stillPixelCap(cellSide: 128), 240)
    }
}
