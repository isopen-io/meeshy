import SwiftUI
import MeeshyUI

/// « Lire le code d'un appareil » (#13009) : la caméra lit le QR, l'appareil
/// qu'il désigne est NOMMÉ, et rien ne s'approuve sans le geste « Approuver ».
/// Un code qui ne correspond à aucun de mes appareils le dit, et la caméra
/// reprend.
struct EncryptedDeviceScannerSheet: View {
    @ObservedObject var model: EncryptedDevicesViewModel
    /// L'appareil qu'on approuve, si le lecteur a été ouvert depuis sa feuille.
    let expected: EndToEndOwnDevice?
    @Environment(\.dismiss) private var dismiss
    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        NavigationStack {
            VStack(spacing: MeeshySpacing.lg) {
                Text(String(localized: "e2ee.devices.scanner.instruction", defaultValue: "Visez le code montré par votre autre appareil.", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(theme.textSecondary)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                QRCodeScannerPane(isPaused: model.pendingApproval != nil || model.notice != nil) { payload in
                    Task { await model.scanned(payload, expecting: expected?.deviceId) }
                }
                Spacer(minLength: 0)
            }
            .padding(MeeshySpacing.lg)
            .background(theme.backgroundPrimary.ignoresSafeArea())
            .navigationTitle(String(localized: "e2ee.devices.scan", defaultValue: "Lire le code d’un appareil", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) { dismiss() }
                }
            }
        }
        // Les liaisons ne font RIEN quand l'alerte se ferme : seuls ses deux
        // boutons décident, avec la confirmation qu'ils ont présentée (audit
        // #13009 — une liaison qui annulait vidait l'état avant la tâche
        // « Approuver »).
        .alert(
            approvalTitle,
            isPresented: Binding(get: { model.pendingApproval != nil }, set: { _ in }),
            presenting: model.pendingApproval,
            actions: { pending in
                Button(String(localized: "e2ee.devices.approve", defaultValue: "Approuver", bundle: .main)) {
                    guard let accepted = model.acceptApproval(pending) else { return }
                    Task { await model.approve(accepted) }
                }
                Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main), role: .cancel) { model.cancelApproval() }
            },
            message: { pending in Text(approvalMessage(pending)) }
        )
        .alert(
            EncryptedDeviceNoticeText.title(model.notice, devices: model.devices),
            isPresented: Binding(get: { model.notice != nil }, set: { _ in }),
            presenting: model.notice,
            actions: { notice in
                Button(String(localized: "common.ok", defaultValue: "OK", bundle: .main), role: .cancel) {
                    model.notice = nil
                    if case .approved = notice { dismiss() }
                }
            },
            message: { notice in Text(EncryptedDeviceNoticeText.message(notice)) }
        )
    }

    private var approvalTitle: String {
        let name = model.pendingApproval.map { pending in
            pending.device.map(EncryptedDevicePresentation.title(of:))
                ?? String(format: String(localized: "e2ee.devices.numbered", defaultValue: "Appareil n° %d", bundle: .main), Int(pending.candidate.deviceId))
        } ?? ""
        let number = model.pendingApproval.map { Int($0.candidate.deviceId) } ?? 0
        return String(format: String(localized: "e2ee.devices.approve.title", defaultValue: "Approuver « %@ » (n° %d) ?", bundle: .main), name, number)
    }

    /// Seul le NUMÉRO est garanti : il entre dans l'empreinte que le code lu a
    /// vérifiée. Le nom et l'heure d'inscription sont servis par la passerelle,
    /// donnés pour aider l'utilisateur à reconnaître l'appareil, jamais pour le prouver.
    private func approvalMessage(_ pending: EncryptedDevicesViewModel.PendingApproval) -> String {
        let warning = String(localized: "e2ee.devices.approve.message", defaultValue: "N’approuvez qu’un appareil qui est à vous et devant vous, jamais un code reçu par message ou montré par quelqu’un d’autre. Il pourra lire les messages chiffrés que vous écrivez depuis celui-ci.", bundle: .main)
        guard let enrolled = pending.device?.enrolledAt else { return warning }
        let when = String(
            format: String(localized: "e2ee.devices.approve.enrolled", defaultValue: "Inscrit le %@.", bundle: .main),
            enrolled.formatted(date: .abbreviated, time: .shortened)
        )
        return when + "\n\n" + warning
    }
}
