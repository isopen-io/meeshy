import MeeshySDK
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
        let arm = try XCTUnwrap(text.range(of: "arrivalMotion.arm(previous: previousSnapshotCount == 0 ? [] : previousItems, newestFirst: messageItems, store: store,"),
            "applySnapshot doit armer l'arrivée contre la pose PRÉCÉDENTE (vide au premier rendu)")
        XCTAssertTrue(text.contains("landing: MessageSendLanding.Site(senderId: currentUserId, list: collectionView, usesFlatRow: readingMode.usesFlatRow))"),
            "l'armement reçoit le site d'où part un envoi : qui envoie, la barre de saisie, le bord de pose (#25133)")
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

/// #25133 — la LOI de l'envoi : mon message quitte la barre de saisie et se pose
/// à sa place finale d'un seul geste, dans les trois modes de lecture.
final class MessageSendLandingTests: XCTestCase {

    private func site(composer: CGFloat = 60, edge: MessageSendLanding.Edge = .right) -> MessageSendLanding.Site {
        MessageSendLanding.Site(senderId: "me", composerHeight: composer, edge: edge)
    }

    private func follows(
        arrived: Bool = true,
        typingAppeared: Bool = false,
        isLocalSend: Bool = false,
        isNearBottom: Bool = true,
        isFingerDown: Bool = false,
        isCoasting: Bool = false
    ) -> Bool {
        MessageSendLanding.followsThread(
            arrived: arrived,
            typingAppeared: typingAppeared,
            isLocalSend: isLocalSend,
            isNearBottom: isNearBottom,
            isFingerDown: isFingerDown,
            isCoasting: isCoasting
        )
    }

    // MARK: - Qui est « mon envoi »

    func test_isLocalSend_myMessageStillInFlight_isMySend() {
        for state in [MessageState.draft, .queued, .sending] {
            XCTAssertTrue(MessageSendLanding.isLocalSend(senderId: "me", viewerId: "me", state: state), "\(state)")
        }
    }

    func test_isLocalSend_myMessageAlreadyAcknowledged_cameFromAnotherDevice() {
        for state in [MessageState.sent, .delivered, .read, .failed] {
            XCTAssertFalse(MessageSendLanding.isLocalSend(senderId: "me", viewerId: "me", state: state),
                "\(state) : un message à moi déjà accusé n'est pas parti de CETTE barre de saisie")
        }
    }

    func test_isLocalSend_someoneElse_orUnknownViewer_isNot() {
        XCTAssertFalse(MessageSendLanding.isLocalSend(senderId: "peer", viewerId: "me", state: .sending))
        XCTAssertFalse(MessageSendLanding.isLocalSend(senderId: "", viewerId: "", state: .sending),
            "deux identités vides ne font pas un envoi")
    }

    // MARK: - Mon envoi ramène toujours le fil en bas

    func test_followsThread_mySend_whileScrolledUp_bringsTheThreadBack() {
        XCTAssertTrue(follows(isLocalSend: true, isNearBottom: false),
            "le constat « déduit » de l'issue : remonté dans le fil, mon envoi doit me ramener en bas")
    }

    func test_followsThread_mySend_cutsACoastingScroll() {
        XCTAssertTrue(follows(isLocalSend: true, isNearBottom: false, isCoasting: true))
    }

    func test_followsThread_mySend_neverFightsAFingerOnTheThread() {
        XCTAssertFalse(follows(isLocalSend: true, isFingerDown: true))
    }

    func test_followsThread_peerMessage_whileScrolledUp_staysWhereIAm() {
        XCTAssertFalse(follows(isLocalSend: false, isNearBottom: false))
    }

    func test_followsThread_peerMessage_nearBottom_follows_unlessTheThreadMoves() {
        XCTAssertTrue(follows())
        XCTAssertFalse(follows(isCoasting: true))
        XCTAssertFalse(follows(isFingerDown: true))
    }

    func test_followsThread_typingAppearing_followsOnlyNearBottom() {
        XCTAssertTrue(follows(arrived: false, typingAppeared: true))
        XCTAssertFalse(follows(arrived: false, typingAppeared: true, isNearBottom: false))
    }

