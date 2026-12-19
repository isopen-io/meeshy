import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// Ce que la barre a d'armé — l'éphémère, un voile (flou ou vue unique), et les effets d'apparition ou
/// en continu (#24592).
struct ComposerArmedProtections: Equatable {
    var ephemeral: EphemeralChoice?
    var blurred: Bool
    var viewOnce: Bool
    var effects: MessageEffectFlags = []
}

/// **Le détail d'une protection ou d'un effet armé s'affiche quelques secondes, puis
/// disparaît** (#22489, loi 12 de `docs/product/barre-de-saisie-vue-finale.md` ; tout effet depuis #24592).
///
/// Ensuite seule la couleur de l'outil, dans la rangée, dit ce qui est armé.
/// Désarmer retire le détail tout de suite.
struct ComposerProtectionNotice: Hashable {
    /// La protection annoncée ; `nil` pour un effet d'apparition ou en continu, qui prend l'accent.
    let protection: ComposerProtection?
    let text: String
    private var effectSymbol: String? = nil

    init(protection: ComposerProtection, text: String) {
        self.protection = protection
        self.text = text
    }

    init(effect: ComposerWandMenu.Effect) {
        protection = nil
        text = String(format: String(localized: "composer.effect.notice", defaultValue: "Effet armé · %@", bundle: .main),
                      ComposerWandCopy.label(effect))
        effectSymbol = effect.symbol
    }

    /// « Quelques secondes » : le détail paraît, puis part seul — sans décompte (#24574).
    nonisolated static let displayDuration: Duration = .seconds(3)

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
        let armedNow = next.effects.subtracting(previous.effects)
        return ComposerWandMenu.orderedEffects.first { effect in
            guard case .flag(let flag, _) = effect else { return false }
            return armedNow.contains(flag)
        }.map(ComposerProtectionNotice.init(effect:))
    }

    var symbol: String {
        switch protection {
        case .ephemeral: return MessageProtectionSymbols.ephemeralFilled
        case .viewOnce: return MessageProtectionSymbols.viewOnceFilled
        case .blurred: return MessageProtectionSymbols.blurredFilled
        case nil: return effectSymbol ?? ComposerWandMenu.wandSymbol
        }
    }

    /// La teinte du détail : celle de la protection, l'accent de la conversation pour un effet.
    func tint(effectTint: Color) -> Color {
        protection?.tint ?? effectTint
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

/// Le détail lui-même, dans la teinte de sa protection. Il paraît et part seul : aucun décompte ne
/// l'accompagne (#24574), la minuterie le retire.
struct ComposerProtectionNoticeChip: View {
    let notice: ComposerProtectionNotice
    let effectTint: Color

    var body: some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: notice.symbol)
                .font(.caption.weight(.semibold))
                .accessibilityHidden(true)
            Text(notice.text)
                .font(.footnote.weight(.semibold))
                .lineLimit(1)
        }
        .foregroundStyle(notice.tint(effectTint: effectTint))
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.xs)
        .background(Capsule().fill(notice.tint(effectTint: effectTint).opacity(0.15)))
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.xs)
        .accessibilityElement(children: .combine)
    }
}
