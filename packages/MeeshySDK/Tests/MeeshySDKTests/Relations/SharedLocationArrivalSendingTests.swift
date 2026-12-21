import Foundation
import Testing
@testable import MeeshySDK

/// L'ARRIVÉE PART AVEC MA POSITION (#24709, contrat #24706) — `packages/shared/types/shared-location.ts` :
/// `position.arrival = { etaSeconds, remainingMeters }`, deux ENTIERS bornés. Une valeur fractionnaire fait refuser toute
/// la mise à jour (`INVALID`) : l'estimation s'arrondit avant de partir, et une estimation absurde ne part jamais.
struct SharedLocationArrivalSendingTests {

    private let alice = "aaaaaaaaaaaaaaaaaaaaaaaa"

    @Test("l'estimation s'arrondit à l'entier : une fraction ferait refuser toute la position")
    func estimate_roundsToWholeNumbers() throws {
        let estimate = try #require(SharedLocationArrivalEstimate(etaSeconds: 719.6, remainingMeters: 2_404.4))
        #expect(estimate.etaSeconds == 720)
        #expect(estimate.remainingMeters == 2_404)
        #expect(estimate.wire["etaSeconds"] as? Int == 720)
        #expect(estimate.wire["remainingMeters"] as? Int == 2_404)
    }

    @Test("au-delà des bornes du contrat, l'estimation se plafonne au lieu de faire refuser la position")
    func estimate_isCappedByTheContract() throws {
        let far = try #require(SharedLocationArrivalEstimate(etaSeconds: 1e12, remainingMeters: 1e12))
        #expect(far.etaSeconds == SharedLocationArrivalEstimate.maxEtaSeconds)
        #expect(far.etaSeconds == 86_400)
        #expect(far.remainingMeters == SharedLocationArrival.maxRemainingMeters)
    }

    @Test("une estimation négative ou non finie ne part jamais")
    func estimate_refusesNonsense() {
        #expect(SharedLocationArrivalEstimate(etaSeconds: -1, remainingMeters: 10) == nil)
        #expect(SharedLocationArrivalEstimate(etaSeconds: 10, remainingMeters: -0.6) == nil)
        #expect(SharedLocationArrivalEstimate(etaSeconds: .nan, remainingMeters: 10) == nil)
        #expect(SharedLocationArrivalEstimate(etaSeconds: 10, remainingMeters: .infinity) == nil)
    }

    @Test("le relevé porte l'arrivée dans sa position, à côté du mouvement ; sans arrivée, aucune clé ne part")
    func fix_carriesTheArrivalBesideTheMotion() throws {
        let estimate = try #require(SharedLocationArrivalEstimate(etaSeconds: 600, remainingMeters: 1_200))
        let fix = try #require(SharedLocationFix(latitude: 48.85, longitude: 2.35, accuracy: 10, motion: .walking))
        let tagged = fix.withArrival(estimate)
        let arrival = try #require(tagged.wire["arrival"] as? [String: Any])
        #expect(arrival["etaSeconds"] as? Int == 600)
        #expect(arrival["remainingMeters"] as? Int == 1_200)
        #expect(tagged.wire["motion"] as? String == "walking")
        #expect(tagged.withMotion(nil).arrival == estimate)
        #expect(tagged.withArrival(nil).motion == .walking)
        #expect(fix.wire["arrival"] == nil)
        #expect(tagged.withArrival(nil) == fix)
    }

    @Test("le démarrage porte l'arrivée dans sa position, et se renvoie sans elle ; une liste seule n'en a pas")
    func startRequest_carriesAndDropsTheArrival() throws {
        let estimate = try #require(SharedLocationArrivalEstimate(etaSeconds: 90, remainingMeters: 300))
        let fix = try #require(SharedLocationFix(latitude: 1, longitude: 2))
        let request = try #require(SharedLocationStartRequest(
            recipients: [SharedLocationRecipient(userId: alice, precision: .exact)], duration: .eightHours, fix: fix))
        let tagged = request.withArrival(estimate)
        let position = try #require(tagged.wire["position"] as? [String: Any])
        #expect((position["arrival"] as? [String: Any])?["etaSeconds"] as? Int == 90)
        #expect(tagged.carriesArrival)
        #expect(!tagged.withArrival(nil).carriesArrival)
        #expect(tagged.withArrival(nil) == request)
        #expect(tagged.withMotion(.automotive).carriesArrival)

        let listOnly = try #require(SharedLocationStartRequest(
            listOnly: [SharedLocationRecipient(userId: alice, precision: .exact)], duration: .oneHour))
        #expect(!listOnly.withArrival(estimate).carriesArrival)
    }

    @Test("la passerelle annonce l'arrivée par acceptsArrival ; absente ou illisible, non")
    func ownSnapshot_readsAcceptsArrival() throws {
        func decode(_ object: [String: Any]) throws -> SharedLocationOwnSnapshot {
            try JSONDecoder().decode(SharedLocationOwnSnapshot.self, from: JSONSerialization.data(withJSONObject: object))
        }
        #expect(try decode(["recipients": [], "acceptsArrival": true]).acceptsArrival)
        #expect(try !decode(["recipients": []]).acceptsArrival)
        #expect(try !decode(["recipients": [], "acceptsArrival": "yes"]).acceptsArrival)
    }
}
