import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Ce que la barre a d'armé — l'éphémère, et un voile (flou ou vue unique).
struct ComposerArmedProtections: Equatable {
    var ephemeral: EphemeralChoice?
    var blurred: Bool
    var viewOnce: Bool
}

/// **Le détail d'une protection armée s'affiche quelques secondes, puis
/// disparaît** (#22489, loi 12 de `docs/product/barre-de-saisie-vue-finale.md`).
///
/// Ensuite seule la couleur de l'outil, dans la rangée, dit que la protection
/// est armée. Désarmer retire le détail tout de suite.
struct ComposerProtectionNotice: Hashable {
    let protection: ComposerProtection
    let text: String

    /// « Quelques secondes » (écran 5 de la planche : « s'efface dans 3 s »).
    nonisolated static let displayDuration: Duration = .seconds(3)

    /// Les secondes qui restent, `elapsed` après l'apparition du détail —
    /// arrondies au-dessus, jamais négatives (« s'efface dans 3 s », 2, 1).
    nonisolated static func secondsLeft(after elapsed: Duration) -> Int {
        let total = seconds(displayDuration), spent = seconds(elapsed)
        return max(0, Int((total - spent).rounded(.up)))
    }

    /// Le décompte écrit à côté du détail (écran 5 de la planche).
    static func countdownText(secondsLeft: Int) -> String {
        String(format: String(localized: "composer.protection.notice.countdown",
                              defaultValue: "s'efface dans %lld s", bundle: .main), secondsLeft)
    }

    nonisolated private static func seconds(_ duration: Duration) -> Double {
        Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
    }

    /// Le détail qu'annonce le passage de `previous` à `next`, ou `nil` quand
    /// rien ne s'arme (désarmement, état identique).
    static func announcing(from previous: ComposerArmedProtections,
                           to next: ComposerArmedProtections) -> ComposerProtectionNotice? {
        if let choice = next.ephemeral, choice != previous.ephemeral {
            return .init(protection: .ephemeral, text: ephemeralText(choice))
        }
        if next.viewOnce, !previous.viewOnce {
            return .init(protection: .viewOnce,
                         text: String(localized: "composer.protection.notice.view_once",
                                      defaultValue: "Vue unique armée", bundle: .main))
        }
        if next.blurred, !previous.blurred {
            return .init(protection: .blurred,
                         text: String(localized: "composer.protection.notice.blurred",
                                      defaultValue: "Flou armé", bundle: .main))
        }
        return nil
    }

    var symbol: String {
        switch protection {
        case .ephemeral: return MessageProtectionSymbols.ephemeralFilled
        case .viewOnce: return MessageProtectionSymbols.viewOnceFilled
        case .blurred: return MessageProtectionSymbols.blurredFilled
        }
    }

    private static func ephemeralText(_ choice: EphemeralChoice) -> String {
        let detail: String
        switch choice {
        case .afterRead: detail = EphemeralChoiceCopy.chipLabel(choice)
        case .duration(let duration): detail = duration.displayLabel
        }
        return String(format: String(localized: "composer.protection.notice.ephemeral",
                                     defaultValue: "Éphémère armé · %@", bundle: .main), detail)
    }
}

/// La minuterie du détail : elle le pose quand une protection s'arme, le
/// retire après `displayDuration`, et l'annonce à VoiceOver. Elle vit sur la
/// bande unique, qui décide seule de le montrer (#22692) : quand les options
/// ou les mentions occupent la bande, le détail garde sa minuterie.
struct ComposerProtectionNoticeTimer: ViewModifier {
    let armed: ComposerArmedProtections
    let reduceMotion: Bool
    @Binding var notice: ComposerProtectionNotice?

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: armed) { previous, next in show(ComposerProtectionNotice.announcing(from: previous, to: next)) }
            // La minuterie suit le détail affiché : un nouveau détail la relance,
            // quitter l'écran l'annule (SwiftUI annule la tâche).
            .task(id: notice) {
                guard notice != nil else { return }
                do { try await Task.sleep(for: ComposerProtectionNotice.displayDuration) } catch { return }
                apply(nil)
            }
    }

    private func show(_ next: ComposerProtectionNotice?) {
        apply(next)
        if let text = next?.text { UIAccessibility.post(notification: .announcement, argument: text) }
    }

    /// Sous « Réduire les animations », le détail paraît et part en fondu
    /// (#22692) ; sinon il suit le rebond Meeshy.
    private func apply(_ value: ComposerProtectionNotice?) {
        withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { notice = value }
    }
}

/// Le détail lui-même, dans la teinte de sa protection, suivi de son
/// décompte (« s'efface dans 3 s », écran 5 de la planche). L'hôte le
/// remonte (`.id`) à chaque nouveau détail : le décompte repart de la durée.
struct ComposerProtectionNoticeChip: View {
    let notice: ComposerProtectionNotice
    @State private var shownAt = Date()

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.xs) {
                Image(systemName: notice.symbol)
                    .font(.caption.weight(.semibold))
                    .accessibilityHidden(true)
                Text(notice.text)
                    .font(.footnote.weight(.semibold))
                    .lineLimit(1)
            }
            .foregroundStyle(notice.protection.tint)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.xs)
            .background(Capsule().fill(notice.protection.tint.opacity(0.15)))
            TimelineView(.periodic(from: shownAt, by: 1)) { context in
                Text(ComposerProtectionNotice.countdownText(
                    secondsLeft: ComposerProtectionNotice.secondsLeft(after: .seconds(context.date.timeIntervalSince(shownAt)))))
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
                    .lineLimit(1)
            }
            .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.updatesFrequently)
    }
}
