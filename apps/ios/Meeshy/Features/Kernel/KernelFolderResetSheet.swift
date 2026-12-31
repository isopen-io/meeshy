import MeeshySDK
import MeeshyUI
import SwiftUI

/// « Code oublié » d'un dossier (#26902) : le code du Kernel, puis un nouveau code ou aucun.
struct KernelFolderResetSheet: View {
    @ObservedObject var model: KernelVaultModel
    @ObservedObject var recovery: KernelFolderRecovery
    /// Le dossier a son nouveau code, ou n'en a plus.
    let onReset: () -> Void
    @State private var choosing = false
    @State private var isChanged = false
    @State private var refusal: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if recovery.isProven || choosing {
                    choice
                } else {
                    KernelUnlockView(model: model, info: model.lockInfo, recovery: recovery, onCancel: { dismiss() })
                        .environment(\.kernelUnlockIsAbandoned) { recovery.isAbandoned }
                }
            }
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(KernelHomeCopy.cancel) { dismiss() }.disabled(model.isWorking && recovery.isProven) } }
        }
        .interactiveDismissDisabled(model.isWorking && recovery.isProven)
        .onDisappear { recovery.abandon() }
        .modifier(KernelRefusalAlert(message: $refusal))
        .sheet(isPresented: $choosing, onDismiss: { if isChanged { onReset() } }) {
            KernelNewCodeSheet(title: KernelNewCodeSheet.title(of: recovery.folder)) { code, _ in
                isChanged = await recovery.setCode(code)
                return isChanged
            }
        }
    }

    private var choice: some View {
        Form {
            Section {
                Button(String(localized: "kernel.settings.newCode", defaultValue: "Nouveau code")) { choosing = true }
                Button(String(localized: "kernel.forgot.none", defaultValue: "Ouvrir avec le code du Kernel"), action: removeCode)
            } header: {
                Text(KernelNewCodeSheet.title(of: recovery.folder))
            }
            .disabled(model.isWorking)
        }
    }

    private func removeCode() {
        Task {
            refusal = await recovery.removeCode()
            if refusal == nil { onReset() }
        }
    }
}

/// L'entrée sous le pavé d'un dossier. Absente face à une passerelle qui ne la sert pas.
struct KernelForgottenCodeButton: View {
    @ObservedObject var model: KernelVaultModel
    let folder: KernelFolderDoor
    let onReset: () -> Void
    @State private var recovery: KernelFolderRecovery?
    @State private var refusal: String?

    var body: some View {
        if let recoverable = model.status?.recoverable(folder.target) {
            MeeshyButton(String(localized: "kernel.forgot.action", defaultValue: "Code oublié"), kind: .text) {
                if recoverable {
                    recovery = KernelFolderRecovery(folder: folder, model: model)
                } else {
                    refusal = KernelErrorWords.message(for: KernelFolderNotRecoverable())
                }
            }
            .disabled(model.isWorking)
            .accessibilityIdentifier("kernel.forgot")
            .modifier(KernelRefusalAlert(message: $refusal))
            .sheet(item: $recovery) { recovery in
                KernelFolderResetSheet(model: model, recovery: recovery) {
                    self.recovery = nil
                    onReset()
                }
            }
        }
    }
}
