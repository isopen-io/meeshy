import SwiftUI
import MeeshySDK
import MeeshyUI

/// Au-dessus du compositeur d'un tête-à-tête chiffré de bout en bout dont le
/// pair a changé de clé de sécurité ou ajouté un appareil (#13196, #24342) : la
/// phrase qui le dit, « Vérifier » qui ouvre son numéro de sécurité (#12520), et
/// « Compris » qui la marque lue.
struct EndToEndPeerSecurityBanner: View {
    let title: String
    let accentColor: String
    let onVerify: () -> Void
    let onRead: () -> Void

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "exclamationmark.shield")
                .foregroundStyle(MeeshyColors.warning)
                .accessibilityHidden(true)
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(Color.primary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: MeeshySpacing.xs)
            Button(action: onVerify) {
                Text(String(localized: "conversation.e2ee.securityChange.verify",
                            defaultValue: "Vérifier",
                            bundle: .main))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color(hex: accentColor))
            }
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityIdentifier("conversation.e2ee.securityChange.verify")
            Button(action: onRead) {
                Text(String(localized: "conversation.e2ee.securityChange.read",
                            defaultValue: "Compris",
                            bundle: .main))
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(Color(hex: accentColor))
            }
            .frame(minWidth: 44, minHeight: 44)
            .accessibilityIdentifier("conversation.e2ee.securityChange.read")
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.xs)
        .frame(maxWidth: .infinity)
        .background(.ultraThinMaterial)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("conversation.e2ee.securityChange")
    }
}

/// Pose le bandeau de sécurité au-dessus du compositeur tant qu'un changement
/// du pair n'est pas lu. Le coffre se relit à l'ouverture du fil, quand la
/// session a pu apprendre quelque chose, et au retour de l'app au premier plan
/// (l'extension de notification écrit dans le même coffre).
struct EndToEndPeerSecurityBannerHost: ViewModifier {
    let conversationId: String
    let accentColor: String
    let sealer: () -> EndToEndSendSealer

    @StateObject private var model = EndToEndPeerSecurityAlertModel()
    @State private var peerName: String?
    @State private var sealsEndToEnd = false
    @State private var isDirect = false
    /// Le contact et le compte du fil, pour ouvrir son numéro de sécurité.
    @State private var verification: EndToEndPeerVerificationTarget?
    @State private var showsVerification = false

    private var notice: EndToEndPeerSecurityNotice? {
        EndToEndPeerSecurityBannerRule.notice(sealsEndToEnd: sealsEndToEnd, isDirect: isDirect, unread: model.unread)
    }

    func body(content: Content) -> some View {
        VStack(spacing: 0) {
            if let notice {
                EndToEndPeerSecurityBanner(
                    title: EndToEndPeerSecurityBannerRule.title(notice, peerName: peerName),
                    accentColor: accentColor,
                    onVerify: { showsVerification = verification != nil },
                    onRead: { Task { await model.markShownRead() } }
                )
                .transition(.move(edge: .bottom).combined(with: .opacity))
            }
            content
        }
        .meeshyAnimation(MeeshyAnimation.springFast, reduced: MeeshyMotion.reducedFade, value: notice)
        .task(id: conversationId) { await learn() }
        .onReceive(model.revisions) { _ in Task { await model.refresh() } }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
            Task { await model.refresh() }
        }
        .sheet(isPresented: $showsVerification) {
            if let verification {
                SecurityVerificationView(accentColor: accentColor, peerUserId: verification.peerUserId, account: verification.account)
            }
        }
    }

    private func learn() async {
        let current = sealer()
        sealsEndToEnd = current.requiresSeal
        isDirect = current.isDirect
        peerName = current.readableRedirect?.peerName
        verification = EndToEndPeerVerificationTarget.of(
            sealsEndToEnd: sealsEndToEnd, isDirect: isDirect, peerUserId: current.peerUserId, account: current.senderUserId
        )
        guard let verification else {
            return await model.follow(peerUserId: "", account: "")
        }
        await model.follow(peerUserId: verification.peerUserId, account: verification.account)
    }
}
