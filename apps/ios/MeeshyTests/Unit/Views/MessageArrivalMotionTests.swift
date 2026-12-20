import UIKit
import XCTest
@testable import Meeshy

/// #11223 — décision porteur 2026-10-24 : seul le DERNIER message arrivé s'anime
/// à son entrée dans le fil. Un lot chargé d'un coup (premier rendu, pagination,
/// rattrapage de reconnexion) apparaît sans animation, et « Réduire les
/// animations » coupe tout. Même énoncé que le web (`lib/view/arrival-motion.ts`).
final class MessageArrivalMotionTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func ago(_ seconds: TimeInterval) -> Date {
        now.addingTimeInterval(-seconds)
    }

    /// Le fil du plus récent au plus ancien, comme `MessageListSnapshotPrep.messageItems`.
    private let history = ["c", "b", "a"]

    private func dates(_ pairs: [String: TimeInterval]) -> (String) -> Date? {
        let base: [String: TimeInterval] = ["a": 600, "b": 500, "c": 400]
        let all = base.merging(pairs) { _, new in new }
        return { key in all[key].map { self.ago($0) } }
    }

    private func animated(
        previous: Set<String>,
        newestFirst: [String],
        createdAt: (String) -> Date?,
        reduceMotion: Bool = false
    ) -> String? {
        MessageArrivalMotion.animated(
            previous: previous,
            newestFirst: newestFirst,
            createdAt: createdAt,
            now: now,
            reduceMotion: reduceMotion
        )
    }

    // MARK: - La règle

    func test_animated_oneRealtimeArrival_animatesIt() {
        XCTAssertEqual(
            animated(previous: Set(history), newestFirst: ["d"] + history, createdAt: dates(["d": 1])),
            "d"
        )
    }

    func test_animated_fiveArrivalsAtOnce_animatesOnlyTheNewest() {
        let burst = ["h", "g", "f", "e", "d"]
        let createdAt = dates(["d": 3, "e": 3, "f": 2, "g": 2, "h": 1])
        XCTAssertEqual(animated(previous: Set(history), newestFirst: burst + history, createdAt: createdAt), "h")
    }

    func test_animated_olderPagePrepended_animatesNothing() {
        let createdAt = dates(["x": 9_000, "y": 8_000])
        XCTAssertNil(animated(previous: Set(history), newestFirst: history + ["y", "x"], createdAt: createdAt))
    }

    func test_animated_firstRender_animatesNothing() {
        XCTAssertNil(animated(previous: [], newestFirst: ["d"] + history, createdAt: dates(["d": 1])))
    }

    func test_animated_entirelyNewWindow_isAFirstRender_animatesNothing() {
        let other = ["r", "q", "p"]
        let createdAt = dates(["p": 120, "q": 60, "r": 1])
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: Set(history), newestFirst: other, createdAt: createdAt, now: now),
            .firstRender
        )
        XCTAssertNil(animated(previous: Set(history), newestFirst: other, createdAt: createdAt))
    }

    func test_animated_reduceMotion_animatesNothing() {
        XCTAssertNil(animated(
            previous: Set(history),
            newestFirst: ["d"] + history,
            createdAt: dates(["d": 1]),
            reduceMotion: true
        ))
    }

    func test_animated_reconnectCatchUp_animatesNothing() {
        let createdAt = dates(["d": 300, "e": 200])
        XCTAssertNil(animated(previous: Set(history), newestFirst: ["e", "d"] + history, createdAt: createdAt))
    }

    func test_animated_nothingNew_animatesNothing() {
        XCTAssertNil(animated(previous: Set(history), newestFirst: history, createdAt: dates([:])))
    }

    // MARK: - La cause

    func test_cause_namesEachOfTheFourCauses() {
        let previous = Set(history)
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: [], newestFirst: history, createdAt: dates([:]), now: now),
            .firstRender
        )
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: previous, newestFirst: ["d"] + history, createdAt: dates(["d": 1]), now: now),
            .realtime
        )
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: previous, newestFirst: history + ["x"], createdAt: dates(["x": 9_000]), now: now),
            .pagination
        )
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: previous, newestFirst: ["d"] + history, createdAt: dates(["d": 3_600]), now: now),
            .catchUp
        )
    }

    func test_cause_nothingNew_isNil() {
        XCTAssertNil(MessageArrivalMotion.cause(previous: Set(history), newestFirst: history, createdAt: dates([:]), now: now))
    }

    func test_cause_freshnessWindowInclusiveAtItsEdge() {
        let previous = Set(history)
        let window = MessageArrivalMotion.freshnessWindow
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: previous, newestFirst: ["d"] + history, createdAt: dates(["d": window]), now: now),
            .realtime
        )
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: previous, newestFirst: ["d"] + history, createdAt: dates(["d": window + 1]), now: now),
            .catchUp
        )
    }

    func test_cause_deviceClockBehindServer_futureDateStaysRealtime() {
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: Set(history), newestFirst: ["d"] + history, createdAt: dates(["d": -5]), now: now),
            .realtime
        )
    }

    func test_cause_newestWithoutKnownDate_isCatchUp() {
        XCTAssertEqual(
            MessageArrivalMotion.cause(previous: Set(history), newestFirst: ["d"] + history, createdAt: { _ in nil }, now: now),
            .catchUp
        )
    }

    // MARK: - La cellule réalisée tard

    func test_playsOnDisplay_withinTheWindow_plays_beyond_doesNot() {
        let armedAt = now
        XCTAssertTrue(MessageArrivalMotion.playsOnDisplay(armedAt: armedAt, now: armedAt.addingTimeInterval(0.2)))
        XCTAssertFalse(MessageArrivalMotion.playsOnDisplay(
            armedAt: armedAt,
            now: armedAt.addingTimeInterval(MessageArrivalMotion.displayWindow + 0.1)
        ))
    }

    // MARK: - #25132 — la course de l'escorte est la hauteur FINALE de l'arrivée

    private func shift(displayed: CGFloat, estimated: CGFloat, viewport: CGFloat = 800, fitted: CGFloat) -> CGFloat {
        MessageArrivalMotion.escortShift(
            displayedHeight: displayed,
            estimatedHeight: estimated,
            viewportHeight: viewport,
            fittedHeight: { fitted }
        )
    }

    func test_escortShift_cellStillAtTheEstimate_isItsFittedHeight() {
        XCTAssertEqual(shift(displayed: 80, estimated: 80, fitted: 312), 312,
            "une photo portrait encore à l'estimation de 80 pousse ses voisines de 312, pas de 80")
        XCTAssertEqual(shift(displayed: 150, estimated: 150, fitted: 51), 51,
            "une rangée plate d'une ligne encore à 150 ne les pousse que de 51")
    }

    func test_escortShift_cellWithinHalfAPointOfTheEstimate_isStillUnmeasured() {
        XCTAssertEqual(shift(displayed: 80.4, estimated: 80, fitted: 200), 200)
    }

    func test_escortShift_cellAlreadyMeasured_keepsItsDisplayedHeight_withoutMeasuringAgain() {
        var measures = 0
        let result = MessageArrivalMotion.escortShift(
            displayedHeight: 212,
            estimatedHeight: 80,
            viewportHeight: 800,
            fittedHeight: { measures += 1; return 999 }
        )
        XCTAssertEqual(result, 212, "une hauteur qui diffère de l'estimation a déjà été mesurée par le layout : elle fait foi")
        XCTAssertEqual(measures, 0, "aucune seconde mesure quand la première est déjà posée")
    }

    func test_escortShift_degenerateMeasure_fallsBackToTheDisplayedHeight() {
        for fitted in [0, -12, CGFloat.nan, CGFloat.infinity] {
            XCTAssertEqual(shift(displayed: 80, estimated: 80, fitted: fitted), 80, "mesure \(fitted)")
        }
    }

    func test_escortShift_tallerThanTheViewport_isCappedToIt() {
        XCTAssertEqual(shift(displayed: 80, estimated: 80, viewport: 600, fitted: 1400), 600,
            "au-delà de la fenêtre, les voisines viennent de hors écran : la course ne va pas plus loin")
        XCTAssertEqual(shift(displayed: 1400, estimated: 80, viewport: 600, fitted: 0), 600)
    }

    func test_escortShift_unknownViewport_doesNotCap() {
        XCTAssertEqual(shift(displayed: 80, estimated: 80, viewport: 0, fitted: 1400), 1400)
    }

    func test_escortShift_nothingMeasurable_isZero() {
        XCTAssertEqual(shift(displayed: 0, estimated: 0, fitted: 0), 0)
        XCTAssertEqual(shift(displayed: 0, estimated: 80, fitted: 240), 0,
            "une cellule sans hauteur n'est pas « à l'estimation » : rien à escorter")
    }
}

