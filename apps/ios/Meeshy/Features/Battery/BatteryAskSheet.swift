import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA MODALE « TU AS LA CHARGE ? » (spec « Tu as la charge ? » § 2) : la personne qui demande avec SON glyphe batterie
/// (le niveau joint à la demande), MA charge actuelle — ce qui partira —, Oui et Non. Les deux réponses envoient mon niveau
/// une fois ; fermer — la croix ou le glisser — n'envoie rien.
struct BatteryAskSheet: View {
    let ask: BatteryAsked
    /// Mon niveau à cet instant ; `nil` (simulateur, tablette) : la jauge n'est pas montrée.
    let own: BatteryReport?
    let answer: @MainActor (BatteryAskAnswer) async -> BatteryAskAnswerOutcome
    let close: () -> Void

    @State private var sending: BatteryAskAnswer?
    @State private var failure: String?
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let avatarSize: CGFloat = 128

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            GeometryReader { geo in
                ScrollView {
                    question.frame(maxWidth: .infinity, minHeight: geo.size.height)
                }
            }
            HStack(spacing: MeeshySpacing.md) {
                answerButton(.no, kind: .outline)
                answerButton(.yes, kind: .primary)
            }
            if let failure {
                Text(failure)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(colorScheme == .dark ? MeeshyColors.error : MeeshyColors.errorInk)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .transition(.move(edge: .top).combined(with: .opacity))
                    .accessibilityIdentifier("battery.ask.failure")
            }
        }
        .padding(MeeshySpacing.xl)
        .overlay(alignment: .topTrailing) {
            MeeshyGlassButton(systemImage: "xmark", label: BatteryAskWording.close, size: .s36, action: close)
                .padding(MeeshySpacing.md)
                .accessibilityIdentifier("battery.ask.close")
        }
        .meeshyMotion(.rise, value: failure)
        .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.fraction(0.68), .large])
        .accessibilityIdentifier("battery.ask.sheet")
    }

    private var question: some View {
        VStack(spacing: MeeshySpacing.xl) {
            avatar
            Text(BatteryAskWording.title(name: ask.asker.name))
                .font(.title.weight(.bold))
                .accessibilityAddTraits(.isHeader)
            if let own { BatteryAskOwnLevel(report: own) }
            Text(BatteryAskWording.body)
                .font(.subheadline)
                .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, MeeshySpacing.sm)
    }

    /// La présence du demandeur est celle que la passerelle sert déjà au lecteur (#10944), lue comme la carte des
    /// demandes de relevé la lit (`BatteryPullRequestsCard`) : sans présence servie, aucun point.
    private var avatar: some View {
        LivePresence {
            MeeshyAvatar(name: ask.asker.name, context: .custom(Self.avatarSize), avatarURL: ask.asker.avatar,
                         presenceState: PresenceManager.shared.knownPresenceState(for: ask.asker.id),
                         ring: KnownPeopleCache.shared.ring(for: ask.asker.id, served: ask.asker.avatarRing),
                         isDark: colorScheme == .dark)
        }
        .overlay {
            if let battery = ask.askerBattery {
                BatteryGlyph(state: battery.readerState(of: ask.asker.id), layout: AvatarContext.custom(Self.avatarSize).badgeLayout)
                    .equatable()
                    .avatarBadge(in: .topLeading, of: AvatarContext.custom(Self.avatarSize).badgeLayout)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func answerButton(_ value: BatteryAskAnswer, kind: MeeshyButtonKind) -> some View {
        MeeshyButton(BatteryAskWording.answerLabel(value), kind: kind, size: .s56, width: .fill,
                     isPending: sending == value) {
            guard sending == nil else { return }
            sending = value
            failure = nil
            Task {
                let outcome = await answer(value)
                sending = nil
                failure = BatteryAskWording.inlineFailure(for: outcome)
                if let failure {
                    UIAccessibility.post(notification: .announcement, argument: failure)
                } else if let notice = BatteryAskWording.notice(for: outcome) {
                    FeedbackToastManager.shared.showError(notice)
                }
            }
        }
        .disabled(sending != nil)
        .accessibilityIdentifier("battery.ask.\(value.rawValue)")
    }
}

/// Ma charge telle qu'elle partira : la pile, et son niveau en grand.
struct BatteryAskOwnLevel: View {
    let report: BatteryReport
    @Environment(\.colorScheme) private var colorScheme

    private var tint: Color {
        if report.charging { return MeeshyColors.success }
        return report.level > BatteryContract.lowThreshold ? MeeshyColors.success : MeeshyColors.warning
    }

    /// La pile, à l'encre du texte : celle du kit est faite pour les photos, son liseré blanc se perd sur un fond clair.
    private var cell: some View {
        HStack(spacing: MeeshySpacing.xxs) {
            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                .strokeBorder(.primary, lineWidth: 3)
                .frame(width: 76, height: 38)
                .overlay(alignment: .leading) {
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .fill(tint)
                        .frame(width: 66 * MeeshyBatteryLevelIcon.fillFraction(level: report.level), height: 28)
                        .padding(.leading, 5)
                }
                .overlay { if report.charging { Image(systemName: "bolt.fill").font(MeeshyFont.fixedGlyph(18, weight: .bold)) } }
            Capsule().fill(.primary).frame(width: 4, height: 14)
        }
        .accessibilityHidden(true)
    }

    private var percent: String { (Double(report.level) / 100).formatted(.percent.precision(.fractionLength(0))) }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.lg) { cell; words }
            VStack(spacing: MeeshySpacing.md) { cell; words }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.vertical, MeeshySpacing.md)
        .background(RoundedRectangle(cornerRadius: MeeshyRadius.xl).fill(MeeshyColors.controlFill(isDark: colorScheme == .dark)))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("battery.ask.own")
    }

    private var words: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(BatteryAskWording.ownLevel).font(.subheadline)
                .foregroundStyle(MeeshyColors.textSecondary(isDark: colorScheme == .dark))
            Text(percent).font(.system(.largeTitle, design: .rounded).weight(.bold)).monospacedDigit()
        }
    }
}

