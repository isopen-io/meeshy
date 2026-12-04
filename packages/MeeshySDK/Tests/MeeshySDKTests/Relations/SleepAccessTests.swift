import Testing
@testable import MeeshySDK

/// `device.sleep` (#18740) au miroir de la loi d'accès : dès Proche, derrière un accord stocké, jamais ouvert par défaut.
struct SleepAccessTests {

    @Test func deviceSleep_readsItsWireName() {
        #expect(RelationFeature(rawValue: "device.sleep") == .deviceSleep)
    }

    @Test func deviceSleep_opensAtClose_neverBelow() {
        #expect(RelationFeature.deviceSleep.minimumLevel == .close)
    }

    @Test func deviceSleep_requiresConsent_andHasNoDefault_evenBetweenBloods() {
        #expect(RelationFeature.deviceSleep.requiresConsent)
        #expect(RelationFeature.deviceSleep.emitterConsentDefaultLevel == nil)
        #expect(!RelationFeature.deviceSleep.isDirected)
    }

    @Test func deviceSleep_isAnnouncedOnTheVitrineLadder_atClose() {
        let close = VitrineLadder.steps.first { $0.level == .close }
        #expect(close?.features.contains(.deviceSleep) == true)
    }
}
