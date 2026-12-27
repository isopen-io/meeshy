import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit

// MARK: - Ce que le fil remet à sa barre

private struct ComposerTranslationVisitKey: EnvironmentKey {
    static let defaultValue: ConversationTranslationVisit? = nil
}

private struct ComposerIsFoldedKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// La visite du fil, qui porte l'offre de tout traduire (#26427) ; `nil` hors d'une conversation.
    var composerTranslationVisit: ConversationTranslationVisit? {
        get { self[ComposerTranslationVisitKey.self] }
        set { self[ComposerTranslationVisitKey.self] = newValue }
    }

    /// Repliée, la barre reste montée à hauteur nulle : ce qu'elle porterait ne se verrait pas.
    var composerIsFolded: Bool {
        get { self[ComposerIsFoldedKey.self] }
        set { self[ComposerIsFoldedKey.self] = newValue }
    }
}

// MARK: - La bande qui observe la visite

/// La bande unique observe la visite et reçoit son offre ; la barre, elle, ne se redessine pas (#24328).
struct ComposerTranslationAwareFieldBand<Band: View>: View {
    @ObservedObject var visit: ConversationTranslationVisit
    let text: String
    let railOpen: Bool
    @ViewBuilder let band: (ConversationTranslationOffer) -> Band

    var body: some View {
        band(visit.offer)
            .background { ComposerTranslationOfferPlace(visit: visit, text: text, railOpen: railOpen).id(ObjectIdentifier(visit)) }
    }
}

/// Ce qui dit à la visite si l'offre a où se montrer, et ce qui la retire : écrire, ou demander les emojis dont elle
/// tient la place.
private struct ComposerTranslationOfferPlace: View {
    let visit: ConversationTranslationVisit
    let text: String
    let railOpen: Bool
    @Environment(\.composerIsFolded) private var isFolded

    var body: some View {
        Color.clear
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onAppear { visit.placeIs(onScreen: !isFolded) }
            .onDisappear { visit.placeIs(onScreen: false) }
            .adaptiveOnChange(of: isFolded) { _, folded in visit.placeIs(onScreen: !folded) }
            .adaptiveOnChange(of: text) { _, _ in visit.tell(.typed) }
            .adaptiveOnChange(of: railOpen) { _, _ in visit.tell(.closed) }
    }
}

// MARK: - Les mots

/// « Toujours traduire cette conversation · Activer », puis « Cette conversation est traduite · Annuler ». La première
/// phrase est celle de la feuille de traduction : le même réglage a le même nom.
struct ComposerTranslationOfferWords {
    let isConfirmation: Bool

    init(_ offer: ConversationTranslationOffer) {
        if case .confirmation = offer { isConfirmation = true } else { isConfirmation = false }
    }

    var sentence: String {
        isConfirmation
            ? String(localized: "conversation.translation_offer.active", defaultValue: "Cette conversation est traduite", bundle: .main)
            : MeeshyTranslationSheetWords().setting(.conversation(isOn: false, writes: "translated"))
    }

    var verb: String {
        isConfirmation
            ? String(localized: "conversation.translation_offer.undo", defaultValue: "Annuler", bundle: .main)
            : String(localized: "conversation.translation_offer.activate", defaultValue: "Activer", bundle: .main)
    }

    /// Atteint sans avoir entendu la phrase, le verbe dit de quoi il parle.
    var spokenVerb: String { "\(verb), \(sentence)" }
}

// MARK: - L'offre

/// **L'offre de tout traduire, dans la bande au-dessus du champ (#26427)**, et sa confirmation de cinq secondes. Un
/// toucher ne retire pas le clavier. Elle s'annonce une fois à VoiceOver, à la suite de ce qu'il dit, sans prendre son
/// curseur. En très grand texte, le verbe passe sous la phrase.
struct ComposerTranslationOfferBand: View {
    let offer: ConversationTranslationOffer
    let tint: Color
    let visit: ConversationTranslationVisit

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.colorScheme) private var colorScheme

    private var words: ComposerTranslationOfferWords { ComposerTranslationOfferWords(offer) }
    private var ink: Color { MeeshyColors.textPrimary(isDark: colorScheme == .dark) }
    private var quietInk: Color { MeeshyColors.textSecondary(isDark: colorScheme == .dark) }

    var body: some View {
        let words = words
        let row = dynamicTypeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: MeeshySpacing.xs))
            : AnyLayout(HStackLayout(spacing: MeeshySpacing.sm))
        row {
            sentence(words)
            HStack(spacing: MeeshySpacing.xs) {
                verb(words)
                if !words.isConfirmation { closeButton }
            }
        }
        .padding(.leading, MeeshySpacing.md)
        .padding(.trailing, MeeshySpacing.xs)
        .padding(.top, MeeshySpacing.xs)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onAppear { announce() }
        .adaptiveOnChange(of: words.isConfirmation) { _, _ in announce() }
    }

    private func sentence(_ words: ComposerTranslationOfferWords) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: words.isConfirmation ? "checkmark" : "translate")
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(quietInk)
                .accessibilityHidden(true)
            Text(verbatim: words.sentence)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(ink)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// Le verbe du kit, dit avec sa phrase : la capsule n'est que son dessin.
    private func verb(_ words: ComposerTranslationOfferWords) -> some View {
        MeeshyButton(words.verb, kind: words.isConfirmation ? .text : .accent, size: .s44, tint: words.isConfirmation ? nil : tint) {
            visit.tell(words.isConfirmation ? .undo : .activate)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Text(verbatim: words.spokenVerb))
        .accessibilityInputLabels([Text(verbatim: words.verb)])
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { visit.tell(words.isConfirmation ? .undo : .activate) }
        .accessibilityIdentifier(words.isConfirmation ? "composer.translation-offer.undo" : "composer.translation-offer.activate")
    }

    private var closeButton: some View {
        Button { visit.tell(.closed) } label: {
            Image(systemName: "xmark")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundStyle(quietInk)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(verbatim: String(localized: "common.close", defaultValue: "Fermer", bundle: .main)))
        .accessibilityIdentifier("composer.translation-offer.close")
    }

    private func announce() {
        guard visit.takesAnnouncement() else { return }
        UIAccessibility.post(notification: .announcement, argument: NSAttributedString(
            string: ComposerTranslationOfferWords(visit.offer).sentence, attributes: [.accessibilitySpeechQueueAnnouncement: true]))
    }
}
