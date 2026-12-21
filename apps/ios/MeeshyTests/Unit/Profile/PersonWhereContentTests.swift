import XCTest
import MeeshySDK
@testable import Meeshy

/// La mini-carte de « Notre lien » (#23520) : la section n'existe que si la personne me SERT sa position (partage en
/// cours, position d'office entre Sangs, ou dernière position connue d'un « Tu es où ? ») ; le mode de déplacement
/// ne se dit que s'il est servi — l'accord par personne d'abord, puis le mouvement porté par la position fraîche.
@MainActor
final class PersonWhereContentTests: XCTestCase {

    private static let now = Date(timeIntervalSince1970: 1_800_000_000)

    private func pin(motion: SharedLocationMotion? = nil, updatedAt: Date = PersonWhereContentTests.now) -> SharedLocationPin {
        SharedLocationPin(id: "leo", latitude: 38.71, longitude: -9.13, radiusMeters: 0, precision: .exact, name: "Léo",
                          initials: "L", presence: nil, deadline: Self.now.addingTimeInterval(3_600),
                          updatedAt: updatedAt, motion: motion)
    }

    private func known(at: Date = PersonWhereContentTests.now.addingTimeInterval(-3 * 60)) -> LocationKnownPosition {
        LocationKnownPosition(userId: "leo", latitude: 38.71, longitude: -9.13, at: at)
    }

    private func motion(_ mode: MotionMode, since minutes: Double = 10, expiresIn: TimeInterval = 600) -> MotionState {
        MotionState(userId: "leo", mode: mode, since: Self.now.addingTimeInterval(-minutes * 60),
                    expiresAt: Self.now.addingTimeInterval(expiresIn))
    }

    // MARK: - La section

    func test_resolve_withoutAnyServedPosition_isAbsent_evenWhenAMotionIsServed() {
        XCTAssertNil(PersonWhereContent.resolve(pin: nil, known: nil, motion: nil, now: Self.now))
        XCTAssertNil(PersonWhereContent.resolve(pin: nil, known: nil, motion: motion(.walking), now: Self.now))
    }

    func test_resolve_aLiveShare_showsTheMiniMap_withTheAgeOfThePosition() {
        let served = pin(updatedAt: Self.now.addingTimeInterval(-3 * 60))
        let content = PersonWhereContent.resolve(pin: served, known: nil, motion: nil, now: Self.now)
        XCTAssertEqual(content?.spot, .live(served))
        XCTAssertEqual(content?.stamp, .minutesAgo(3))
    }

    func test_resolve_aLastKnownPosition_showsTheMiniMap_whenNothingIsSharedLive() {
        let content = PersonWhereContent.resolve(pin: nil, known: known(), motion: nil, now: Self.now)
        XCTAssertEqual(content?.spot, .known(known()))
        XCTAssertEqual(content?.stamp, .minutesAgo(3))
    }

    func test_resolve_aLiveShare_winsOverTheLastKnownPosition() {
        let served = pin()
        XCTAssertEqual(PersonWhereContent.resolve(pin: served, known: known(), motion: nil, now: Self.now)?.spot,
                       .live(served))
    }

    // MARK: - Le mode de déplacement

    func test_motion_notServed_theMiniMapAlone() {
        XCTAssertNil(PersonWhereContent.resolve(pin: pin(), known: nil, motion: nil, now: Self.now)?.motion)
        XCTAssertNil(PersonWhereContent.resolve(pin: nil, known: known(), motion: nil, now: Self.now)?.motion)
    }

    func test_motion_servedByTheAccord_saysTheModeAndSinceWhen() {
        let state = motion(.automotive, since: 12)
        let line = PersonWhereContent.resolve(pin: pin(), known: nil, motion: state, now: Self.now)?.motion
        XCTAssertEqual(line, PersonWhereMotionLine(text: MotionWording.headline(state, now: Self.now),
                                                   systemImage: MotionWording.iconName(for: .automotive)))
    }

    func test_motion_servedByTheAccord_isSaidOnALastKnownPositionToo() {
        let state = motion(.walking)
        XCTAssertEqual(PersonWhereContent.resolve(pin: nil, known: known(), motion: state, now: Self.now)?.motion?.systemImage,
                       MotionWording.iconName(for: .walking))
    }

    func test_motion_carriedByAFreshPosition_isSaid_whenNoAccordIsServed() {
        let line = PersonWhereContent.resolve(pin: pin(motion: .walking), known: nil, motion: nil, now: Self.now)?.motion
        XCTAssertEqual(line, PersonWhereMotionLine(text: LocationMotionGlyph.label(for: .walking), systemImage: "figure.walk"))
    }

    func test_motion_carriedByAStalePosition_orStationary_isNotDrawn() {
        let stale = pin(motion: .cycling, updatedAt: Self.now.addingTimeInterval(-SharedLocationMotion.freshFor - 60))
        XCTAssertNil(PersonWhereContent.resolve(pin: stale, known: nil, motion: nil, now: Self.now)?.motion)
        XCTAssertNil(PersonWhereContent.resolve(pin: pin(motion: .stationary), known: nil, motion: nil, now: Self.now)?.motion)
    }

    func test_motion_anExpiredAccord_isNotSaid_andThePositionMotionTakesOver() {
        let expired = motion(.automotive, expiresIn: -1)
        let line = PersonWhereContent.resolve(pin: pin(motion: .walking), known: nil, motion: expired, now: Self.now)?.motion
        XCTAssertEqual(line?.systemImage, "figure.walk")
        XCTAssertNil(PersonWhereContent.resolve(pin: pin(), known: nil, motion: expired, now: Self.now)?.motion)
    }

    func test_motion_theAccordWinsOverThePositionMotion() {
        let state = motion(.cycling)
        XCTAssertEqual(PersonWhereContent.resolve(pin: pin(motion: .walking), known: nil, motion: state, now: Self.now)?
            .motion?.systemImage, MotionWording.iconName(for: .cycling))
    }

    // MARK: - VoiceOver

    func test_spoken_saysWho_howTheyMove_where_andHowOld() {
        let line = PersonWhereMotionLine(text: "À pied depuis 3 min", systemImage: "figure.walk")
        XCTAssertEqual(PersonWhereContent.spokenLabel(name: "Léo", title: "Alfama", caption: "il y a 3 min", motion: line),
                       "Léo, À pied depuis 3 min, Alfama, il y a 3 min")
    }

    func test_spoken_withoutAPlace_saysTheNameOnce() {
        XCTAssertEqual(PersonWhereContent.spokenLabel(name: "Léo", title: "Léo", caption: "il y a 3 min", motion: nil),
                       "Léo, il y a 3 min")
    }
}
