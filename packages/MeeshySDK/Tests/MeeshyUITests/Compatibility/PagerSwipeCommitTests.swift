import Testing
import CoreGraphics
@testable import MeeshyUI

/// **Relâché avant 60 % de la page, le média revient ; au-delà, il passe**
/// (#21750). Un balayage franc passe aussi, à seuil de vitesse NOMMÉ. Le
/// témoin joue la loi seule, hors lecteur : `translation` négative = le doigt
/// part vers la gauche = page SUIVANTE.
struct PagerSwipeCommitTests {

    private let width: CGFloat = 400

    private func target(current: Int = 2, count: Int = 5,
                        translation: CGFloat, velocity: CGFloat = 0) -> Int {
        PagerSwipeCommit.targetIndex(current: current, count: count,
                                     translation: translation, velocity: velocity,
                                     pageWidth: width)
    }

    @Test func slowDragShortOfSixtyPercent_returnsToTheSamePage() {
        #expect(target(translation: -0.59 * width) == 2)
        #expect(target(translation: 0.59 * width) == 2)
    }

    @Test func slowDragPastSixtyPercent_goesToTheNeighbour() {
        #expect(target(translation: -0.6 * width) == 3)
        #expect(target(translation: 0.6 * width) == 1)
    }

    /// Le seuil de 50 % que le système applique ne suffit PAS : c'est la
    /// demande du porteur, et la ligne qui distingue cette loi du `.paging`.
    @Test func dragAtFiftyFivePercent_stillCancels() {
        #expect(target(translation: -0.55 * width) == 2)
    }

    @Test func franticFlickInTheDragDirection_passesEvenWhenShort() {
        let flick = PagerSwipeCommit.flickVelocity
        #expect(target(translation: -0.1 * width, velocity: -flick) == 3)
        #expect(target(translation: 0.1 * width, velocity: flick) == 1)
    }

    @Test func flickBelowTheNamedThreshold_doesNotPass() {
        let slow = PagerSwipeCommit.flickVelocity - 1
        #expect(target(translation: -0.3 * width, velocity: -slow) == 2)
    }

    /// Le doigt est allé loin puis REVIENT vite : c'est une annulation, jamais
    /// un passage — la vitesse contraire l'emporte sur la distance.
    @Test func flickBackAgainstTheDrag_cancelsEvenPastSixtyPercent() {
        let flick = PagerSwipeCommit.flickVelocity
        #expect(target(translation: -0.7 * width, velocity: flick) == 2)
    }

    @Test func edges_neverLeaveTheCollection() {
        #expect(target(current: 0, translation: 0.9 * width) == 0)
        #expect(target(current: 4, translation: -0.9 * width) == 4)
        #expect(target(current: 0, count: 1, translation: -0.9 * width) == 0)
    }

    @Test func oneGestureMovesOnePageAtMost() {
        let flick = PagerSwipeCommit.flickVelocity * 10
        #expect(target(translation: -2.5 * width, velocity: -flick) == 3)
    }

    @Test func degenerateWidth_staysPut() {
        #expect(PagerSwipeCommit.targetIndex(current: 1, count: 3, translation: -100,
                                             velocity: -5000, pageWidth: 0) == 1)
    }

    // MARK: - Ce que le doigt déplace

    @Test func insideTheCollection_theMediaFollowsTheFingerOneToOne() {
        #expect(PagerSwipeCommit.displayedOffset(translation: -123, current: 2, count: 5,
                                                 pageWidth: width) == -123)
    }

    /// Au bord, la page résiste au lieu de dévoiler un vide noir — et ne
    /// dépasse jamais une page.
    @Test func pastAnEdge_theMediaResists() {
        let pulled = PagerSwipeCommit.displayedOffset(translation: 200, current: 0, count: 5,
                                                      pageWidth: width)
        #expect(pulled > 0 && pulled < 200)
        let pushed = PagerSwipeCommit.displayedOffset(translation: -200, current: 4, count: 5,
                                                      pageWidth: width)
        #expect(pushed < 0 && pushed > -200)
    }

    // MARK: - L'axe

    @Test func axisLock_horizontalOnlyWhenTheFingerMovesMoreSidewaysThanDown() {
        #expect(PagerSwipeCommit.isHorizontal(CGSize(width: 14, height: 4)))
        #expect(!PagerSwipeCommit.isHorizontal(CGSize(width: 4, height: 30)))
        #expect(!PagerSwipeCommit.isHorizontal(CGSize(width: 10, height: 10)))
    }
}
