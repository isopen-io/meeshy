import Foundation
import os

/// **Ce qui vient de quitter l'appareil au bout de sa durée de vie** (#26334).
/// Une page partie avant la fin, ou servie par un serveur dont l'horloge
/// retarde, ne le rend ni au fil ni aux citations. Bornée en NOMBRE et en
/// DURÉE ; écrite et lue sous le verrou d'écriture de la base, donc dans son
/// ordre.
final class RecentDepartures: Sendable {
    static let cap = 2_048
    static let lifetime: TimeInterval = 3_600

    private struct Entry: Sendable {
        let id: String
        let leftAt: Date
    }

    private let entries = OSAllocatedUnfairLock<[Entry]>(initialState: [])

    func note(_ departed: [DepartedMessage], now: Date = Date()) {
        let left = departed.flatMap { [$0.localId, $0.serverId].compactMap { $0 } }.map { Entry(id: $0, leftAt: now) }
        guard !left.isEmpty else { return }
        entries.withLock { $0 = Array((Self.kept($0, now: now) + left).suffix(Self.cap)) }
    }

    func ids(now: Date = Date()) -> Set<String> {
        Set(entries.withLock { Self.kept($0, now: now) }.map(\.id))
    }

    /// Dans les deux sens : une horloge d'appareil remise loin en arrière ne garde personne dehors.
    private static func kept(_ entries: [Entry], now: Date) -> [Entry] {
        entries.filter { abs(now.timeIntervalSince($0.leftAt)) <= Self.lifetime }
    }
}
