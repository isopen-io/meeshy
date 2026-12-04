import Foundation
import Testing
@testable import MeeshySDK

/// `health.activity` (#18750) au miroir de la loi d'accès : au Sang, derrière le consentement de l'émetteur, ouvert par
/// défaut au Sang sous l'accord global propre, jamais verrouillé ni dans le pacte ; garde LÉGALE (le défaut se juge sur
/// le lien RÉEL — G2) et, pour un émetteur de 15 à 17 ans, seul un accord stocké ouvre (`MINOR_STORED_ONLY_FEATURES`).
/// Les cas communs `activity-*` sont rejoués par `RelationAccessCasesTests`.
struct DailyActivityAccessTests {

    @Test func healthActivity_readsItsWireName() {
        #expect(RelationFeature(rawValue: "health.activity") == .healthActivity)
    }

    @Test func healthActivity_opensAtBlood_withAnEmitterConsentOnByDefaultAtBlood() {
        #expect(RelationFeature.healthActivity.minimumLevel == .blood)
        #expect(RelationFeature.healthActivity.requiresConsent)
        #expect(RelationFeature.healthActivity.emitterConsentDefaultLevel == .blood)
        #expect(!RelationFeature.healthActivity.isDirected)
        #expect(!RelationFeature.healthActivity.isClosedToTeam)
    }

    @Test func healthActivity_isLegallyGuarded_andStoredOnlyForAMinor() {
        #expect(RelationFeature.healthActivity.isLegallyGuarded)
        #expect(RelationFeature.healthActivity.isMinorStoredOnly)
    }

    @Test func grantsByDefault_betweenBloods_isOn() {
        #expect(RelationFeature.healthActivity.grantsByDefault(effectiveLevel: .blood, realLevel: .blood, emitterMinor: false))
    }

    @Test func grantsByDefault_aTeamColleagueWithoutARealLink_isOff_G2() {
        #expect(!RelationFeature.healthActivity.grantsByDefault(effectiveLevel: .blood, realLevel: .public, emitterMinor: false))
    }

    @Test func grantsByDefault_aMinorEmitter_neverOpensByDefault() {
        #expect(!RelationFeature.healthActivity.grantsByDefault(effectiveLevel: .blood, realLevel: .blood, emitterMinor: true))
    }

    @Test func grantsByDefault_aClose_neverGetsIt() {
        #expect(!RelationFeature.healthActivity.grantsByDefault(effectiveLevel: .close, realLevel: .close, emitterMinor: false))
    }

    @Test func healthActivity_isAnnouncedOnTheVitrineLadder_atBlood() {
        let blood = VitrineLadder.steps.first { $0.level == .blood }
        #expect(blood?.features.contains(.healthActivity) == true)
    }

    @Test func theSharedCasesCarryTheActivityFamily() throws {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/relation-access-cases.json")
        let text = String(decoding: data, as: UTF8.self)
        #expect(text.contains("\"activity-blood-served-by-default\""))
        #expect(text.contains("\"health.activity\""))
    }
}
