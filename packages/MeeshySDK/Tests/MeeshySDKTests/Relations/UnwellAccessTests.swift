import Foundation
import Testing
@testable import MeeshySDK

/// `health.unwell` (#18749) au miroir de la loi d'accès : au Sang, derrière le consentement de l'émetteur, ouvert par
/// défaut au Sang, jamais verrouillé ; garde LÉGALE (le défaut se juge sur le lien RÉEL — G2) et, pour un émetteur de
/// 15 à 17 ans, seul un accord stocké ouvre (`MINOR_STORED_ONLY_FEATURES`).
struct UnwellAccessTests {

    @Test func healthUnwell_readsItsWireName() {
        #expect(RelationFeature(rawValue: "health.unwell") == .healthUnwell)
    }

    @Test func healthUnwell_opensAtBlood_withAnEmitterConsentOnByDefaultAtBlood() {
        #expect(RelationFeature.healthUnwell.minimumLevel == .blood)
        #expect(RelationFeature.healthUnwell.requiresConsent)
        #expect(RelationFeature.healthUnwell.emitterConsentDefaultLevel == .blood)
        #expect(!RelationFeature.healthUnwell.isDirected)
        #expect(!RelationFeature.healthUnwell.isClosedToTeam)
    }

    @Test func healthUnwell_isLegallyGuarded_andStoredOnlyForAMinor() {
        #expect(RelationFeature.healthUnwell.isLegallyGuarded)
        #expect(RelationFeature.healthUnwell.isMinorStoredOnly)
        #expect(RelationFeature.healthFall.isLegallyGuarded)
        #expect(!RelationFeature.healthFall.isMinorStoredOnly)
    }

    @Test func legalGuardAndMinorStoredOnly_mirrorTheSharedTables() throws {
        let data = try ActionPolicyVectorFixtures.sharedData("packages/shared/utils/relation-emitter-consent.ts")
        let source = String(decoding: data, as: UTF8.self)
        #expect(Set(RelationFeature.allCases.filter(\.isLegallyGuarded).map(\.rawValue)) == (try Self.features(in: source, table: "LEGAL_GUARD_FEATURES")))
        #expect(Set(RelationFeature.allCases.filter(\.isMinorStoredOnly).map(\.rawValue)) == (try Self.features(in: source, table: "MINOR_STORED_ONLY_FEATURES")))
    }

    @Test func grantsByDefault_betweenBloods_isOn() {
        #expect(RelationFeature.healthUnwell.grantsByDefault(effectiveLevel: .blood, realLevel: .blood, emitterMinor: false))
    }

    @Test func grantsByDefault_aTeamColleagueWithoutARealLink_isOff_G2() {
        #expect(!RelationFeature.healthUnwell.grantsByDefault(effectiveLevel: .blood, realLevel: .public, emitterMinor: false))
        #expect(!RelationFeature.healthFall.grantsByDefault(effectiveLevel: .blood, realLevel: .close, emitterMinor: false))
        #expect(RelationFeature.deviceCall.grantsByDefault(effectiveLevel: .blood, realLevel: .public, emitterMinor: false))
    }

    @Test func grantsByDefault_aMinorEmitter_neverOpensByDefault() {
        #expect(!RelationFeature.healthUnwell.grantsByDefault(effectiveLevel: .blood, realLevel: .blood, emitterMinor: true))
        #expect(RelationFeature.healthFall.grantsByDefault(effectiveLevel: .blood, realLevel: .blood, emitterMinor: true))
    }

    @Test func healthUnwell_isAnnouncedOnTheVitrineLadder_atBlood() {
        let blood = VitrineLadder.steps.first { $0.level == .blood }
        #expect(blood?.features.contains(.healthUnwell) == true)
    }

    private static func features(in source: String, table: String) throws -> Set<String> {
        let start = try #require(source.range(of: "const \(table)"))
        let tail = source[start.upperBound...]
        let opener = try #require(tail.range(of: "(["))
        let closer = try #require(tail.range(of: "])"))
        let body = String(tail[opener.upperBound..<closer.lowerBound])
        let regex = try NSRegularExpression(pattern: "'([\\w.]+)'")
        return Set(regex.matches(in: body, range: NSRange(body.startIndex..., in: body)).compactMap { match in
            Range(match.range(at: 1), in: body).map { String(body[$0]) }
        })
    }
}
