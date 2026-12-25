import Testing
import Foundation
@testable import MeeshySDK

/// #26334 — ce qui vient de partir au bout de sa durée de vie ne revient pas
/// par une page en retard ; la mémoire en est bornée.
@Suite("RecentDepartures — ce qui vient de partir ne revient pas (#26334)")
struct RecentDeparturesTests {

    private static let now = Date(timeIntervalSince1970: 1_798_000_000)

    private static func ids(_ departures: RecentDepartures, after delay: TimeInterval) -> Set<String> {
        departures.ids(now: now.addingTimeInterval(delay))
    }

    @Test("un message parti se reconnaît une heure, sous ses deux identifiants")
    func bothIdentifiersForAnHour() {
        let departures = RecentDepartures()
        departures.note([DepartedMessage(localId: "cid-1", serverId: "m-1", conversationId: "c-1")], now: Self.now)
        departures.note([DepartedMessage(localId: "m-2", serverId: nil, conversationId: "c-1")], now: Self.now)

        #expect(Self.ids(departures, after: 0) == ["cid-1", "m-1", "m-2"])
        #expect(Self.ids(departures, after: RecentDepartures.lifetime) == ["cid-1", "m-1", "m-2"])
        #expect(Self.ids(departures, after: RecentDepartures.lifetime + 1).isEmpty)
    }

    @Test("une horloge d'appareil remise loin en arrière ne garde personne dehors")
    func aClockMovedBack() {
        let departures = RecentDepartures()
        departures.note([DepartedMessage(localId: "m-1", serverId: "m-1", conversationId: "c-1")], now: Self.now)

        #expect(Self.ids(departures, after: -2) == ["m-1"], "un réglage de quelques secondes ne rend pas le message")
        #expect(Self.ids(departures, after: -86_400).isEmpty)
    }

    @Test("bornée en nombre, elle garde les départs les plus récents")
    func boundedInNumber() {
        let departures = RecentDepartures()
        departures.note(
            (0...RecentDepartures.cap).map { DepartedMessage(localId: "m-\($0)", serverId: nil, conversationId: "c-1") }, now: Self.now)

        let ids = Self.ids(departures, after: 0)
        #expect(ids.count == RecentDepartures.cap)
        #expect(ids.contains("m-0") == false)
        #expect(ids.contains("m-\(RecentDepartures.cap)"))
    }
}
