import Foundation
import Combine
import UIKit
import MeeshySDK
import MeeshyUI

@MainActor
final class FeedbackToastManager: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = FeedbackToastManager()
    static let showToastNotification = FeedbackToastCenter.notificationName

    @Published var currentToast: FeedbackToast?
    var onTapAction: (() -> Void)?

    private var dismissTask: Task<Void, Never>?
    private var cancellables = Set<AnyCancellable>()

    private init() {
        observeSDKToasts()
        wireAuthLogoutHook()
    }

    // MARK: - Session quiesce (P1, Q1 — logout)

    /// Q1 — un toast triggé pour user A juste avant `logout()` ne doit pas
    /// continuer à s'afficher après que la session A soit terminée. Pattern
    /// calqué sur `ConversationAudioCoordinator.wireAuthLogoutHook`.
    private func wireAuthLogoutHook() {
        AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .dropFirst()
            .filter { !$0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.clearAll() }
            .store(in: &cancellables)
    }

    /// Q1 — purge tout toast pending + son tap handler.
    func clearAll() {
        dismissTask?.cancel()
        currentToast = nil
        onTapAction = nil
    }

    func show(_ message: String, type: FeedbackToastType = .success) {
        present(FeedbackToast(message: message, type: type))
    }

    func show(_ message: String, type: FeedbackToastType = .success, tapAction: @escaping () -> Void) {
        present(FeedbackToast(message: message, type: type, isTappable: true), tapAction: tapAction)
    }

    func show(_ toast: FeedbackToast, tapAction: (() -> Void)?) {
        if toast.type == .error { HapticFeedback.error() } else if toast.type == .success { HapticFeedback.success() }
        present(toast, tapAction: tapAction)
    }

    func showError(_ message: String) {
        HapticFeedback.error()
        present(FeedbackToast(message: message, type: .error))
    }

    func showError(_ message: String, tapAction: @escaping () -> Void) {
        HapticFeedback.error()
        present(FeedbackToast(message: message, type: .error, isTappable: true), tapAction: tapAction)
    }

    /// Un échec qui se reprend : le toast porte son verbe (« Réessayer »).
    func showError(_ toast: FeedbackToast, tapAction: @escaping () -> Void) {
        HapticFeedback.error()
        present(toast, tapAction: tapAction)
    }

    /// Un AVERTISSEMENT bref — une limite atteinte n'est pas une erreur : la
    /// vibration d'avertissement, la pilule ORANGE (#26115), l'annonce VoiceOver.
    func showNotice(_ message: String) {
        HapticFeedback.warning()
        present(FeedbackToast(message: message, type: .warning))
    }

    func showSuccess(_ message: String) {
        HapticFeedback.success()
        present(FeedbackToast(message: message, type: .success))
    }

    /// Un succès qui mène quelque part : le toast porte son verbe (« Ouvrir »).
    func showSuccess(_ toast: FeedbackToast, tapAction: @escaping () -> Void) {
        HapticFeedback.success()
        present(toast, tapAction: tapAction)
    }

    /// Le toast parti emporte son geste : une fermeture capturée (des médias en clair, #23671) ne lui survit pas.
    func dismiss() {
        dismissTask?.cancel()
        currentToast = nil
        onTapAction = nil
    }

    /// Single funnel for surfacing a toast: cancels any pending dismiss, stores
    /// the tap handler, posts a VoiceOver announcement, and schedules a
    /// VoiceOver-aware auto-dismiss. Haptics stay at each entry point because
    /// they differ by toast type.
    private func present(_ toast: FeedbackToast, tapAction: (() -> Void)? = nil) {
        dismissTask?.cancel()
        onTapAction = tapAction
        currentToast = toast
        let priority: AdaptiveAccessibility.AnnouncementPriority = toast.type == .error ? .high : .normal
        AdaptiveAccessibility.announce(toast.spokenLabel, priority: priority)
        scheduleDismiss(duration: Self.dismissDelay(
            isTappable: toast.isTappable,
            voiceOverRunning: UIAccessibility.isVoiceOverRunning
        ))
    }

    /// Auto-dismiss delay (nanoseconds). Tappable toasts linger longer; with
    /// VoiceOver on, every toast stays at least 6s so the user can hear the
    /// announcement and read the message before it disappears.
    static func dismissDelay(isTappable: Bool, voiceOverRunning: Bool) -> UInt64 {
        let base: UInt64 = isTappable ? 6_000_000_000 : 3_000_000_000
        return voiceOverRunning ? max(base, 6_000_000_000) : base
    }

    private func scheduleDismiss(duration: UInt64 = 3_000_000_000) {
        dismissTask = Task { @MainActor in
            guard await cancellableSleep(for: .nanoseconds(duration)), !Task.isCancelled else { return }
            currentToast = nil
            onTapAction = nil
        }
    }

    nonisolated private func observeSDKToasts() {
        NotificationCenter.default.addObserver(
            forName: FeedbackToastCenter.notificationName,
            object: nil,
            queue: .main
        ) { [weak self] notification in
            guard let self else { return }

            guard let toast = FeedbackToastCenter.decode(notification) else { return }
            let message = toast.message
            let isSuccess = toast.isSuccess

            Task { @MainActor in
                if isSuccess {
                    self.showSuccess(message)
                } else {
                    self.showError(message)
                }
            }
        }
    }
}