    func test_followsThread_nothingNew_neverMoves_evenForMe() {
        XCTAssertFalse(follows(arrived: false, isLocalSend: true, isNearBottom: false),
            "un accusé ou un retry de mon message n'est pas un envoi : le fil ne bouge pas")
    }

    // MARK: - Quel mouvement

    func test_motion_namesTheFourCases() {
        XCTAssertEqual(MessageSendLanding.motion(isLocalSend: true, reduceMotion: false), .flight)
        XCTAssertEqual(MessageSendLanding.motion(isLocalSend: true, reduceMotion: true), .fade,
            "Réduire les animations : mon envoi garde un fondu seul")
        XCTAssertEqual(MessageSendLanding.motion(isLocalSend: false, reduceMotion: false), .entrance)
        XCTAssertEqual(MessageSendLanding.motion(isLocalSend: false, reduceMotion: true), .none,
            "la réception reste coupée (#11223)")
    }

    // MARK: - Où il se pose

    func test_edge_bubbleLandsOnTheTrailingSide_flatRowOnTheLeadingSide() {
        XCTAssertEqual(MessageSendLanding.edge(usesFlatRow: false, isRightToLeft: false), .right, "Bulles : à droite")
        XCTAssertEqual(MessageSendLanding.edge(usesFlatRow: true, isRightToLeft: false), .left, "Focal / Script : à gauche")
        XCTAssertEqual(MessageSendLanding.edge(usesFlatRow: false, isRightToLeft: true), .left)
        XCTAssertEqual(MessageSendLanding.edge(usesFlatRow: true, isRightToLeft: true), .right)
    }

    // MARK: - D'où il part

    func test_launch_startsAtTheCenterOfTheComposerBand_belowTheRow() {
        let launch = MessageSendLanding.launch(rowSize: CGSize(width: 366, height: 80), site: site(composer: 60), viewportHeight: 800)
        XCTAssertEqual(launch.drop, 70, accuracy: 0.01, "demi-rangée (40) + demi-barre (30) : de centre à centre")
        XCTAssertEqual(launch.scale, MessageSendLanding.startScale)
    }

    func test_launch_keepsTheLandingEdgeStill_whileTheRowGrows() {
        let size = CGSize(width: 400, height: 80)
        let slack = 200 * (1 - MessageSendLanding.startScale)
        XCTAssertEqual(MessageSendLanding.launch(rowSize: size, site: site(edge: .right), viewportHeight: 800).dx, slack, accuracy: 0.01,
            "à droite, le bord droit de la rangée réduite coïncide avec son bord final")
        XCTAssertEqual(MessageSendLanding.launch(rowSize: size, site: site(edge: .left), viewportHeight: 800).dx, -slack, accuracy: 0.01)
    }

    func test_launch_neverTravelsMoreThanTheViewport() {
        let launch = MessageSendLanding.launch(rowSize: CGSize(width: 366, height: 1400), site: site(composer: 400), viewportHeight: 600)
        XCTAssertEqual(launch.drop, 600, accuracy: 0.01)
        XCTAssertTrue(launch.fades, "l'envoi naît d'un fondu, dans la zone de saisie")
    }

    func test_launch_unknownViewport_orNoComposer_stillLaunchesFromUnderTheRow() {
        let launch = MessageSendLanding.launch(rowSize: CGSize(width: 366, height: 80), site: site(composer: -.infinity), viewportHeight: 0)
        XCTAssertEqual(launch.drop, 40, accuracy: 0.01)
    }

    /// #25455 — une réception part entièrement SOUS le bord bas de la fenêtre :
    /// sa hauteur plus la bande de saisie qui couvre ce bord, pleine et à sa taille.
    func test_rise_startsBelowTheBottomOfTheViewport_fullAndStraight() {
        let received = MessageSendLanding.rise(rowSize: CGSize(width: 366, height: 80), site: site(composer: 60), viewportHeight: 800)
        XCTAssertEqual(received, MessageSendLanding.Launch(dx: 0, drop: 140, scale: 1, fades: false))
        XCTAssertGreaterThan(received.drop,
            MessageSendLanding.launch(rowSize: CGSize(width: 366, height: 80), site: site(composer: 60), viewportHeight: 800).drop,
            "la réception vient de plus loin que l'envoi, qui sort de la zone de saisie")
        XCTAssertEqual(MessageSendLanding.rise(rowSize: .zero, site: site(), viewportHeight: 800), .rest)
    }

