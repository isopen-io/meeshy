import Testing
@testable import MeeshySDK

/// `device.motion` (#18742) au miroir de la loi d'accès : au Sang seulement, derrière un accord stocké par personne,
/// jamais ouvert par défaut ni verrouillé.
struct MotionAccessTests {

    @Test func deviceMotion_readsItsWireName() {
        #expect(RelationFeature(rawValue: "device.motion") == .deviceMotion)
    }

    @Test func deviceMotion_opensAtBlood_neverBelow() {
        #expect(RelationFeature.deviceMotion.minimumLevel == .blood)
    }

    @Test func deviceMotion_requiresConsent_andHasNoDefault_evenBetweenBloods() {
        #expect(RelationFeature.deviceMotion.requiresConsent)
        #expect(RelationFeature.deviceMotion.emitterConsentDefaultLevel == nil)
        #expect(!RelationFeature.deviceMotion.isDirected)
        #expect(!RelationFeature.deviceMotion.isClosedToTeam)
    }

    @Test func deviceMotion_isAnnouncedOnTheVitrineLadder_atBlood() {
        let blood = VitrineLadder.steps.first { $0.level == .blood }
        #expect(blood?.features.contains(.deviceMotion) == true)
    }
}
