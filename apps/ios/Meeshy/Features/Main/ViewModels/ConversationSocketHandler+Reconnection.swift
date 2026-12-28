import Foundation
import Combine
import MeeshySDK
import os

extension ConversationSocketHandler {
    // MARK: - Reconnection Sync

    private static let syncCoalesceWindow: TimeInterval = 2.0

    func triggerSyncIfNeeded() {
        let now = Date()
        guard now.timeIntervalSince(lastSyncTriggerAt) > Self.syncCoalesceWindow else { return }
        lastSyncTriggerAt = now
        Task { [weak self] in
            await self?.delegate?.syncMissedMessages()
            await PendingStatusQueue.shared.flush()
            // Flush the OfflineQueue on socket reconnect. OutboxRetryScheduler
            // covers the network-reconnect path (NWPathMonitor) but a socket
            // reconnect without a NW path change (e.g. server restart) would
            // leave queued outbox records stranded until the next foreground.
            await OutboxFlushTrigger.flushNow()
        }
    }

    func subscribeToReconnect() {
        messageSocket.didReconnect
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                guard let self else { return }
                // Typing state from before the disconnect is stale — remote peers
                // will re-emit typing:start only if they are still typing.
                self.typingSafetyTimers.values.forEach { $0.invalidate() }
                self.typingSafetyTimers.removeAll()
                self.typingUserOrder.removeAll()
                self.typingUserEntries.removeAll()
                self.delegate?.typingParticipants.removeAll()
            }
            .store(in: &cancellables)

        threadCatchUp = ResumeThreadCatchUp(
            resumes: SocketResumeSignal.shared.outcomes.eraseToAnyPublisher(),
            reconnections: messageSocket.didReconnect.eraseToAnyPublisher(),
            catchUp: { [weak self] in self?.triggerSyncIfNeeded() }
        )
    }
}
