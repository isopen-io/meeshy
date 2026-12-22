import Testing
import SwiftUI
@testable import MeeshyUI

/// La réduction lue par UNE porte (système OU préférence de l'app), et le
/// déplacement qui reste sec sous elle (#25896).
@Suite("MeeshyReduceMotion — la réduction lue une fois, le déplacement sec")
struct MeeshyReduceMotionTests {

    @Test("un déplacement prend le ressort du jeton hors réduction")
    func displacement_withoutReduction_isTheTokenSpring() {
        #expect(MeeshyMotion.displacement(.rise, reduce: false) == MeeshyMotion.animation(.rise, reduce: false))
        #expect(MeeshyMotion.displacement(.morph, reduce: false) == MeeshyMotion.animation(.morph, reduce: false))
    }

    @Test("un déplacement réduit est sec, jamais un fondu qui glisse")
    func displacement_underReduction_isDry() {
        #expect(MeeshyMotion.displacement(.rise, reduce: true) == nil)
        #expect(MeeshyMotion.displacement(.travel, reduce: true) == nil)
        #expect(MeeshyMotion.animation(.rise, reduce: true) != nil)
    }
}
