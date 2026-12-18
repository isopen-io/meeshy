import SwiftUI
import MeeshyE2EE
import MeeshyUI

/// Le numéro de sécurité du contact d'un tête-à-tête chiffré de bout en bout
/// (#12520) : les 60 chiffres et le QR de chaque appareil du contact, calculés
/// sur les clés que CET appareil utilise, et la lecture de son code. « Vérifié »
/// ne s'affiche qu'après un code lu qui correspond.
struct SecurityVerificationView: View {
    let accentColor: String

    @StateObject private var model: SafetyNumberVerificationModel
    @Environment(\.dismiss) private var dismiss
    @State private var showsScanner = false
    private var theme: ThemeManager { ThemeManager.shared }

    init(accentColor: String, peerUserId: String, account: String) {
        self.accentColor = accentColor
        _model = StateObject(wrappedValue: SafetyNumberVerificationModel(peerUserId: peerUserId, account: account))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: MeeshySpacing.xl) {
                    SafetyNumberStandingBadge(standing: model.standing, isLoading: model.loadState == .loading)
                    content
                }
                .padding(MeeshySpacing.lg)
            }
            .background(theme.backgroundPrimary.ignoresSafeArea())
            .navigationTitle(String(localized: "security.verify.safetyNumber.label", defaultValue: "Numéro de sécurité", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(String(localized: "common.done", defaultValue: "Terminé", bundle: .main)) { dismiss() }
                        .tint(Color(hex: accentColor))
                }
            }
        }
        .task { await model.load() }
        .onReceive(model.revisions) { _ in Task { await model.load() } }
        .sheet(isPresented: $showsScanner) {
            SafetyNumberScannerSheet(model: model)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.loadState {
        case .loading:
            ProgressView().padding(.top, MeeshySpacing.xxl)
        case .unavailable:
            Text(String(localized: "security.verify.unavailable.description", defaultValue: "La vérification du numéro de sécurité sera disponible une fois que les deux participants auront échangé leurs clés de chiffrement.", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        case .loaded:
            ForEach(model.numbers) { number in
                SafetyNumberCard(number: number, showsDevice: model.numbers.count > 1)
            }
            scanButton
        }
    }

    private var scanButton: some View {
        Button {
            HapticFeedback.light()
            showsScanner = true
        } label: {
            Label(String(localized: "security.verify.scan", defaultValue: "Lire son code", bundle: .main), systemImage: "qrcode.viewfinder")
                .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                .frame(maxWidth: .infinity, minHeight: MeeshyControlSize.tapTarget)
        }
        .buttonStyle(.borderedProminent)
        .tint(Color(hex: accentColor))
        .accessibilityIdentifier("security.verify.scan")
    }
}

/// L'état de vérification du contact, tous appareils confondus.
private struct SafetyNumberStandingBadge: View {
    let standing: E2EEPeerVerificationStanding
    let isLoading: Bool
    private var theme: ThemeManager { ThemeManager.shared }

    private var isVerified: Bool { standing == .verified }

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: isVerified ? "checkmark.shield.fill" : "shield")
                .foregroundStyle(isVerified ? MeeshyColors.success : theme.textMuted)
                .accessibilityHidden(true)
            Text(SafetyNumberStandingText.label(standing))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
        }
        .opacity(isLoading ? 0 : 1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("security.verify.standing")
    }
}

/// Le numéro d'UN appareil du contact : le QR que cet appareil montre, et les
/// 60 chiffres en 12 groupes, les mêmes sur l'écran du contact.
private struct SafetyNumberCard: View {
    let number: E2EESafetyNumber
    /// Le contact a plusieurs appareils : chacun a son numéro, on dit lequel.
    let showsDevice: Bool

    @State private var image: UIImage?
    private var theme: ThemeManager { ThemeManager.shared }
    private let columns = Array(repeating: GridItem(.flexible(), spacing: MeeshySpacing.sm), count: 4)

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            if showsDevice { deviceLine }
            qr
            LazyVGrid(columns: columns, spacing: MeeshySpacing.sm) {
                ForEach(Array(number.groups.enumerated()), id: \.offset) { _, group in
                    Text(group)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold, design: .monospaced))
                        .foregroundStyle(theme.textPrimary)
                        .minimumScaleFactor(0.7)
                        .lineLimit(1)
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(String(
                format: String(localized: "e2ee.devices.code.digits.a11y", defaultValue: "Chiffres du code : %@", bundle: .main),
                number.groups.joined().map(String.init).joined(separator: " ")
            ))
        }
        .frame(maxWidth: .infinity)
        .task(id: number.qrPayload) { image = PairingQRImage.make(from: number.qrPayload) }
    }

    private var deviceLine: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Text(String(format: String(localized: "e2ee.devices.numbered", defaultValue: "Appareil n° %d", bundle: .main), Int(number.deviceId)))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                .foregroundStyle(theme.textPrimary)
            if number.isVerified {
                Image(systemName: "checkmark.shield.fill")
                    .foregroundStyle(MeeshyColors.success)
                    .accessibilityLabel(String(localized: "security.verify.standing.verified", defaultValue: "Vérifié", bundle: .main))
            }
        }
    }

    @ViewBuilder
    private var qr: some View {
        if let image {
            Image(uiImage: image)
                .interpolation(.none)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: 220, maxHeight: 220)
                .padding(MeeshySpacing.lg)
                .background(Color.white)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
                .accessibilityLabel(String(localized: "security.verify.qr.a11y", defaultValue: "QR code du numéro de sécurité, à scanner sur l'autre appareil", bundle: .main))
        } else {
            ProgressView().frame(width: 220, height: 220)
        }
    }
}
