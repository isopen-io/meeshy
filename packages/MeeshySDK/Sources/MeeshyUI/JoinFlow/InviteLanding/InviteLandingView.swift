import SwiftUI
import MeeshySDK

/// La page d'accueil d'une invitation (#7795), la même avec ou sans compte :
/// qui invite et son message, la carte du groupe et son adresse, ce qu'on y
/// parle, ce qu'un invité anonyme pourra faire, puis les choix.
///
/// Un building block : il reçoit le lien déjà résolu et rend ses choix par
/// `onChoice` — rejoindre, se connecter, créer un compte restent l'affaire de
/// l'hôte (`JoinFlowSheet` sans compte, l'app avec un compte).
public struct InviteLandingView: View {
    let info: ShareLinkInfo
    let isSignedIn: Bool
    let resumesGuestSession: Bool
    let accountFace: InviteAccountFace?
    let onChoice: (InviteLandingChoice) -> Void
    let onClose: () -> Void

    @Environment(\.colorScheme) private var colorScheme
    @State private var now = Date()

    public init(
        info: ShareLinkInfo,
        isSignedIn: Bool,
        resumesGuestSession: Bool = false,
        accountFace: InviteAccountFace? = nil,
        onChoice: @escaping (InviteLandingChoice) -> Void,
        onClose: @escaping () -> Void
    ) {
        self.info = info
        self.isSignedIn = isSignedIn
        self.resumesGuestSession = resumesGuestSession
        self.accountFace = accountFace
        self.onChoice = onChoice
        self.onClose = onClose
    }

    private var isDark: Bool { colorScheme == .dark }

    public var body: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(alignment: .leading, spacing: 0) {
                InviteInviterHeader(creator: info.creator, message: info.description, isDark: isDark)
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.top, MeeshySpacing.lg)
                InviteGroupCard(conversation: info.conversation, address: info.address, isDark: isDark)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.top, MeeshySpacing.xl)
                InviteGroupFacts(stats: info.stats, shares: info.spokenLanguageShares, isDark: isDark)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.top, MeeshySpacing.lg)
                InviteGuestTermsCard(info: info, now: now, isDark: isDark)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.top, MeeshySpacing.smPlus)
            }
            .padding(.bottom, MeeshySpacing.xxl)
        }
        .safeAreaInset(edge: .top, spacing: 0) { header }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            InviteChoicesPanel(
                choices: info.landingChoices(isSignedIn: isSignedIn, now: now),
                isSignedIn: isSignedIn,
                requireAccount: info.requireAccount,
                resumesGuestSession: resumesGuestSession,
                accountFace: accountFace,
                isDark: isDark,
                onChoice: onChoice
            )
        }
        .background(background.ignoresSafeArea())
        .accessibilityIdentifier("invite-landing")
    }

    private var header: some View {
        HStack {
            MeeshyGlassButton(systemImage: "xmark", label: InviteLandingCopy.close, size: .s36, tone: .theme,
                              action: { onClose() })
            Spacer()
            Text(InviteLandingCopy.headerTitle)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .bold))
                .scriptSafeTracking(1)
                .textCase(.uppercase)
                .foregroundStyle(isDark ? MeeshyColors.indigo300 : MeeshyColors.indigo500)
                .accessibilityAddTraits(.isHeader)
            Spacer()
            // L'espaceur symétrique suit le disque du ✕ : le titre reste centré.
            Color.clear.frame(width: CGFloat(MeeshyGlassButtonSize.s36.diameter),
                              height: CGFloat(MeeshyGlassButtonSize.s36.diameter))
                .accessibilityHidden(true)
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .padding(.top, MeeshySpacing.md)
        .padding(.bottom, MeeshySpacing.xs)
        .background(
            (isDark ? MeeshyColors.indigo950 : MeeshyColors.indigo50)
                .opacity(0.94)
                .ignoresSafeArea(edges: .top)
        )
    }

    private var background: some View {
        LinearGradient(
            colors: isDark
                ? [MeeshyColors.indigo950, Color.black]
                : [MeeshyColors.indigo50, Color.white],
            startPoint: .top,
            endPoint: .center
        )
    }
}
