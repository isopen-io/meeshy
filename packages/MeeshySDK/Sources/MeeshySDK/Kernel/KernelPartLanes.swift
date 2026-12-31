import Foundation
import os

/// Les connexions des parts du Kernel (#26933). En HTTP/2, une session n'ouvre qu'une connexion par serveur : les parts lancées
/// ensemble s'y partagent le débit d'une seule, et la dernière servie finit par expirer. Ici chaque part prend la voie la moins
/// chargée, et chaque voie a sa connexion. Les demandes courtes gardent la leur.
final class KernelPartLanes: Sendable {
    static let count = 4
    /// Le silence toléré. Une part qu'on envoie met plus d'une minute à partir sur un réseau lent, sans que rien ne revienne ; une part
    /// qu'on lit se tait seulement quand la connexion est morte.
    static func patience(sending: Bool) -> TimeInterval { sending ? 180 : 60 }
    /// La session de l'app coupe tout échange à deux minutes, même quand il avance.
    static let wholeTransfer: TimeInterval = 900

    let sessions: [URLSession]
    private let loads: OSAllocatedUnfairLock<[Int]>

    init(_ session: URLSession, count: Int = KernelPartLanes.count) {
        sessions = (0..<count).map { _ in KernelService.uncached(session, wholeTransfer: Self.wholeTransfer) }
        loads = OSAllocatedUnfairLock(initialState: Array(repeating: 0, count: count))
    }

    /// Une session tient son délégué tant qu'elle n'est pas close.
    deinit { sessions.forEach { $0.finishTasksAndInvalidate() } }

    func ride<T: Sendable>(_ trip: @Sendable (URLSession) async throws -> T) async throws -> T {
        let lane = loads.withLock { loads in
            let free = loads.indices.min { loads[$0] < loads[$1] } ?? 0
            loads[free] += 1
            return free
        }
        defer { loads.withLock { $0[lane] -= 1 } }
        return try await trip(sessions[lane])
    }
}

/// L'avancée des parts qu'on envoie, octet après octet (#26945) : une photo tient en une seule, et « 0 % » jusqu'à la fin ne dirait rien.
/// Posé autour d'un envoi, il suit chacune de ses parts ; renvoyée, une part repart de zéro sous le même nom.
public enum KernelPartProgress {
    public typealias Report = @Sendable (_ part: String, _ sent: Int64) -> Void
    @TaskLocal public static var report: Report?
}

private final class KernelUploadWatch: NSObject, URLSessionTaskDelegate {
    private let part: String
    private let report: KernelPartProgress.Report

    init(part: String, report: @escaping KernelPartProgress.Report) {
        self.part = part
        self.report = report
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64,
                    totalBytesExpectedToSend: Int64) {
        report(part, totalBytesSent)
    }
}

extension KernelService {
    /// Une part, dans un sens ou dans l'autre, sur sa propre voie.
    func carryPart(_ endpoint: MeEndpoint, method: String, raw: Data? = nil, session: String? = nil, depositToken: String? = nil) async throws -> Data {
        let watch = raw == nil ? nil : KernelPartProgress.report.map { KernelUploadWatch(part: "\(endpoint)", report: $0) }
        return try await lanes.ride { [self] line in
            try await exchange(endpoint, method: method, raw: raw, session: session, depositToken: depositToken,
                               patience: KernelPartLanes.patience(sending: raw != nil), over: line, watchedBy: watch).data
        }
    }
}