    func test_rise_neverTravelsMoreThanTheViewport() {
        let received = MessageSendLanding.rise(rowSize: CGSize(width: 366, height: 900), site: site(composer: 60), viewportHeight: 700)
        XCTAssertEqual(received.drop, 700, accuracy: 0.01)
    }

    func test_duration_isLongEnoughToSettle_andStaysUnderHalfASecond() {
        XCTAssertEqual(MessageArrivalMotion.duration, 0.42, accuracy: 0.0001)
    }

    func test_launch_degenerateRow_restsInPlace() {
        for size in [CGSize.zero, CGSize(width: CGFloat.nan, height: 80), CGSize(width: 366, height: CGFloat.infinity)] {
            XCTAssertEqual(MessageSendLanding.launch(rowSize: size, site: site(), viewportHeight: 800), .rest)
        }
        XCTAssertEqual(MessageSendLanding.Launch.rest.scale, 1)
    }

    // MARK: - Le second mouvement : l'opacité d'un message en vol

    func test_dimsRow_aMessageLeaving_isNotDimmed_soItsAckIsNotASecondFade() {
        XCTAssertFalse(MessageSendLanding.dimsRow(state: .sending),
            "0,7 → 1 à l'accusé se lisait comme un second mouvement juste après la pose")
        for state in [MessageState.sent, .delivered, .read, .failed] {
            XCTAssertFalse(MessageSendLanding.dimsRow(state: state), "\(state)")
        }
    }

    func test_dimsRow_aMessageStillWaitingToLeave_staysDimmed() {
        XCTAssertTrue(MessageSendLanding.dimsRow(state: .queued), "hors ligne, il attend : il se lit en retrait")
        XCTAssertTrue(MessageSendLanding.dimsRow(state: .draft))
    }

    // MARK: - Le câblage

    func test_controller_asksTheLawWhetherTheThreadFollows() throws {
        let text = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/MessageListViewController+ApplySnapshot.swift")
        XCTAssertTrue(text.contains("MessageSendLanding.followsThread("), "noteArrival ne décide plus seul du suivi")
        XCTAssertTrue(text.contains("isFingerDown: collectionView.isTracking"))
        XCTAssertFalse(text.contains("&& isCurrentlyNearBottom\n            && !isGestureOrMomentumActive"),
            "l'ancienne garde exigeait d'être près du bas, même pour mon envoi")
    }

    func test_flatRow_asksTheLawWhetherItDims() throws {
        let text = try MyStoriesSourceCorpus.text(of: "Meeshy/Features/Main/Views/MessageListViewController+Rows.swift")
        XCTAssertTrue(text.contains("MessageSendLanding.dimsRow(state: $0.state)"))
    }
}

/// #25133 — le CÂBLAGE de la loi de l'envoi sur la couche de la cellule.
@MainActor
final class MessageSendLandingAnimatorTests: XCTestCase {

    private let now = Date(timeIntervalSince1970: 1_800_000_000)
    private let history: [MessageListItem] = [.message(localId: "c"), .message(localId: "b"), .message(localId: "a")]
    private let mine = MessageListItem.message(localId: "d")

    private func armed(
        reduceMotion: Bool = false,
        isLocalSend: Bool = true,
        site: MessageSendLanding.Site = MessageSendLanding.Site(senderId: "me", composerHeight: 60, edge: .right)
    ) -> MessageArrivalAnimator {
        var animator = MessageArrivalAnimator()
        let mine = self.mine
        let now = self.now
        animator.arm(
            previous: Set(history),
            newestFirst: [mine] + history,
            createdAt: { _ in now },
            now: now,
            reduceMotion: reduceMotion,
            isLocalSend: { $0 == mine && isLocalSend },
            site: site
        )
        return animator
    }

