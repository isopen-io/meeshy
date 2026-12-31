import Foundation
import os
import Testing
@testable import MeeshySDK

/// Des parts lancées ensemble ne partagent pas une connexion (#26933).
struct KernelPartLanesTests {
    @Test func partsSentTogether_eachRideTheirOwnConnection() async throws {
        let lanes = KernelPartLanes(URLSession(configuration: .ephemeral), count: 3)
        let ridden = OSAllocatedUnfairLock(initialState: [ObjectIdentifier]())
        try await withThrowingTaskGroup(of: Void.self) { group in
            for _ in 0..<3 {
                group.addTask {
                    try await lanes.ride { line in
                        ridden.withLock { $0.append(ObjectIdentifier(line)) }
                        while ridden.withLock({ $0.count }) < 3 { try await Task.sleep(for: .milliseconds(1)) }
                    }
                }
            }
            try await group.waitForAll()
        }
        #expect(Set(ridden.withLock { $0 }).count == 3)
    }

    @Test func aFailedTrip_freesItsLane() async throws {
        let lanes = KernelPartLanes(URLSession(configuration: .ephemeral), count: 2)
        await #expect(throws: URLError.self) { try await lanes.ride { _ in throw URLError(.timedOut) } }
        let first = try await lanes.ride { ObjectIdentifier($0) }
        #expect(first == ObjectIdentifier(lanes.sessions[0]))
    }

    /// Un réseau muet se dit plus vite à qui attend une vidéo qu'à un envoi en arrière-plan.
    @Test func aReadGivesUpOnSilence_soonerThanASend() {
        #expect(KernelPartLanes.patience(sending: false) < KernelPartLanes.patience(sending: true))
        #expect(KernelPartLanes.patience(sending: true) < KernelPartLanes.wholeTransfer)
    }

    /// Rien de ce que les voies portent ne va au cache du disque ; l'épinglage de certificat les suit.
    @Test func everyLane_isUncachedAndKeepsTheDelegate() {
        final class Delegate: NSObject, URLSessionDelegate {}
        let delegate = Delegate()
        let app = URLSession(configuration: .default, delegate: delegate, delegateQueue: nil)
        defer { app.invalidateAndCancel() }
        let lanes = KernelPartLanes(app)
        for lane in lanes.sessions {
            #expect(lane.configuration.urlCache == nil && lane.delegate === delegate)
            #expect(lane.configuration.timeoutIntervalForResource == KernelPartLanes.wholeTransfer)
        }
        withExtendedLifetime(lanes) {}
    }
}
