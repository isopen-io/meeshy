import XCTest
import MeeshySDK
@testable import Meeshy

/// La loi de la grille de médias (#25144, décision porteur 2026-12-20 : « les
/// grilles de médias suivent les ratios de leurs pièces »), HORS vecteurs.
///
/// `MediaGridLayoutVectorTests` rejoue les dix-neuf cas écrits à la main que les
/// trois plateformes partagent ; ce qui suit garde ce qu'un cas écrit ne peut
/// pas tenir : les constantes de la loi, le rapport retenu pour une pièce
/// (inconnu, nul, négatif, non fini, extrême), les propriétés géométriques sur
/// un balayage de largeurs et de rapports (toute grille reste dans sa boîte,
/// aucune case n'en chevauche une autre, la grille remplit sa largeur et sa
/// hauteur), et le pont entre une pièce jointe et le rapport que la loi lit.
final class MediaGridLayoutTests: XCTestCase {

    private let epsilon: CGFloat = 1e-9

    // MARK: - Constantes de la loi

    /// Les constantes que les trois plateformes écrivent à l'identique
    /// (`MEDIA_GRID_*` de `media-grid.ts`).
    func test_constants_matchTheSharedLaw() {
        XCTAssertEqual(MediaGridLayout.defaultSpacing, 2)
        XCTAssertEqual(MediaGridLayout.fallbackRatio, 4.0 / 3.0, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.minRatio, 0.6, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.maxRatio, 1.8, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.maxCells, 4)
    }

    // MARK: - Le rapport retenu pour une pièce

    func test_retainedRatio_keepsAKnownRatioInsideTheBounds() {
        XCTAssertEqual(MediaGridLayout.retainedRatio(0.75), 0.75, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.retainedRatio(1), 1, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.retainedRatio(16.0 / 9.0), 16.0 / 9.0, accuracy: epsilon)
    }

    /// Les bornes sont INCLUSES : un rapport de 0,6 ou de 1,8 est gardé tel quel.
    func test_retainedRatio_boundsAreInclusive() {
        XCTAssertEqual(MediaGridLayout.retainedRatio(0.6), 0.6, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.retainedRatio(1.8), 1.8, accuracy: epsilon)
    }

    /// Au-delà de [0,6 ; 1,8] un média n'est plus une vignette mais une bande.
    func test_retainedRatio_clampsAnExtremeRatio() {
        XCTAssertEqual(MediaGridLayout.retainedRatio(0.2), 0.6, accuracy: epsilon)
        XCTAssertEqual(MediaGridLayout.retainedRatio(5), 1.8, accuracy: epsilon)
    }

    /// Un rapport inconnu, nul, négatif ou non fini vaut 4/3 — jamais la borne
    /// la plus proche : l'infini n'est pas « très large », il est inconnu.
    func test_retainedRatio_unknownZeroNegativeOrNotFinite_isFourByThree() {
        let unknown: [CGFloat?] = [nil, 0, -1, -0.5, CGFloat.nan, CGFloat.infinity, -CGFloat.infinity]
        for ratio in unknown {
            XCTAssertEqual(MediaGridLayout.retainedRatio(ratio), 4.0 / 3.0, accuracy: epsilon, "rapport \(String(describing: ratio))")
        }
    }

    // MARK: - make : l'interstice et la coupe à quatre pièces

    func test_make_withoutSpacing_usesTheDefaultInterstice() {
        let ratios: [CGFloat?] = [nil, 0.75, 1.5]
        XCTAssertEqual(
            MediaGridLayout.make(width: 300, ratios: ratios),
            MediaGridLayout.make(width: 300, ratios: ratios, spacing: MediaGridLayout.defaultSpacing)
        )
    }

    /// Un interstice de 4 retire 4 de la largeur utile et pose la seconde case
    /// 4 points après la première — pas 2.
    func test_make_aWiderInterstice_separatesTheCellsByIt() throws {
        let grid = try XCTUnwrap(MediaGridLayout.make(width: 300, ratios: [4.0 / 3.0, 0.75], spacing: 4))
        XCTAssertEqual(grid.cells[1].x, grid.cells[0].width + 4, accuracy: epsilon)
        XCTAssertEqual(grid.cells[0].width + 4 + grid.cells[1].width, 300, accuracy: epsilon)
    }