    private func cell(width: CGFloat = 400, height: CGFloat = 80) -> UICollectionViewCell {
        UICollectionViewCell(frame: CGRect(x: 0, y: 0, width: width, height: height))
    }

    private func parts(on cell: UICollectionViewCell) throws -> [CAAnimation] {
        let group = try XCTUnwrap(cell.layer.animation(forKey: MessageArrivalAnimator.animationKey) as? CAAnimationGroup)
        return group.animations ?? []
    }

    private func flightStart(on cell: UICollectionViewCell) throws -> CATransform3D {
        let lift = try XCTUnwrap(parts(on: cell).compactMap { $0 as? CABasicAnimation }.first { $0.keyPath == "transform" })
        return try XCTUnwrap(lift.fromValue as? NSValue).caTransform3DValue
    }

    func test_play_mySend_fliesFromTheComposerBand_towardItsLandingEdge() throws {
        var animator = armed()
        let target = cell()
        animator.play(on: target, item: mine, viewportHeight: 800, now: now)
        let start = try flightStart(on: target)
        XCTAssertEqual(start.m42, -70, accuracy: 0.01,
            "le fil est renversé : partir de PLUS BAS à l'écran est un décalage négatif dans son repère")
        XCTAssertEqual(start.m41, 200 * (1 - MessageSendLanding.startScale), accuracy: 0.01, "Bulles : le bord droit reste en place")
        XCTAssertEqual(start.m11, MessageSendLanding.startScale, accuracy: 0.0001)
    }

    func test_play_mySend_inAFlatRow_keepsItsLeftEdge() throws {
        var animator = armed(site: MessageSendLanding.Site(senderId: "me", composerHeight: 60, edge: .left))
        let target = cell()
        animator.play(on: target, item: mine, viewportHeight: 800, now: now)
        XCTAssertEqual(try flightStart(on: target).m41, -200 * (1 - MessageSendLanding.startScale), accuracy: 0.01)
    }

    func test_play_mySend_isOpaqueWellBeforeItLands_oneGestureNotTwo() throws {
        var animator = armed()
        let target = cell()
        animator.play(on: target, item: mine, viewportHeight: 800, now: now)
        let fade = try XCTUnwrap(parts(on: target).compactMap { $0 as? CAKeyframeAnimation }.first { $0.keyPath == "opacity" })
        XCTAssertEqual(fade.values as? [Double], [0, 1, 1])
        XCTAssertEqual(fade.keyTimes?.map(\.doubleValue) ?? [], [0, MessageSendLanding.fadeShare, 1])
        let group = try XCTUnwrap(target.layer.animation(forKey: MessageArrivalAnimator.animationKey))
        XCTAssertEqual(group.duration, MessageArrivalMotion.duration, accuracy: 0.0001, "même durée que l'escorte des voisines")
    }

    func test_play_mySend_stillEscortsTheRowsItPushes() {
        var animator = armed()
        let target = cell()
        let neighbor = cell()
        animator.play(on: target, item: mine, escorting: [neighbor], estimate: 0, viewportHeight: 800, now: now)
        XCTAssertNotNil(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey))
    }

    func test_play_mySend_reduceMotion_fadesOnly_andMovesNothing() throws {
        var animator = armed(reduceMotion: true)
        let target = cell()
        let neighbor = cell()
        animator.play(on: target, item: mine, escorting: [neighbor], estimate: 0, viewportHeight: 800, now: now)
        let animations = try parts(on: target)
        XCTAssertEqual(animations.count, 1)
        XCTAssertEqual((animations.first as? CABasicAnimation)?.keyPath, "opacity", "fondu seul")
        XCTAssertNil(neighbor.layer.animation(forKey: MessageArrivalAnimator.escortKey), "aucune voisine ne glisse")
    }

    func test_play_peerMessage_reduceMotion_stillAddsNothing() {
        var animator = armed(reduceMotion: true, isLocalSend: false)
        let target = cell()
        animator.play(on: target, item: mine, now: now)
        XCTAssertNil(target.layer.animation(forKey: MessageArrivalAnimator.animationKey))
    }

    func test_play_peerMessage_leavesTheBottomOfTheViewport_andRisesStraight() throws {
        var animator = armed(isLocalSend: false)
        let target = cell()
        animator.play(on: target, item: mine, viewportHeight: 800, now: now)
        let start = try flightStart(on: target)
        XCTAssertEqual(start.m42, -140, accuracy: 0.01, "une réception part sous le bord bas de la fenêtre : rangée (80) + bande (60) (#25455)")
        XCTAssertEqual(start.m41, 0, accuracy: 0.01, "elle monte droit : seul MON envoi penche vers son bord")
        XCTAssertEqual(start.m11, 1, accuracy: 0.0001, "elle entre à sa taille")
        XCTAssertNil(try parts(on: target).first { ($0 as? CAPropertyAnimation)?.keyPath == "opacity" },
            "pleine dès le départ : c'est le bord de la fenêtre qui la cache, pas un fondu")
    }
}