// MARK: - La limite quotidienne de gestes (#9571)

/// Le message d'un refus `DAILY_COMMENT_LIMIT` / `DAILY_REACTION_LIMIT` : clair,
/// dans la langue de l'app, avec l'heure de remise à zéro dans le fuseau de
/// l'appareil (`resetAt`). Le texte servi par la passerelle n'est qu'un repli
/// français : il n'est jamais montré.
enum DailyGestureLimitNotice {

    static func text(for limit: DailyGestureLimit, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        guard let resetAt = limit.resetAt else {
            switch limit.gesture {
            case .comment:
                return String(localized: "post.daily_limit.comment.untimed",
                              defaultValue: "Limite de commentaires du jour atteinte — vos étincelles ne bougent pas.", bundle: .main)
            case .reaction:
                return String(localized: "post.daily_limit.reaction.untimed",
                              defaultValue: "Limite de réactions du jour atteinte — vos étincelles ne bougent pas.", bundle: .main)
            case .unlinkedRecipients:
                return onlyUnlinkedRecipientsText
            }
        }
        let time = resetTime(resetAt, locale: locale, timeZone: timeZone)
        switch limit.gesture {
        case .comment:
            return String(localized: "post.daily_limit.comment",
                          defaultValue: "Limite de commentaires atteinte — vos étincelles ne bougent pas. Reprise à \(time).",
                          bundle: .main)
        case .unlinkedRecipients:
            return onlyUnlinkedRecipientsText
        case .reaction:
            return String(localized: "post.daily_limit.reaction",
                          defaultValue: "Limite de réactions atteinte — vos étincelles ne bougent pas. Reprise à \(time).",
                          bundle: .main)
        }
    }

    /// **Trop de personnes choisies sans lien aujourd'hui** (#14169) : ni une
    /// cadence ni une heure — l'auteur retire ces personnes, ou revient demain.
    static var onlyUnlinkedRecipientsText: String {
        String(localized: "post.audience.only_unlinked_limit",
               defaultValue: "Trop de personnes sans lien avec vous aujourd’hui. Retirez-en, ou réessayez demain.",
               bundle: .main)
    }

    /// Le message d'un refus du jour, quand `error` en est un ; `nil` sinon.
    static func refusalText(_ error: Error) -> String? {
        DailyGestureLimit.from(error).map { text(for: $0) }
    }

    /// L'heure de remise à zéro, courte, dans le fuseau et la langue de l'appareil.
    static func resetTime(_ date: Date, locale: Locale = .current, timeZone: TimeZone = .current) -> String {
        let formatter = DateFormatter()
        formatter.locale = locale
        formatter.timeZone = timeZone
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter.string(from: date)
    }

    /// Le message d'une mutation que la file a abandonnée sur une limite du jour.
    static func exhaustedText(clientMutationId: String) -> String? {
        DailyGestureLimitLedger.shared.take(clientMutationId: clientMutationId).map { text(for: $0) }
    }

    /// Montre la limite du jour quand `error` en est une, `fallback` sinon : un seul toast.
    static func showError(_ error: Error, otherwise fallback: String, toasts: FeedbackToastManager = .shared) {
        toasts.showError(refusalText(error) ?? fallback)
    }

    /// Montre le message quand `error` est une limite du jour ; `true` si c'en était une.
    @discardableResult
    static func surface(_ error: Error, toasts: FeedbackToastManager = .shared) -> Bool {
        guard let limit = DailyGestureLimit.from(error) else { return false }
        toasts.showError(text(for: limit))
        return true
    }
}

// MARK: - Une publication que la modération retient (#10325)

/// Le motif d'un refus de rouvrir ou de republier une publication, dans la
/// langue de l'app : tenue hors ligne par la modération, republication plus
/// large que sa source, ou source qui n'est plus servie. Le texte de la
/// passerelle n'est jamais montré.
enum PostAvailabilityNotice {

    static func text(for refusal: PostAvailabilityRefusal) -> String {
        switch refusal {
        case .moderationHeld:
            return String(localized: "post.availability.moderation_held",
                          defaultValue: "Mise hors ligne par la modération : son audience ne peut plus être élargie.",
                          bundle: .main)
        case .repostAudienceBroader:
            return String(localized: "post.availability.repost_broader",
                          defaultValue: "Une republication ne peut pas être vue par plus de monde que l’original.",
                          bundle: .main)
        case .sourceUnavailable:
            return String(localized: "post.availability.source_unavailable",
                          defaultValue: "Cette publication n’est plus disponible.",
                          bundle: .main)
        }
    }

    /// Le motif quand `error` est un refus de disponibilité ; `nil` sinon.
    static func refusalText(_ error: Error) -> String? {
        PostAvailabilityRefusal.from(error).map { text(for: $0) }
    }

    /// Le message à montrer pour un échec d'édition ou de republication : la
    /// limite du jour, puis le motif de disponibilité, puis `fallback`.
    static func message(for error: Error, otherwise fallback: String) -> String {
        DailyGestureLimitNotice.refusalText(error) ?? refusalText(error) ?? fallback
    }

    /// Montre `message(for:otherwise:)` : un seul toast.
    static func showError(_ error: Error, otherwise fallback: String, toasts: FeedbackToastSurfacing = FeedbackToastManager.shared) {
        toasts.showError(message(for: error, otherwise: fallback))
    }
}
