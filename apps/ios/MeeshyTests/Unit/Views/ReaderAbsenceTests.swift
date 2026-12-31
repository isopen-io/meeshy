import MeeshySDK
import UIKit
import XCTest
@testable import Meeshy

/// #26647 — le socket vit encore quelques secondes après le départ : ce qu'il livre à la conversation restée ouverte
/// n'est lu par personne, et aucun accusé de lecture ne doit partir pour lui.
@MainActor
final class ReaderAbsenceTests: XCTestCase {

    private final class Rows: NSObject, UICollectionViewDataSource {
        func collectionView(_ list: UICollectionView, numberOfItemsInSection section: Int) -> Int { 1 }
        func collectionView(_ list: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
            list.dequeueReusableCell(withReuseIdentifier: "row", for: indexPath)
        }
    }

    override func tearDown() async throws {
        ReaderAbsence.setAway(false)
        try await super.tearDown()
    }

    private func makeList(_ rows: Rows) -> UICollectionView {
        let list = UICollectionView(frame: CGRect(x: 0, y: 0, width: 300, height: 300),
                                    collectionViewLayout: UICollectionViewFlowLayout())
        list.register(UICollectionViewCell.self, forCellWithReuseIdentifier: "row")
        list.dataSource = rows
        list.layoutIfNeeded()
        return list
    }

    func test_rowMountedWhileAway_isNotRead_thenReadsOnReturn() {
        let rows = Rows()
        let list = makeList(rows)
        var seen = SeenMessageAccumulator(dwellMs: 300)
        ReaderAbsence.setAway(true, at: 1_000)
        seen.appeared("m1", at: 2_000)

        MessageListHiddenRows(list: list).sync(&seen, at: 3_000) { _ in "m1" }
        XCTAssertEqual(seen.promoteAndDrain(at: 9_000), [], "personne ne l'a vu")

        ReaderAbsence.setAway(false)
        MessageListHiddenRows(list: list).sync(&seen, at: 10_000) { _ in "m1" }
        XCTAssertEqual(seen.drain(at: 10_300), ["m1"])
        withExtendedLifetime(rows) {}
    }

    /// Le départ signale tout de suite ce qui était à l'écran : cette lecture-là reste due.
    func test_rowOnScreenBeforeLeaving_isStillReported() {
        let rows = Rows()
        let list = makeList(rows)
        var seen = SeenMessageAccumulator(dwellMs: 300)
        seen.appeared("m1", at: 900)
        ReaderAbsence.setAway(true, at: 1_000)

        MessageListHiddenRows(list: list).sync(&seen, at: 1_050) { _ in "m1" }

        XCTAssertEqual(seen.promoteAndDrain(at: 1_050), ["m1"])
        withExtendedLifetime(rows) {}
    }

    func test_leavingTwice_keepsTheFirstInstant() {
        ReaderAbsence.setAway(true, at: 1_000)
        ReaderAbsence.setAway(true, at: 2_000)
        XCTAssertEqual(ReaderAbsence.since, 1_000)
    }
}
