import Foundation
import MeeshySDK
import MeeshyUI

@MainActor
protocol TranslationAnnouncing {
    func announce(
        _ entry: TranslationRequestLedger.Entry, isVisible: Bool, isProtected: Bool,
        see: @escaping () -> Void, retry: @escaping () -> Void
    )
}

/// **La pilule qui dit qu'une traduction demandée est prête, ou qu'elle a échoué (#26314).** Une seule fois, et groupée
/// quand plusieurs se concluent ensemble. Miroir de `apps/web/src/lib/translation/announcer.ts`.
@MainActor
final class TranslationAnnouncer: TranslationAnnouncing {
    nonisolated deinit {}

    static let grouping: Duration = .milliseconds(400)

    struct Pill: Equatable {
        let tone: TranslationAnnouncement.Tone
        let message: String
        /// `nil` : plusieurs contenus, aucun seul endroit où mener.
        let actionLabel: String?
    }

    private struct Said {
        let language: String
        let announcement: TranslationAnnouncement
        let open: () -> Void
    }

    private let words: () -> MeeshyTranslationSheetWords
    private let show: @MainActor (Pill, @escaping () -> Void) -> Void
    private var waiting: [Said] = []

    init(
        words: @escaping () -> MeeshyTranslationSheetWords = { MeeshyTranslationSheetWords() },
        show: (@MainActor (Pill, @escaping () -> Void) -> Void)? = nil
    ) {
        self.words = words
        self.show = show ?? Self.toast
    }

    func announce(
        _ entry: TranslationRequestLedger.Entry, isVisible: Bool, isProtected: Bool,
        see: @escaping () -> Void, retry: @escaping () -> Void
    ) {
        guard let announcement = TranslationAnnouncement(
            state: entry.request.state, failure: entry.request.failure,
            isAutomatic: false, isVisible: isVisible, isProtected: isProtected, wasAnnounced: false
        ) else { return }
        waiting.append(Said(language: entry.request.targetLanguage, announcement: announcement,
                            open: announcement.opens == .sheet ? retry : see))
        guard waiting.count == 1 else { return }
        Task {
            do { try await Task.sleep(for: Self.grouping) } catch { return }
            flush()
        }
    }

    private func flush() {
        let said = waiting
        waiting = []
        let isFailure = said.allSatisfy { $0.announcement.tone == .error }
        let counted = isFailure ? said : said.filter { $0.announcement.tone != .error }
        guard let first = counted.first else { return }
        let words = words()
        guard counted.count > 1 else {
            let tone = first.announcement.tone
            show(Pill(tone: tone, message: words.pill(tone, language: first.language),
                      actionLabel: first.announcement.opens == .sheet ? words.retry : words.see), first.open)
            return
        }
        show(Pill(tone: isFailure ? .error : .success,
                  message: isFailure ? words.manyFailed(counted.count) : words.manyReady(counted.count), actionLabel: nil), {})
    }

    private static func toast(_ pill: Pill, open: @escaping () -> Void) {
        let type: FeedbackToastType = switch pill.tone {
        case .success: .success
        case .warning: .warning
        case .error: .error
        }
        let toast = FeedbackToast(message: pill.message, type: type, actionLabel: pill.actionLabel)
        let manager = FeedbackToastManager.shared
        if type == .error {
            manager.showError(toast, tapAction: open)
        } else {
            manager.showSuccess(toast, tapAction: open)
        }
    }
}
