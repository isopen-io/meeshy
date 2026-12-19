import SwiftUI
import MeeshyUI

/// « Lire son code » (#12520) : la caméra lit le QR que l'appareil du contact
/// montre, et le verdict se dit — identiques, différents, ou pas un numéro de
/// sécurité. Seul un code identique vérifie ; la caméra reprend sinon.
struct SafetyNumberScannerSheet: View {
    @ObservedObject var model: SafetyNumberVerificationModel

    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        NavigationStack {
            VStack(spacing: MeeshySpacing.lg) {
                QRCodeScannerPane(isPaused: model.notice != nil) { payload in
                    Task { await model.scanned(payload) }
                }
                Spacer(minLength: 0)
            }
            .padding(MeeshySpacing.lg)
            .background(theme.backgroundPrimary.ignoresSafeArea())
            .navigationTitle(String(localized: "security.verify.scan", defaultValue: "Lire son code", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) { dismiss() }
                }
            }
        }
        // La liaison ne fait RIEN quand l'alerte se ferme : son bouton décide.
        .alert(
            model.notice?.title ?? "",
            isPresented: Binding(get: { model.notice != nil }, set: { _ in }),
            presenting: model.notice,
            actions: { notice in
                Button(String(localized: "common.ok", defaultValue: "OK", bundle: .main), role: .cancel) {
                    model.notice = nil
                    if notice == .verified { dismiss() }
                }
            },
            message: { notice in
                if notice == .different {
                    Text(String(localized: "security.verify.result.mismatch.hint", defaultValue: "Demandez à votre contact le code montré pour cet appareil.", bundle: .main))
                }
            }
        )
    }
}
