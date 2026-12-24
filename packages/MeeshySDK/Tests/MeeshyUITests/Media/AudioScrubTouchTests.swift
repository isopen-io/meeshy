import CoreGraphics
import Foundation
import Testing
@testable import MeeshyUI

/// Glisser règle la lecture, tenir sans bouger laisse l'appui long à l'hôte (#26055).
@Suite("AudioScrubTouch — un doigt sur l'onde")
struct AudioScrubTouchTests {
    private let start = Date(timeIntervalSince1970: 1_000)

    @Test("un toucher bref va à l'endroit touché, sans annoncer de frottement")
    func tap_seeksOnLift() {
        let touch = AudioScrubTouch.following(nil, travel: .zero, at: start)
        #expect(!touch.isScrubbing)
        #expect(touch.seeks(liftedAt: start.addingTimeInterval(0.1)))
    }

    @Test("un doigt tenu sans bouger ne frotte pas et ne déplace pas la lecture")
    func hold_belongsToTheHost() {
        let down = AudioScrubTouch.following(nil, travel: .zero, at: start)
        let still = AudioScrubTouch.following(down, travel: CGSize(width: 3, height: -2), at: start.addingTimeInterval(0.5))
        #expect(!still.isScrubbing)
        #expect(!still.seeks(liftedAt: start.addingTimeInterval(0.8)))
    }

    @Test("un doigt qui glisse règle la lecture jusqu'au lever, même revenu à son départ")
    func drag_scrubsUntilTheLift() {
        let down = AudioScrubTouch.following(nil, travel: .zero, at: start)
        let moved = AudioScrubTouch.following(down, travel: CGSize(width: -20, height: 0), at: start.addingTimeInterval(0.4))
        let back = AudioScrubTouch.following(moved, travel: .zero, at: start.addingTimeInterval(0.9))
        #expect(moved.isScrubbing)
        #expect(back.isScrubbing)
        #expect(back.seeks(liftedAt: start.addingTimeInterval(1)))
    }
}