    /// Seules les quatre premières pièces comptent : le « +N » est à l'appelant.
    func test_make_ignoresEveryPieceBeyondTheFourth() {
        let four: [CGFloat?] = [0.75, 1.5, 1, 1.2]
        let seven: [CGFloat?] = [0.75, 1.5, 1, 1.2, 0.3, 3, nil]
        XCTAssertEqual(MediaGridLayout.make(width: 300, ratios: four), MediaGridLayout.make(width: 300, ratios: seven))
    }

    func test_make_refusesWhatIsNotAGrid() {
        XCTAssertNil(MediaGridLayout.make(width: 300, ratios: []))
        XCTAssertNil(MediaGridLayout.make(width: 300, ratios: [1.5]))
        XCTAssertNil(MediaGridLayout.make(width: 0, ratios: [1.5, 1.5]))
        XCTAssertNil(MediaGridLayout.make(width: -10, ratios: [1.5, 1.5]))
    }

    // MARK: - Propriétés géométriques sur un balayage

    /// Toute grille, quels que soient la largeur (249 est celle d'un iPhone 16 Pro
    /// dans le Fil) et les rapports de ses pièces — inconnus, extrêmes, carrés,
    /// paysages, portraits : ses cases restent dans sa boîte, ne se chevauchent
    /// pas, et la grille remplit sa largeur ET sa hauteur (aucun trou ne reste
    /// en bas ou à droite).
    func test_make_everyGrid_staysInsideItsBox_neverOverlaps_andFillsIt() {
        let widths: [CGFloat] = [120, 249, 300]
        let aspects: [CGFloat?] = [nil, 0.2, 0.6, 0.75, 1, 4.0 / 3.0, 16.0 / 9.0, 1.8, 5]

        for width in widths {
            for count in 2...5 {
                for seed in aspects.indices {
                    let ratios: [CGFloat?] = (0..<count).map { aspects[($0 * 3 + seed) % aspects.count] }
                    assertWellFormed(
                        MediaGridLayout.make(width: width, ratios: ratios),
                        width: width,
                        pieces: count,
                        context: "largeur \(width), rapports \(ratios)"
                    )
                }
            }
        }
    }

    private func assertWellFormed(
        _ grid: MediaGridLayout?,
        width: CGFloat,
        pieces: Int,
        context: String,
        file: StaticString = #filePath,
        line: UInt = #line
    ) {
        guard let grid else {
            XCTFail("[\(context)] la loi rend nil pour \(pieces) pièces", file: file, line: line)
            return
        }
        XCTAssertEqual(grid.cells.count, min(pieces, MediaGridLayout.maxCells), "[\(context)] nombre de cases", file: file, line: line)

        for cell in grid.cells {
            XCTAssertGreaterThanOrEqual(cell.x, -epsilon, "[\(context)] x", file: file, line: line)
            XCTAssertGreaterThanOrEqual(cell.y, -epsilon, "[\(context)] y", file: file, line: line)
            XCTAssertGreaterThan(cell.width, 0, "[\(context)] largeur", file: file, line: line)
            XCTAssertGreaterThan(cell.height, 0, "[\(context)] hauteur", file: file, line: line)
            XCTAssertLessThanOrEqual(cell.x + cell.width, width + epsilon, "[\(context)] déborde à droite", file: file, line: line)
            XCTAssertLessThanOrEqual(cell.y + cell.height, grid.height + epsilon, "[\(context)] déborde en bas", file: file, line: line)
        }

        for first in grid.cells.indices {
            for second in grid.cells.indices where second > first {
                XCTAssertFalse(
                    overlap(grid.cells[first], grid.cells[second]),
                    "[\(context)] les cases \(first) et \(second) se chevauchent",
                    file: file, line: line
                )
            }
        }

        let right = grid.cells.map { $0.x + $0.width }.max() ?? 0
        let bottom = grid.cells.map { $0.y + $0.height }.max() ?? 0
        XCTAssertEqual(right, width, accuracy: epsilon, "[\(context)] la grille ne remplit pas sa largeur", file: file, line: line)
        XCTAssertEqual(bottom, grid.height, accuracy: epsilon, "[\(context)] la grille ne remplit pas sa hauteur", file: file, line: line)
    }

