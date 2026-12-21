import Foundation
import Combine
import MeeshySDK
import UIKit
import os

extension ConversationSocketHandler {
    // MARK: - Typing Emission

    func onTextChanged(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if !trimmed.isEmpty {
            startTypingEmission()
            resetIdleTimer()
            ConversationViewingReporter.shared.activityOccurred(conversationId)
        } else {
            stopTypingEmission()
        }
    }

    private func resetIdleTimer() {
        typingIdleTimer?.invalidate()
        typingIdleTimer = Timer.scheduledTimer(withTimeInterval: Self.typingDebounceInterval, repeats: false) { [weak self] _ in
            Task { @MainActor [weak self] in
                self?.stopTypingEmission()
            }
        }
    }

    private func startTypingEmission() {
        guard BloodConversationDirectory.shared.isTraceOpen(.activity, in: conversationId, privacy: UserPreferencesManager.shared.privacy) else { return }

        if typingChannel == nil {
            typingChannel = startTyping()
        }

        guard typingTimer == nil else { return }
        typingTimer = Timer.scheduledTimer(withTimeInterval: Self.typingReemitInterval, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.typingChannel != nil else { return }
                self.typingChannel = self.startTyping()
            }
        }
    }

    /// Chiffrée par le relais dans une conversation e2ee, en clair ailleurs.
    private func startTyping() -> TypingChannel {
        if endToEndTyping?(true) == true { return .endToEnd }
        messageSocket.emitTypingStart(conversationId: conversationId)
        return .clear
    }

    func stopTypingEmission() {
        typingTimer?.invalidate()
        typingTimer = nil
        typingIdleTimer?.invalidate()
        typingIdleTimer = nil

        guard let channel = typingChannel else { return }
        typingChannel = nil
        switch channel {
        case .clear: messageSocket.emitTypingStop(conversationId: conversationId)
        case .endToEnd: _ = endToEndTyping?(false)
        }
    }

    // MARK: - Typing Safety Timers

    // Guard against runaway timer growth in large conversations: beyond this
    // cap we skip scheduling a new timer (the oldest entry stays at its current
    // timeout, which is the desired no-op for very large groups).
    // Cap set to 1000 to support large group chats (500+ participants) without
    // silently dropping typing indicators mid-conversation.
    private static let typingSafetyTimerCap = 1_000

    func resetTypingSafetyTimer(for userId: String) {
        if typingSafetyTimers[userId] == nil,
           typingSafetyTimers.count >= Self.typingSafetyTimerCap {
            return
        }
        typingSafetyTimers[userId]?.invalidate()
        typingSafetyTimers[userId] = Timer.scheduledTimer(withTimeInterval: Self.typingSafetyTimeout, repeats: false) { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self else { return }
                self.removeTypingUser(id: userId)
                self.typingSafetyTimers.removeValue(forKey: userId)
            }
        }
    }

    func clearTypingSafetyTimer(for userId: String) {
        typingSafetyTimers[userId]?.invalidate()
        typingSafetyTimers.removeValue(forKey: userId)
    }

    /// Roster of currently-typing users, keyed by userId so a same-name
    /// collision can't make one user's departure clear another's entry.
    /// `delegate.typingParticipants` is recomputed from this roster on every
    /// change, preserving first-seen order.
    func addTypingUser(id: String, name: String) {
        // L'avatar est relu à CHAQUE `typing:start`, pas seulement à la
        // première frappe : au tout premier événement l'auteur n'a
        // peut-être encore rien écrit dans ce fil (aucun `senderAvatarURL`
        // en mémoire), et le keepalive de frappe — un `typing:start` toutes
        // les ~3 s — rattrape le visage dès qu'il devient connu.
        typingUserEntries[id] = TypingParticipant(
            id: id,
            displayName: name,
            avatarURL: delegate?.localAvatarURL(forSender: id),
            ring: delegate?.localRing(forSender: id)
        )
        if !typingUserOrder.contains(id) {
            typingUserOrder.append(id)
        }
        publishTypingRoster()
    }

    func removeTypingUser(id: String) {
        guard typingUserEntries.removeValue(forKey: id) != nil else { return }
        typingUserOrder.removeAll { $0 == id }
        publishTypingRoster()
    }

    /// Republie le roster dans l'ordre de première apparition. Site unique :
    /// les deux mutations ci-dessus doivent produire exactement la même
    /// projection, sans quoi la rangée du fil et le bouton de retour au bas
    /// désigneraient des personnes différentes.
    private func publishTypingRoster() {
        delegate?.typingParticipants = typingUserOrder.compactMap { typingUserEntries[$0] }
    }
}