/// #25179 — la LOI du passage des drapeaux d'un groupe : ils s'effacent chez
/// l'ancien porteur, paraissent chez le nouveau, et seules les rangées décalées
/// glissent.
final class MessageGroupFlagHandoffTests: XCTestCase {

    private typealias Row = MessageGroupFlagHandoff.Row

    private func row(_ key: String, flags: Bool = false, height: CGFloat = 40) -> Row {
        Row(key: key, carriesFlags: flags, height: height)
    }

    func test_plan_translationArrives_flagsLeaveThePreviousRow_andTheNewestSlidesUpByTheirHeight() throws {
        let before = [row("new", height: 40), row("old", flags: true, height: 64), row("older", height: 40)]
        let after = [row("new", flags: true, height: 62), row("old", height: 40), row("older", height: 40)]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
        XCTAssertEqual(plan.departing, ["old"])
        XCTAssertEqual(try XCTUnwrap(plan.slides["new"]), -22, accuracy: 0.01, "le nouveau porteur repart de sa place d'avant, plus bas à l'écran")
        XCTAssertEqual(try XCTUnwrap(plan.slides["old"]), 2, accuracy: 0.01, "l'ancien ne bouge que de l'écart entre les deux lignes")
        XCTAssertEqual(plan.slides["older"], plan.slides["old"], "une rangée plus ancienne suit celle qui la porte")
    }

    func test_plan_equalFlagLines_onlyTheRowsBetweenTheTwoCarriersMove() throws {
        let before = [row("new"), row("sticker", height: 90), row("old", flags: true, height: 62), row("older")]
        let after = [row("new", flags: true, height: 62), row("sticker", height: 90), row("old"), row("older")]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
        XCTAssertEqual(Set(plan.slides.keys), ["new", "sticker"])
        XCTAssertEqual(try XCTUnwrap(plan.slides["sticker"]), -22, accuracy: 0.01)
    }

    func test_plan_arrivalJoinsTheGroup_theInsertedRowIsLeftToItsFlight_theOthersCloseTheGap() throws {
        let before = [row("old", flags: true, height: 64), row("older")]
        let after = [row("arrival", flags: true, height: 62), row("old"), row("older")]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
        XCTAssertEqual(plan.departing, ["old"])
        XCTAssertNil(plan.slides["arrival"], "la rangée qui entre a son propre vol")
        XCTAssertEqual(try XCTUnwrap(plan.slides["old"]), 24, accuracy: 0.01,
            "l'escorte pousse de la hauteur de l'arrivée ; le passage en retire la ligne de drapeaux partie")
        XCTAssertEqual(try XCTUnwrap(plan.slides["older"]), 24, accuracy: 0.01)
    }

