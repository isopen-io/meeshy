import Foundation
import Testing
@testable import MeeshySDK

/// `presence.callAvailability` (#18743, TEL-07) au miroir de la loi d'accès : dès Ami, derrière le consentement de
/// l'émetteur, ouvert PAR DÉFAUT dès Ami (le geste vaut accord), jamais verrouillé ni dans le pacte, sans garde légale ni
/// règle mineur. Les cas communs `call-availability-*` sont rejoués par `RelationAccessCasesTests`.
struct CallAvailabilityAccessTests {

    @Test func presenceCallAvailability_readsItsWireName() {
        #expect(RelationFeature(rawValue: "presence.callAvailability") == .presenceCallAvailability)
    }

    @Test func presenceCallAvailability_opensAtFriend_withAnEmitterConsentOnByDefaultAtFriend() {
        #expect(RelationFeature.presenceCallAvailability.minimumLevel == .friend)
        #expect(RelationFeature.presenceCallAvailability.requiresConsent)
        #expect(RelationFeature.presenceCallAvailability.emitterConsentDefaultLevel == .friend)
        #expect(!RelationFeature.presenceCallAvailability.isDirected)
        #expect(!RelationFeature.presenceCallAvailability.isClosedToTeam)
        #expect(!RelationFeature.presenceCallAvailability.isPresence)
    }

    @Test func presenceCallAvailability_hasNoLegalGuard_andNoMinorRule() {
        #expect(!RelationFeature.presenceCallAvailability.isLegallyGuarded)
        #expect(!RelationFeature.presenceCallAvailability.isMinorStoredOnly)
    }

    @Test func grantsByDefault_betweenFriends_isOn() {
        #expect(RelationFeature.presenceCallAvailability.grantsByDefault(effectiveLevel: .friend, realLevel: .friend, emitterMinor: false))
    }

    @Test func grantsByDefault_aMinorFriend_isOnToo_noMinorRule() {
        #expect(RelationFeature.presenceCallAvailability.grantsByDefault(effectiveLevel: .friend, realLevel: .friend, emitterMinor: true))
    }

    @Test func grantsByDefault_anAcquaintance_neverGetsIt() {
        #expect(!RelationFeature.presenceCallAvailability.grantsByDefault(effectiveLevel: .acquaintance, realLevel: .acquaintance, emitterMinor: false))
    }

    @Test func presenceCallAvailability_isAnnouncedOnTheVitrineLadder_atFriend() {
        let friend = VitrineLadder.steps.first { $0.level == .friend }
        #expect(friend?.features.contains(.presenceCallAvailability) == true)
    }

    @Test func theSharedCasesCarryTheCallAvailabilityFamily() throws {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/relation-access-cases.json")
        let text = String(decoding: data, as: UTF8.self)
        #expect(text.contains("\"call-availability-friend-served\""))
        #expect(text.contains("\"presence.callAvailability\""))
    }
}
