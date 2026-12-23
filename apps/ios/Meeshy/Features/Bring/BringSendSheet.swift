import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA CONFIRMATION D'UN BRING (#26042), la même partout : la fiche, l'en-tête d'un direct, la carte. Toucher un message
/// prêt fait sonner avec lui ; « Faire sonner » part sans message, d'un seul toucher. Fermer n'envoie rien.
struct BringSendSheet: View {
    let userId: String
    let name: String
    var isSending = false
    /// Pourquoi le dernier envoi n'est pas parti : la feuille reste ouverte et le dit au-dessus de « Faire sonner ».
    var failure: String?
    let onSend: (BringMessage?) -> Void
    let onClose: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.dynamicTypeSize) private var typeSize

    private static let avatarSize: CGFloat = 88
    /// Tout tient sans défiler, du plus petit iPhone au plus grand.
    static let height: CGFloat = 580
    private var isDark: Bool { colorScheme == .dark }

    private var items: [BringPhraseItem] {
        BringMessage.allCases.map {
            BringPhraseItem(id: $0.rawValue, title: BringPhrases.text($0), spoken: BringPhrases.text($0),
                            symbol: BringPhrases.symbol($0), spansRow: $0 == .whereAreYou)
        }
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            GeometryReader { geo in
                ScrollView {
                    VStack(spacing: MeeshySpacing.xl) {
                        person
                        messages
                    }
                    .frame(maxWidth: .infinity, minHeight: geo.size.height)
                }
            }
            if let failure {
                Text(failure)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(isDark ? MeeshyColors.error : MeeshyColors.errorInk)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("bring.confirm.failure")
            }
            MeeshyButton(ProfileBringWording.confirmSend, systemImage: "bell.and.waves.left.and.right.fill", kind: .accent,
                         size: .s56, width: .fill, tint: MeeshyColors.errorInk, isPending: isSending) { onSend(nil) }
                .accessibilityIdentifier("bring.confirm.send")
        }
        .padding(MeeshySpacing.xl)
        .overlay(alignment: .topTrailing) {
            MeeshyGlassButton(systemImage: "xmark", label: BringRingWording.closeReplies, size: .s36, tone: .theme, action: onClose)
                .padding(MeeshySpacing.md)
                .accessibilityIdentifier("bring.confirm.close")
        }
        .presentationDetents(typeSize.isAccessibilitySize ? [.large] : [.height(Self.height), .large])
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("bring.confirm")
    }

    private var person: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyKnownIdentity(userId) { ring in
                LivePresence {
                    MeeshyAvatar(name: name, context: .custom(Self.avatarSize), accentColor: DynamicColorGenerator.colorForName(name),
                                 avatarURL: KnownPeopleCache.shared.person(for: userId)?.avatarURL,
                                 presenceState: PresenceManager.shared.knownPresenceState(for: userId), ring: ring, isDark: isDark)
                }
            }
            .accessibilityHidden(true)
            Text(ProfileBringWording.confirmTitle(name: name))
                .font(.title2.weight(.bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .accessibilityAddTraits(.isHeader)
            Text(ProfileBringWording.confirmBody(name: name))
                .font(.subheadline)
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
            Text(ProfileBringWording.confirmDanger)
                .font(.caption)
                .foregroundStyle(MeeshyColors.textMuted(isDark: isDark))
        }
        .multilineTextAlignment(.center)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.top, MeeshySpacing.sm)
    }

    private var messages: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(Self.withMessage)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .accessibilityAddTraits(.isHeader)
            BringPhraseGrid(label: Self.withMessage, items: items,
                            tint: isDark ? MeeshyColors.error : MeeshyColors.errorInk) { id in
                guard let message = BringMessage(rawValue: id) else { return }
                onSend(message)
            }
            .disabled(isSending)
        }
    }

    static var withMessage: String {
        String(localized: "bring.confirm.withMessage", defaultValue: "Faire sonner avec un message", bundle: .main)
    }
}

/// La confirmation branchée sur l'envoi : elle se ferme quand le Bring est parti, reste ouverte et dit l'échec sinon. Un
/// second toucher, pendant l'envoi ou pendant la fermeture, n'envoie rien.
struct BringSendFlow: View {
    @ObservedObject var bring: ProfileBringViewModel
    let name: String
    let onClose: () -> Void
    @State private var isBusy = false

    var body: some View {
        BringSendSheet(userId: bring.userId, name: name, isSending: isBusy, failure: bring.notice, onSend: send, onClose: onClose)
            .onAppear { bring.notice = nil }
    }

    private func send(_ message: BringMessage?) {
        guard !isBusy else { return }
        isBusy = true
        Task {
            await bring.send(name: name, message: message)
            guard let failure = bring.notice else { return onClose() }
            isBusy = false
            UIAccessibility.post(notification: .announcement, argument: failure)
        }
    }
}

/// Pose la confirmation du Bring vers cette personne.
struct BringSendConfirmation: ViewModifier {
    @Binding var isPresented: Bool
    let bring: ProfileBringViewModel
    let name: String

    func body(content: Content) -> some View {
        content.sheet(isPresented: $isPresented) {
            BringSendFlow(bring: bring, name: name, onClose: { isPresented = false })
        }
    }
}