    func test_plan_reduceMotion_fadesTheFlags_andMovesNothing() throws {
        let before = [row("new"), row("old", flags: true, height: 64)]
        let after = [row("new", flags: true, height: 62), row("old")]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: true))
        XCTAssertEqual(plan.departing, ["old"])
        XCTAssertTrue(plan.slides.isEmpty)
    }

    func test_plan_noCarrierChange_isNoHandoff_evenWhenARowGrows() {
        let before = [row("new", flags: true, height: 62), row("old")]
        let after = [row("new", flags: true, height: 90), row("old")]
        XCTAssertNil(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
    }

    func test_plan_carrierLosesItsFlagsToNoOne_isNoHandoff() {
        let before = [row("new"), row("old", flags: true, height: 64)]
        let after = [row("new"), row("old")]
        XCTAssertNil(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
    }

    func test_plan_formerCarrierKeepingItsHeight_stillFadesItsFlags_andMovesNothing() throws {
        let before = [row("new"), row("old", flags: true, height: 64)]
        let after = [row("new", flags: true, height: 40), row("old", height: 64)]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
        XCTAssertEqual(plan.departing, ["old"], "un ancien porteur qui garde ses réactions garde sa ligne : ses drapeaux s'effacent quand même")
        XCTAssertTrue(plan.slides.isEmpty)
    }

    func test_departing_looksOnlyAtTheNewestRows_andOnlyAtCarriersThatStopCarrying() {
        let rows = [row("a", flags: true), row("b"), row("c", flags: true), row("d", flags: true)]
        XCTAssertEqual(MessageGroupFlagHandoff.departing(watching: rows) { $0 == "c" }, ["a"])
        XCTAssertEqual(MessageGroupFlagHandoff.departing(watching: rows) { _ in true }, [])
        XCTAssertEqual(MessageGroupFlagHandoff.departing(watching: rows) { _ in false }, ["a", "c"],
            "au-delà des rangées de queue, un groupe ne change pas de porteur à l'arrivée d'un message")
    }

    func test_fades_shareTheGestureOfTheArrival_leavingFirst_arrivingLast() {
        XCTAssertEqual(MessageGroupFlagHandoff.fadeShare, MessageSendLanding.fadeShare)
        XCTAssertLessThanOrEqual(MessageGroupFlagHandoff.fadeShare, 0.5, "les drapeaux partis ont fini de s'effacer avant que les nouveaux ne paraissent")
    }
}

/// #25179 — le CÂBLAGE du passage sur les cellules.
@MainActor
final class MessageGroupFlagHandoffAnimatorTests: XCTestCase {

    private func cell(height: CGFloat) -> UICollectionViewCell {
        UICollectionViewCell(frame: CGRect(x: 0, y: 0, width: 320, height: height))
    }

    private func slideStart(on cell: UICollectionViewCell) -> CGFloat? {
        (cell.layer.animation(forKey: MessageGroupFlagHandoffAnimator.slideKey) as? CABasicAnimation)?.fromValue as? CGFloat
    }

    func test_handoff_keepsTheFormerCarrierImageOnItsCell_andSlidesTheNewCarrier() throws {
        var animator = MessageGroupFlagHandoffAnimator()
        let newest = cell(height: 40)
        let former = cell(height: 64)
        _ = animator.note(localId: "new", carriesFlags: false)
        _ = animator.note(localId: "old", carriesFlags: true)
        animator.prepare(rows: [(key: "new", cell: newest), (key: "old", cell: former)]) { $0 != "old" }
        XCTAssertTrue(animator.isArmed)
        XCTAssertEqual(former.subviews.filter { $0 !== former.contentView }.count, 1, "l'image d'avant reste sur la cellule de l'ancien porteur")
        XCTAssertEqual(newest.subviews.filter { $0 !== newest.contentView }.count, 0)

        newest.frame.size.height = 62
        former.frame.size.height = 40
        _ = animator.note(localId: "new", carriesFlags: true)
        _ = animator.note(localId: "old", carriesFlags: false)
        animator.finish(rows: [(key: "new", cell: newest), (key: "old", cell: former)], reduceMotion: false)

        XCTAssertFalse(animator.isArmed)
        XCTAssertEqual(try XCTUnwrap(slideStart(on: newest)), -22, accuracy: 0.01)
        let slide = try XCTUnwrap(newest.layer.animation(forKey: MessageGroupFlagHandoffAnimator.slideKey) as? CABasicAnimation)
        XCTAssertTrue(slide.isAdditive, "le glissement se compose avec l'escorte de l'arrivée")
        XCTAssertEqual(slide.duration, MessageArrivalMotion.duration, accuracy: 0.0001)
    }

    func test_prepare_noCarrierAboutToLeave_armsNothing_andTouchesNoCell() {
        var animator = MessageGroupFlagHandoffAnimator()
        let carrier = cell(height: 64)
        _ = animator.note(localId: "old", carriesFlags: true)
        animator.prepare(rows: [(key: "old", cell: carrier)]) { _ in true }
        XCTAssertFalse(animator.isArmed)
        XCTAssertEqual(carrier.subviews.filter { $0 !== carrier.contentView }.count, 0)
    }

    func test_finish_handoffThatDidNotHappen_removesTheKeptImage_andSlidesNothing() {
        var animator = MessageGroupFlagHandoffAnimator()
        let newest = cell(height: 40)
        let former = cell(height: 64)
        _ = animator.note(localId: "old", carriesFlags: true)
        animator.prepare(rows: [(key: "new", cell: newest), (key: "old", cell: former)]) { _ in false }
        animator.finish(rows: [(key: "new", cell: newest), (key: "old", cell: former)], reduceMotion: false)
        XCTAssertEqual(former.subviews.filter { $0 !== former.contentView }.count, 0)
        XCTAssertNil(slideStart(on: newest))
    }

    func test_controller_wrapsEveryPoseOfTheThread() throws {
        let source = try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageListViewController.swift")
        XCTAssertTrue(source.contains("completion: MessageGroupFlagHandoffPose(list: self).around(completion)"),
            "toute pose du fil passe par le passage des drapeaux")
        let inputs = try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageListViewController+MessageCellInputs.swift")
        XCTAssertTrue(inputs.contains("MessageGroupFlagCarrier.noted(localId: localId, isLastReceived: vm?.lastReceivedMessageId == message.id, in: self)"),
            "chaque rangée configurée passe par le porteur")
        let carrier = try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageGroupFlagCarrier.swift")
        XCTAssertTrue(carrier.contains("list.arrivalMotion.flagHandoff.note(localId: localId, carriesFlags: isLastReceived || (list.readingMode.usesFlatRow && flags))"),
            "chaque rangée configurée dit si elle porte les drapeaux de son groupe ou le (+) d'ajout de réaction")
    }

    /// #25457 — le (+) quitte l'ancien dernier reçu pendant que le message du
    /// même groupe monte, dans les DEUX modes : le passage ne se limite plus
    /// à la rangée plate, et il suit le (+) autant que les drapeaux.
    func test_handoff_followsTheAddReactionButton_inBubblesToo() throws {
        let pose = try AppSourceGuard.unit("Meeshy/Features/Main/Views/MessageGroupFlagHandoffPose.swift")
        XCTAssertFalse(pose.contains("usesFlatRow && list.dataSource"), "le passage joue aussi en Bulles")
        XCTAssertTrue(pose.contains("MessageGroupFlagCarrier.carriesAccessories("))
        XCTAssertTrue(MessageGroupFlagCarrier.isLastReceived(localId: "b", lastReceived: "b"))
        XCTAssertFalse(MessageGroupFlagCarrier.isLastReceived(localId: "a", lastReceived: "b"))
        XCTAssertFalse(MessageGroupFlagCarrier.isLastReceived(localId: "a", lastReceived: nil), "aucun reçu, aucun porteur")
    }

    /// La hauteur que l'ancien porteur rend (son (+) et sa réserve sous la
    /// bulle) se compense : les rangées repartent de leur place d'avant, et
    /// l'arrivée ne « freine » pas sur un saut du fil.
    func test_plan_formerCarrierShrinks_rowsSlideFromTheirFormerPlace() throws {
        let before = [MessageGroupFlagHandoff.Row(key: "old", carriesFlags: true, height: 90)]
        let after = [
            MessageGroupFlagHandoff.Row(key: "new", carriesFlags: true, height: 60),
            MessageGroupFlagHandoff.Row(key: "old", carriesFlags: false, height: 65),
        ]
        let plan = try XCTUnwrap(MessageGroupFlagHandoff.plan(before: before, after: after, reduceMotion: false))
        XCTAssertEqual(plan.departing, ["old"])
        XCTAssertEqual(plan.slides["old"] ?? 0, 25, accuracy: 0.01, "l'ancien porteur a rendu 25 pt : il repart de sa place d'avant")
    }
}
