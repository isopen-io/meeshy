import Combine
import Foundation
import Testing
@testable import MeeshySDK

/// L'HEURE D'ARRIVÉE D'UN PROCHE, LUE SUR iOS (#24806, moitié lecteur de #24709 ; contrat #24706) — la passerelle sert
/// `arrival: { arrivesAt, remainingMeters }` au seul lecteur en précision exacte. Elle se lit sans jamais faire tomber
/// la position, ne vaut que portée par une position fraîche, et ne dit jamais un temps négatif.
struct SharedLocationArrivalTests {

    private let t0 = Date(timeIntervalSince1970: 1_800_000_000)

    private func decode(_ object: [String: Any]) -> SharedLocationChanged? {
        guard let data = try? JSONSerialization.data(withJSONObject: object) else { return nil }
        return try? JSONDecoder().decode(SharedLocationChanged.self, from: data)
    }

    private func wire(arrival: Any? = nil) -> [String: Any] {
        var wire: [String: Any] = [
            "userId": "u1", "latitude": 48.85, "longitude": 2.35, "precision": "exact", "radiusMeters": 12,
            "updatedAt": "2026-11-13T10:00:00.000Z", "expiresAt": "2026-11-13T11:00:00.000Z",
        ]
        if let arrival { wire["arrival"] = arrival }
        return wire
    }

    @Test("l'arrivée servie se lit avec la position")
    func received_arrivalIsRead() throws {
        let changed = try #require(decode(wire(arrival: ["arrivesAt": "2026-11-13T10:12:00.000Z", "remainingMeters": 2400])))
        let arrival = try #require(changed.arrival)
        #expect(arrival.remainingMeters == 2400)
        #expect(arrival.arrivesAt == WireDate.date(from: "2026-11-13T10:12:00.000Z"))
    }

    @Test("absente, illisible, négative ou hors bornes : l'arrivée est nil et la position reste")
    func received_arrivalIsTolerant() throws {
        #expect(try #require(decode(wire())).arrival == nil)
        let odd: [Any] = [
            NSNull(), "12 min", 7,
            ["arrivesAt": "demain", "remainingMeters": 10],
            ["arrivesAt": "2026-11-13T10:12:00.000Z"],
            ["arrivesAt": "2026-11-13T10:12:00.000Z", "remainingMeters": -10],
            ["arrivesAt": "2026-11-13T10:12:00.000Z", "remainingMeters": 30_000_000],
            ["arrivesAt": "2026-11-13T10:12:00.000Z", "remainingMeters": "2400"],
        ]
        for value in odd {
            let changed = try #require(decode(wire(arrival: value)))
            #expect(changed.arrival == nil)
            #expect(changed.userId == "u1")
        }
    }

    @Test("le direct remplace la position entière : un envoi sans arrivée l'efface chez moi")
    @MainActor
    func live_changeWithoutArrival_clearsIt() throws {
        let live = SharedLocationsLive(
            viewerId: { "me" }, snapshot: { _ in [] },
            changedEvents: .init(Empty()), endedEvents: .init(Empty()), connected: .init(Empty()),
            now: { self.t0 })
        let arrival = try #require(SharedLocationArrival(arrivesAt: t0.addingTimeInterval(720), remainingMeters: 2400))
        live.receive(changed(at: t0, arrival: arrival))
        #expect(live.byUser["u1"]?.arrival == arrival)
        live.receive(changed(at: t0.addingTimeInterval(10), arrival: nil))
        #expect(live.byUser["u1"] != nil)
        #expect(live.byUser["u1"]?.arrival == nil)
    }

    @Test("minute entamée, jamais négative ; rien sur une position de cinq minutes ou plus")
    func shown_followsTheWebRule() throws {
        let arrival = try #require(SharedLocationArrival(arrivesAt: t0.addingTimeInterval(11 * 60 + 1), remainingMeters: 2400))
        #expect(arrival.shown(updatedAt: t0, now: t0) == SharedLocationShownArrival(minutes: 12, meters: 2400))
        #expect(arrival.shown(updatedAt: t0, now: t0.addingTimeInterval(299))?.minutes == 7)
        #expect(arrival.shown(updatedAt: t0, now: t0.addingTimeInterval(300)) == nil)
        let late = try #require(SharedLocationArrival(arrivesAt: t0.addingTimeInterval(-90), remainingMeters: 30))
        #expect(late.shown(updatedAt: t0, now: t0)?.minutes == 0)
        #expect(SharedLocationArrival(arrivesAt: t0, remainingMeters: -1) == nil)
    }

    private func changed(at updatedAt: Date, arrival: SharedLocationArrival?) -> SharedLocationChanged {
        SharedLocationChanged(userId: "u1", latitude: 48.85, longitude: 2.35, precision: .exact, radiusMeters: 12,
                              updatedAt: updatedAt, expiresAt: updatedAt.addingTimeInterval(3600), arrival: arrival)
    }
}