/// La modale posée sur toute l'app, présentée par le centre ; la fermer par le glisser n'envoie rien non plus.
struct BatteryAskOverlay: ViewModifier {
    @ObservedObject var center: BatteryAskCenter

    func body(content: Content) -> some View {
        content.sheet(item: Binding(get: { center.pending }, set: { if $0 == nil { center.dismiss() } })) { ask in
            BatteryAskSheet(ask: ask, own: center.ownBattery, answer: { await center.answer($0) }, close: { center.dismiss() })
        }
    }
}

/// Les mots de « Tu as la charge ? ». Une seule source pour les sept langues — le catalogue.
nonisolated enum BatteryAskWording {
    static var action: String {
        String(localized: "battery.ask.action", defaultValue: "Tu as la charge ?", bundle: .main)
    }
    static var explain: String {
        String(localized: "battery.ask.explain", defaultValue: "Ton niveau part avec la demande ; sa réponse donne le sien", bundle: .main)
    }
    static var requested: String {
        String(localized: "battery.ask.requested", defaultValue: "Demande envoyée", bundle: .main)
    }
    static func hint(name: String) -> String {
        String(format: String(localized: "battery.ask.hint", defaultValue: "Demande à %@ s'il a de la batterie, ton niveau joint", bundle: .main), name)
    }
    static var tooSoon: String {
        String(localized: "battery.ask.tooSoon", defaultValue: "Déjà demandé il y a moins de 5 minutes", bundle: .main)
    }
    static var forbidden: String {
        String(localized: "battery.ask.forbidden", defaultValue: "Seul un Sang peut le demander", bundle: .main)
    }
    static var failed: String {
        String(localized: "battery.ask.failed", defaultValue: "Demande non envoyée, réessaie", bundle: .main)
    }
    static func title(name: String) -> String {
        String(format: String(localized: "battery.ask.sheet.title", defaultValue: "%@ demande si tu as la charge", bundle: .main), name)
    }
    static var ownLevel: String {
        String(localized: "battery.ask.sheet.own", defaultValue: "Ta charge", bundle: .main)
    }
    static var body: String {
        String(localized: "battery.ask.sheet.body", defaultValue: "Oui ou non, ton niveau de batterie lui sera envoyé une fois.", bundle: .main)
    }
    static var close: String {
        String(localized: "battery.ask.sheet.close", defaultValue: "Fermer sans répondre", bundle: .main)
    }
    static func answerLabel(_ answer: BatteryAskAnswer, bundle: Bundle = .main) -> String {
        switch answer {
        case .yes: return String(localized: "battery.ask.yes", defaultValue: "Oui", bundle: bundle)
        case .no: return String(localized: "battery.ask.no", defaultValue: "Non", bundle: bundle)
        }
    }
    static func answered(_ answer: BatteryAskAnswer, name: String) -> String {
        switch answer {
        case .yes:
            return String(format: String(localized: "battery.ask.answered.yes", defaultValue: "%@ a de la charge", bundle: .main), name)
        case .no:
            return String(format: String(localized: "battery.ask.answered.no", defaultValue: "%@ n'a pas de charge", bundle: .main), name)
        }
    }
    static var gone: String {
        String(localized: "battery.ask.gone", defaultValue: "Cette demande n'existe plus", bundle: .main)
    }
    static var answerFailed: String {
        String(localized: "battery.ask.answerFailed", defaultValue: "Réponse non envoyée, réessaie", bundle: .main)
    }

    /// Une réponse partie, ou une demande qui n'existe plus : la modale se referme.
    static func closesTheAsk(_ outcome: BatteryAskAnswerOutcome) -> Bool {
        switch outcome {
        case .answered, .gone, .invalid: return true
        case .rateLimited, .failed: return false
        }
    }

    /// Ce que l'écran dit d'une réponse qui n'est pas partie ; `nil` quand elle l'est.
    static func notice(for outcome: BatteryAskAnswerOutcome) -> String? {
        switch outcome {
        case .answered: return nil
        case .gone: return gone
        case .invalid, .rateLimited, .failed: return answerFailed
        }
    }

    /// L'échec qui se lit SOUS Oui/Non : seulement quand la modale reste ouverte (`closesTheAsk == false`). Une
    /// modale qui se ferme n'a plus de place où l'écrire : son avis part en toast, faute d'autre lieu.
    static func inlineFailure(for outcome: BatteryAskAnswerOutcome) -> String? {
        closesTheAsk(outcome) ? nil : notice(for: outcome)
    }

    /// Ce que l'écran dit d'une demande refusée ; `nil` quand elle est partie.
    static func notice(for outcome: BatteryAskOutcome) -> String? {
        switch outcome {
        case .asked: return nil
        case .tooSoon: return tooSoon
        case .forbidden: return forbidden
        case .rateLimited, .failed: return failed
        }
    }
}