/// #11223 — le CÂBLAGE de la loi, que `MessageArrivalMotionTests` ne voit pas :
/// l'animateur que le contrôleur tient pose bien l'entrée sur la couche de SA
/// cellule (et nulle part ailleurs), et le contrôleur l'arme à la pose puis la
/// joue au `willDisplay`. Retirer l'une des deux lignes, ou armer contre un
/// rendu précédent vide, rougit ici.
@MainActor
final class MessageArrivalAnimatorTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let history: [MessageListItem] = [.message(localId: "c"), .message(localId: "b"), .message(localId: "a")]
    private let arrival = MessageListItem.message(localId: "d")

    private func createdAt(_ ages: [String: TimeInterval]) -> (MessageListItem) -> Date? {
        { item in
            guard case .message(let localId) = item else { return nil }
            return ages[localId].map { self.now.addingTimeInterval(-$0) }
        }
    }

    private var datedHistory: (MessageListItem) -> Date? {
        createdAt(["a": 600, "b": 500, "c": 400, "d": 1, "z": 9000])
    }

    private func cell() -> UICollectionViewCell {
        UICollectionViewCell(frame: CGRect(x: 0, y: 0, width: 320, height: 44))
    }

    private func entrance(on cell: UICollectionViewCell) -> CAAnimation? {
        cell.layer.animation(forKey: MessageArrivalAnimator.animationKey)
    }

    private func armed(previous: [MessageListItem], next: [MessageListItem], reduceMotion: Bool = false) -> MessageArrivalAnimator {
        var animator = MessageArrivalAnimator()
        animator.arm(
            previous: Set(previous),
            newestFirst: next,
            createdAt: datedHistory,
            now: now,
            reduceMotion: reduceMotion
        )
        return animator
    }

    func test_play_realtimeArrival_addsTheEntranceOnItsCellOnly() {
        var animator = armed(previous: history, next: [arrival] + history)
        let other = cell()
        animator.play(on: other, item: history[0], now: now)
        XCTAssertNil(entrance(on: other), "seule la cellule du message arrivé reçoit l'entrée")
        let target = cell()
        animator.play(on: target, item: arrival, now: now)
        XCTAssertNotNil(entrance(on: target))
    }

    func test_play_realtimeArrival_escortsTheOlderRows_fromTheirFormerPlace() throws {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = cell()
        let neighbor = cell()
        animator.play(on: target, item: arrival, escorting: [neighbor, target], now: now)
        let escort = try XCTUnwrap(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey) as? CABasicAnimation,
                                   "la voisine poussée glisse, elle ne saute pas (#24827)")
        XCTAssertEqual(escort.keyPath, "transform.translation.y")
        XCTAssertTrue(escort.isAdditive, "une pose de layout en plein vol ne coupe pas l'escorte")
        XCTAssertEqual(escort.fromValue as? CGFloat, -target.bounds.height, "elle repart de sa place d'avant")
        XCTAssertNil(target.layer.animation(forKey: MessageArrivalAnimator.escortKey), "le message qui entre ne s'escorte pas lui-même")
    }

    /// #25132 — au `willDisplay`, la cellule peut encore porter l'ESTIMATION du
    /// layout. L'escorte lit alors ce que son contenu demande vraiment.
    func test_play_cellStillAtTheEstimate_escortsByItsFittedHeight() throws {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = FittingProbeCell(frame: CGRect(x: 0, y: 0, width: 320, height: 80))
        target.fittedHeight = 312
        let neighbor = cell()
        animator.play(on: target, item: arrival, escorting: [neighbor], estimate: 80, viewportHeight: 800, now: now)
        let escort = try XCTUnwrap(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey) as? CABasicAnimation)
        XCTAssertEqual(try XCTUnwrap(escort.fromValue as? CGFloat), -312, accuracy: 0.01,
            "la voisine repart de la hauteur FINALE de l'arrivée, pas de l'estimation de 80")
        XCTAssertEqual(target.measuredWidths, [320], "la mesure se prend à la largeur de la cellule réelle")
    }

    func test_play_cellAlreadyMeasured_escortsByItsDisplayedHeight_withoutMeasuringAgain() throws {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = FittingProbeCell(frame: CGRect(x: 0, y: 0, width: 320, height: 212))
        target.fittedHeight = 999
        let neighbor = cell()
        animator.play(on: target, item: arrival, escorting: [neighbor], estimate: 80, viewportHeight: 800, now: now)
        let escort = try XCTUnwrap(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey) as? CABasicAnimation)
        XCTAssertEqual(try XCTUnwrap(escort.fromValue as? CGFloat), -212, accuracy: 0.01)
        XCTAssertTrue(target.measuredWidths.isEmpty)
    }

    func test_play_noNeighborToEscort_measuresNothing() {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = FittingProbeCell(frame: CGRect(x: 0, y: 0, width: 320, height: 80))
        animator.play(on: target, item: arrival, escorting: [target], estimate: 80, viewportHeight: 800, now: now)
        XCTAssertNotNil(entrance(on: target))
        XCTAssertTrue(target.measuredWidths.isEmpty, "sans voisine à pousser, aucune mesure n'est payée")
    }

    /// Le témoin de bout en bout, à travers la VRAIE passe UIKit : layout de
    /// production (`MessageListLayout` + `MessageListSectionLayout`), estimation
    /// 100, arrivée de 240 pt insérée en tête par un snapshot sans animation.
    /// Quel que soit l'instant où UIKit pose la hauteur mesurée sur la cellule,
    /// la course de l'escorte doit égaler la hauteur que le layout garde.
    func test_play_throughARealInsertion_escortsByTheHeightTheLayoutSettlesOn() throws {
        let estimate: CGFloat = 100
        let layout = MessageListLayout { _, _ in
            MessageListSectionLayout.section(estimate: estimate, horizontalInset: 12)
        }
        let collectionView = UICollectionView(frame: CGRect(x: 0, y: 0, width: 390, height: 600), collectionViewLayout: layout)
        let arrival = self.arrival
        let registration = UICollectionView.CellRegistration<ConstrainedHeightCell, MessageListItem> { cell, _, item in
            cell.pose(height: item == arrival ? 240 : 60)
        }
        let dataSource = UICollectionViewDiffableDataSource<MessageListSection, MessageListItem>(
            collectionView: collectionView
        ) { collectionView, indexPath, item in
            collectionView.dequeueConfiguredReusableCell(using: registration, for: indexPath, item: item)
        }
        let probe = ArrivalProbe(estimate: estimate, now: now) { [weak dataSource] in dataSource?.itemIdentifier(for: $0) }
        collectionView.delegate = probe
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 600))
        window.addSubview(collectionView)
        window.makeKeyAndVisible()

        apply([.main: history], to: dataSource)
        collectionView.layoutIfNeeded()
        probe.animator.arm(previous: Set(history), newestFirst: [arrival] + history, createdAt: datedHistory, now: now, reduceMotion: false)
        apply([.main: [arrival] + history], to: dataSource)
        collectionView.layoutIfNeeded()

        let settled = try XCTUnwrap(layout.layoutAttributesForItem(at: IndexPath(item: 0, section: 0))).frame.height
        XCTAssertEqual(settled, 240, accuracy: 0.5, "précondition : le layout a mesuré l'arrivée à sa hauteur réelle")
        let escorts = collectionView.visibleCells.compactMap {
            $0.layer.animation(forKey: MessageArrivalAnimator.escortKey) as? CABasicAnimation
        }
        XCTAssertFalse(escorts.isEmpty, "les rangées poussées par l'arrivée sont escortées")
        for escort in escorts {
            XCTAssertEqual(try XCTUnwrap(escort.fromValue as? CGFloat), -settled, accuracy: 0.5,
                "la course est la hauteur finale (240), jamais l'estimation (100) — hauteurs lues au willDisplay : \(probe.displayedHeights)")
        }
    }

    private func apply(
        _ sections: [MessageListSection: [MessageListItem]],
        to dataSource: UICollectionViewDiffableDataSource<MessageListSection, MessageListItem>
    ) {
        var snapshot = NSDiffableDataSourceSnapshot<MessageListSection, MessageListItem>()
        snapshot.appendSections([.main])
        snapshot.appendItems(sections[.main] ?? [], toSection: .main)
        let done = expectation(description: "apply")
        dataSource.apply(snapshot, animatingDifferences: false) { done.fulfill() }
        wait(for: [done], timeout: 2)
    }

    func test_play_withoutArrival_escortsNothing() {
        var animator = armed(previous: history, next: history)
        let neighbor = cell()
        animator.play(on: cell(), item: history[0], escorting: [neighbor], now: now)
        XCTAssertNil(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey))
    }

    func test_play_isPlayedOnce_aReusedCellDoesNotReplayIt() {
        var animator = armed(previous: history, next: [arrival] + history)
        animator.play(on: cell(), item: arrival, now: now)
        let again = cell()
        animator.play(on: again, item: arrival, now: now)
        XCTAssertNil(entrance(on: again), "la même arrivée ne se rejoue pas à la réalisation suivante de sa cellule")
    }

    func test_play_firstRender_addsNothing() {
        var animator = armed(previous: [], next: [arrival] + history)
        let target = cell()
        animator.play(on: target, item: arrival, now: now)
        XCTAssertNil(entrance(on: target))
    }

    func test_play_olderPage_addsNothing() {
        let older = MessageListItem.message(localId: "z")
        var animator = armed(previous: history, next: history + [older])
        let target = cell()
        animator.play(on: target, item: older, now: now)
        XCTAssertNil(entrance(on: target))
    }

    func test_play_reduceMotion_addsNothing() {
        var animator = armed(previous: history, next: [arrival] + history, reduceMotion: true)
        let target = cell()
        animator.play(on: target, item: arrival, now: now)
        XCTAssertNil(entrance(on: target))
    }

    func test_play_cellRealizedPastTheDisplayWindow_addsNothing() {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = cell()
        animator.play(on: target, item: arrival, now: now.addingTimeInterval(MessageArrivalMotion.displayWindow + 0.1))
        XCTAssertNil(entrance(on: target))
    }

    func test_entrance_lastsTheTwinDuration_onTheTwinCurve_withoutOvershoot() {
        var animator = armed(previous: history, next: [arrival] + history)
        let target = cell()
        animator.play(on: target, item: arrival, now: now)
        XCTAssertEqual(entrance(on: target)?.duration ?? 0, MessageArrivalMotion.duration, accuracy: 0.0001)
        XCTAssertEqual(MessageArrivalMotion.timingControlPoints, [0.22, 1, 0.36, 1],
            "la courbe est celle du web (ARRIVAL_MOTION_CURVE) : même geste, même mouvement")
        XCTAssertTrue(MessageArrivalMotion.timingControlPoints.allSatisfy { $0 <= 1 }, "aucun dépassement : la cellule se pose sans rebond")
    }

    // MARK: - Le contrôleur arme à la pose et joue au willDisplay

    func test_controller_armsAgainstThePreviousPose_beforeNotingTheArrival() throws {
        let text = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/MessageListViewController+ApplySnapshot.swift")
        let arm = try XCTUnwrap(text.range(of: "arrivalMotion.arm(previous: previousSnapshotCount == 0 ? [] : previousItems, newestFirst: messageItems, store: store)"),
            "applySnapshot doit armer l'arrivée contre la pose PRÉCÉDENTE (vide au premier rendu)")
        let note = try XCTUnwrap(text.range(of: "noteArrival(messageItems: messageItems, previousItems: previousItems"))
        XCTAssertLessThan(arm.lowerBound, note.lowerBound, "l'armement précède noteArrival, qui avance la pose de référence")
    }

    func test_controller_playsTheArrivalOnTheCellAboutToBeDisplayed() throws {
        let text = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/MessageListViewController+ScrollDelegate.swift")
        let willDisplay = try XCTUnwrap(text.range(of: "willDisplay cell: UICollectionViewCell"))
        let play = try XCTUnwrap(text.range(of: "arrivalMotion.play(on: cell, item: dataSource.itemIdentifier(for: indexPath),"),
            "willDisplay doit jouer l'arrivée armée sur la cellule réalisée")
        XCTAssertLessThan(willDisplay.lowerBound, play.lowerBound)
        XCTAssertTrue(text.contains("escorting: arrivalEscort(above: indexPath, in: collectionView),"),
                      "les rangées déjà là escortent l'arrivée (#24827)")
        XCTAssertTrue(text.contains("estimate: currentRowHeightEstimate, viewportHeight: collectionView.bounds.height)"),
                      "l'escorte reçoit l'estimation SERVIE au layout et la fenêtre du fil (#25132)")
    }
}

