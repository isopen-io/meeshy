import AVFoundation
import SwiftUI
import MeeshyUI

/// La caméra qui lit un code, avec ses états : accès à demander, refusé, pas
/// de caméra. Partagée par l'approbation de mes appareils (#13009) et la
/// vérification du numéro de sécurité d'un contact (#12520). Elle ne fait que
/// RENDRE le texte lu ; ce qu'il vaut se décide chez l'appelant.
struct QRCodeScannerPane: View {
    let isPaused: Bool
    let onCode: (String) -> Void

    @Environment(\.openURL) private var openURL
    @State private var access: AVAuthorizationStatus = AVCaptureDevice.authorizationStatus(for: .video)
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        VStack(spacing: MeeshySpacing.lg) {
            camera
                .frame(maxWidth: .infinity)
                .aspectRatio(1, contentMode: .fit)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
            QRCodeSimulatorEntry(onSubmit: onCode)
        }
        .task { await requestAccessIfNeeded() }
    }

    @ViewBuilder
    private var camera: some View {
        switch access {
        case .authorized where AVCaptureDevice.default(for: .video) != nil:
            QRCodeCameraView(isPaused: isPaused, onCode: onCode)
                .accessibilityLabel(String(localized: "e2ee.devices.scanner.camera.a11y", defaultValue: "Caméra, en attente d’un code", bundle: .main))
        case .denied, .restricted:
            cameraUnavailable(
                text: String(localized: "e2ee.devices.scanner.denied", defaultValue: "Meeshy n’a pas accès à la caméra. Autorisez-la dans Réglages pour lire le code.", bundle: .main),
                showsSettings: true
            )
        case .notDetermined:
            ProgressView()
        default:
            cameraUnavailable(
                text: String(localized: "e2ee.devices.scanner.noCamera", defaultValue: "Pas de caméra : lisez le code de cet appareil depuis l’autre.", bundle: .main),
                showsSettings: false
            )
        }
    }

    private func cameraUnavailable(text: String, showsSettings: Bool) -> some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: "camera.fill")
                .font(MeeshyFont.relative(MeeshyIconSize.xxxl))
                .foregroundStyle(theme.textMuted)
                .accessibilityHidden(true)
            Text(text)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundStyle(theme.textSecondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
            if showsSettings, let url = URL(string: UIApplication.openSettingsURLString) {
                Button(String(localized: "e2ee.devices.scanner.openSettings", defaultValue: "Ouvrir Réglages", bundle: .main)) { openURL(url) }
                    .font(MeeshyFont.relative(MeeshyFont.labelSize, weight: .semibold))
                    .frame(minHeight: MeeshyControlSize.tapTarget)
            }
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(theme.inputBackground)
    }

    private func requestAccessIfNeeded() async {
        guard access == .notDetermined else { return }
        _ = await AVCaptureDevice.requestAccess(for: .video)
        access = AVCaptureDevice.authorizationStatus(for: .video)
    }
}

/// Le simulateur n'a pas de caméra : sa SEULE entrée est un champ où coller le
/// texte du code, pour la recette. Le champ n'existe pas sur un appareil.
private struct QRCodeSimulatorEntry: View {
    let onSubmit: (String) -> Void
    @State private var text = ""

    var body: some View {
        #if targetEnvironment(simulator)
        HStack(spacing: MeeshySpacing.sm) {
            TextField(String(localized: "e2ee.devices.scanner.simulator", defaultValue: "Code (simulateur)", bundle: .main), text: $text)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .accessibilityIdentifier("e2ee.devices.scanner.simulator.field")
            Button(String(localized: "e2ee.devices.scanner.simulator.submit", defaultValue: "Lire", bundle: .main)) {
                onSubmit(text.trimmingCharacters(in: .whitespacesAndNewlines))
                text = ""
            }
            .accessibilityIdentifier("e2ee.devices.scanner.simulator.submit")
            .frame(minHeight: MeeshyControlSize.tapTarget)
        }
        #else
        EmptyView()
        #endif
    }
}
