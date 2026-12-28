import Foundation
import Combine
import MeeshySDK
import os

extension ConversationSocketHandler {
    // MARK: - Reconnection Sync

    private static let syncCoalesceWindow: TimeInterval = 2.0

    func triggerSyncIfNeeded() {
        guard Date().timeIntervalSince(lastSyncTriggerAt) > Self.syncCoalesceWindow else { return }
        triggerSync()
    }

    /// Une lecture partie avant que la socket ne retrouve ses salles ne couvre pas ce que la coupure a fait manquer
    /// (#26647) : une reconnexion relit toujours, sans fenêtre d'anti-rafale, et DERRIÈRE une lecture encore en vol —
    /// lancée à côté, `ConversationCatchUpGate` la ferait rejoindre celle d'avant.
    private func triggerSync() {
        lastSyncTriggerAt = Date()
        let earlierRead = missedMessagesRead
        let read = Task { [weak self] in
            await earlierRead?.value
            await self?.delegate?.syncMissedMessages()
        }
        missedMessagesRead = read
        // Flush the OfflineQueue on socket reconnect. OutboxRetryScheduler
        // covers the network-reconnect path (NWPathMonitor) but a socket
        // reconnect without a NW path change (e.g. server restart) would
        // leave queued outbox records stranded until the next foreground.
        Task { [flushPending] in
            await read.value
            await flushPending()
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
                self.triggerSync()
            }
            .store(in: &cancellables)

        // Un retour dans l'app s'efface devant la reconnexion qui le suit (#26647) : seuls relisent ici ceux qu'elle ne
        // rattrape pas — sockets gardés ouverts par un appel, qui ont pu manquer ce que les pushs ont apporté, ou
        // reconnexion qui tarde.
        uncoveredReturns
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in
                self?.triggerSyncIfNeeded()
            }
            .store(in: &cancellables)
    }
}