    private func overlap(_ first: MediaGridCell, _ second: MediaGridCell) -> Bool {
        let horizontal = first.x < second.x + second.width - epsilon && second.x < first.x + first.width - epsilon
        let vertical = first.y < second.y + second.height - epsilon && second.y < first.y + first.height - epsilon
        return horizontal && vertical
    }

    // MARK: - Le pont entre une pièce jointe et le rapport que la loi lit

    private func makeAttachment(id: String, width: Int?, height: Int?) -> MessageAttachment {
        MeeshyMessageAttachment(id: id, mimeType: "image/jpeg", fileUrl: "https://x/\(id).jpg",
                                width: width, height: height, uploadedBy: "u")
    }

    /// Chaque pièce garde le rapport de SON média : largeur ÷ hauteur déclarées.
    func test_ratiosOfAttachments_followTheDeclaredSizeOfEachPiece() {
        let items = [
            makeAttachment(id: "a", width: 1920, height: 1080),
            makeAttachment(id: "b", width: 1080, height: 1920),
            makeAttachment(id: "c", width: 1000, height: 1000)
        ]
        let ratios = MediaGridLayout.ratios(of: items)

        XCTAssertEqual(ratios.count, 3)
        XCTAssertEqual(ratios[0] ?? 0, 16.0 / 9.0, accuracy: epsilon)
        XCTAssertEqual(ratios[1] ?? 0, 9.0 / 16.0, accuracy: epsilon)
        XCTAssertEqual(ratios[2] ?? 0, 1, accuracy: epsilon)
    }

    /// Une taille inconnue, nulle ou négative ne devine rien : la pièce est
    /// `nil`, et c'est la loi qui lui donne 4/3.
    func test_ratiosOfAttachments_anUnknownOrDegenerateSize_isNil() {
        let items = [
            makeAttachment(id: "a", width: nil, height: nil),
            makeAttachment(id: "b", width: 1920, height: nil),
            makeAttachment(id: "c", width: 0, height: 1080),
            makeAttachment(id: "d", width: 1920, height: 0),
            makeAttachment(id: "e", width: -4, height: 3)
        ]
        let ratios = MediaGridLayout.ratios(of: items)

        XCTAssertEqual(ratios.count, 5)
        XCTAssertTrue(ratios.allSatisfy { $0 == nil }, "une taille inconnue ou dégénérée ne produit aucun rapport")
    }

    /// Toutes les pièces passent le pont, y compris celles au-delà de la
    /// quatrième : c'est le nombre de pièces qui dit le « +N ».
    func test_ratiosOfAttachments_keepsEveryPiece_soTheOverflowCanBeCounted() {
        let items = (0..<7).map { makeAttachment(id: "p\($0)", width: 400, height: 300) }
        XCTAssertEqual(MediaGridLayout.ratios(of: items).count, 7)
    }

    // MARK: - Le « +N » appartient à l'appelant

    func test_hiddenCount_isZeroUpToFourPieces_thenCountsTheRest() {
        XCTAssertEqual(MediaGridLayout.hiddenCount(pieces: 0), 0)
        XCTAssertEqual(MediaGridLayout.hiddenCount(pieces: 2), 0)
        XCTAssertEqual(MediaGridLayout.hiddenCount(pieces: 4), 0)
        XCTAssertEqual(MediaGridLayout.hiddenCount(pieces: 5), 1)
        XCTAssertEqual(MediaGridLayout.hiddenCount(pieces: 7), 3)
    }
}