/// Une cellule qui rend la hauteur qu'on lui dicte quand on la MESURE, et note
/// à quelle largeur on l'a mesurée.
@MainActor
private final class FittingProbeCell: UICollectionViewCell {
    var fittedHeight: CGFloat = 0
    private(set) var measuredWidths: [CGFloat] = []

    override func systemLayoutSizeFitting(
        _ targetSize: CGSize,
        withHorizontalFittingPriority horizontalFittingPriority: UILayoutPriority,
        verticalFittingPriority: UILayoutPriority
    ) -> CGSize {
        measuredWidths.append(targetSize.width)
        return CGSize(width: targetSize.width, height: fittedHeight)
    }
}

/// Une cellule self-sizing RÉELLE : sa hauteur est une contrainte de son
/// contenu, mesurée par UIKit comme celle d'une rangée du fil.
@MainActor
private final class ConstrainedHeightCell: UICollectionViewCell {
    private lazy var height: NSLayoutConstraint = {
        let constraint = contentView.heightAnchor.constraint(equalToConstant: 0)
        constraint.priority = UILayoutPriority(999)
        constraint.isActive = true
        return constraint
    }()

    func pose(height value: CGFloat) {
        height.constant = value
    }
}

/// Le délégué du harnais : il joue l'arrivée au `willDisplay`, en escortant les
/// rangées plus anciennes déjà à l'écran — le geste du contrôleur.
@MainActor
private final class ArrivalProbe: NSObject, UICollectionViewDelegate {
    var animator = MessageArrivalAnimator()
    private(set) var displayedHeights: [CGFloat] = []
    private let estimate: CGFloat
    private let now: Date
    private let item: (IndexPath) -> MessageListItem?

    init(estimate: CGFloat, now: Date, item: @escaping (IndexPath) -> MessageListItem?) {
        self.estimate = estimate
        self.now = now
        self.item = item
    }

    func collectionView(_ collectionView: UICollectionView, willDisplay cell: UICollectionViewCell, forItemAt indexPath: IndexPath) {
        displayedHeights.append(cell.bounds.height)
        let neighbors = collectionView.indexPathsForVisibleItems
            .filter { $0.section == indexPath.section && $0.item > indexPath.item }
            .compactMap { collectionView.cellForItem(at: $0) }
        animator.play(on: cell, item: item(indexPath), escorting: neighbors,
                      estimate: estimate, viewportHeight: collectionView.bounds.height, now: now)
    }
}
