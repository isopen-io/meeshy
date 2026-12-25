import MeeshySDK
import MeeshyUI
import SwiftUI

/// N12 — réglages du Kernel.
struct KernelSettingsView: View {
    @ObservedObject var model: KernelVaultModel
    var accountHasPassword: @MainActor () async -> Bool? = { try? await AuthService.shared.hasPassword() }
    @State private var changingCode = false
    @State private var ownCodeFor: KernelCategory?
    @State private var destroying = false
    @State private var replaying = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                Button(String(localized: "kernel.settings.changeCode", defaultValue: "Changer le code du Kernel")) { changingCode = true }
            }
            KernelCodeOnAddSection(model: model)
            if model.servesMessages { KernelStaySection(account: model.account()) }
            Section {
                ForEach(KernelCategory.allCases) { category in
                    Toggle(KernelCategoryLabel.title(category), isOn: ownCodeBinding(category))
                }
            } header: {
                Text(String(localized: "kernel.settings.ownCodes", defaultValue: "Code propre par catégorie"))
            } footer: {
                Text(String(localized: "kernel.settings.ownCodesFooter", defaultValue: "Un second code, même identique. Les échecs comptent pour tout le Kernel."))
                if model.servesMessages { Text(KernelKeptCopy.opensWithKernelCode) }
            }
            Section {
                NavigationLink(String(localized: "kernel.settings.journal", defaultValue: "Journal des tentatives")) { KernelAttemptsView(model: model) }
                Button(KernelIntroCopy.replay) { replaying = true }
            }
            Section {
                Button(String(localized: "kernel.settings.destroyAll", defaultValue: "Détruire mon Kernel et tout son contenu"), role: .destructive) { destroying = true }
            }
        }
        .navigationTitle(String(localized: "kernel.settings", defaultValue: "Réglages du Kernel"))
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } } }
        .sheet(isPresented: $changingCode) { KernelNewCodeSheet(title: String(localized: "kernel.settings.newCode", defaultValue: "Nouveau code")) { await model.changeVaultCode(to: $0, kind: $1) } }
        .sheet(item: $ownCodeFor) { category in
            KernelNewCodeSheet(title: String(localized: "kernel.settings.categoryCode", defaultValue: "Code de \(KernelCategoryLabel.title(category))")) { code, _ in
                await model.setOwnCode(code, for: category)
            }
        }
        .sheet(isPresented: $replaying) {
            KernelIntroReplaySheet(alertsByMail: KernelAlertAddress.masked(AuthManager.shared.currentUser?.email) != nil)
        }
        .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model, accountHasPassword: accountHasPassword) }
    }

    private func ownCodeBinding(_ category: KernelCategory) -> Binding<Bool> {
        Binding(
            get: { model.mode(of: category) == .ownCode },
            set: { enabled in
                if enabled { ownCodeFor = category } else { Task { _ = await model.removeOwnCode(for: category) } }
            })
    }
}

/// Saisie et confirmation d'un nouveau code (changement, code de catégorie) ; « Annuler » la quitte sans rien changer (#22845).
struct KernelNewCodeSheet: View {
    let title: String
    /// Le code confirmé, et la forme du pavé où il a été tapé (#22929).
    let save: @MainActor (String, KernelCodeKind) async -> Bool
    @State private var flow = KernelNewCodeFlow()
    @State private var warning: String?
    @State private var rejection = 0
    @State private var working = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            pad.toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    // Le code part : « Annuler » ne dirait plus vrai.
                    Button(KernelHomeCopy.cancel) { dismiss() }.disabled(working)
                }
            }
        }
    }

    private var pad: some View {
        KernelPinPad(title: flow.first == nil ? title : String(localized: "kernel.create.confirm", defaultValue: "Confirme ton code"),
                     warning: warning, recommendsAlphanumeric: true, isWorking: working, rejection: rejection) { code, kind in
            switch flow.receive(code) {
            case .confirm:
                warning = nil
            case .rejected(let reason):
                warning = reason
                rejection += 1
            case .save(let code):
                working = true
                Task {
                    let ok = await save(code, kind)
                    working = false
                    if ok { dismiss() } else { rejection += 1 }
                }
            }
        }
    }
}

/// N13 — journal des tentatives : succès, échecs, appareil, ville, IP partielle.
struct KernelAttemptsView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var rows: [KernelAttemptRow] = []

    var body: some View {
        List(rows) { row in
            VStack(alignment: .leading, spacing: 4) {
                HStack {
                    Image(systemName: row.success ? "checkmark.circle.fill" : "xmark.octagon.fill")
                        .foregroundStyle(row.success ? MeeshyColors.success : MeeshyColors.error)
                        .accessibilityHidden(true)
                    Text(row.at.formatted(date: .abbreviated, time: .shortened))
                }
                Text([row.location, row.ip, row.device].compactMap { $0 }.joined(separator: " · "))
                    .font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            .accessibilityElement(children: .combine)
        }
        .navigationTitle(String(localized: "kernel.settings.journal", defaultValue: "Journal des tentatives"))
        .task { rows = await model.attempts() }
    }
}

/// N14 — destruction volontaire : le mot « SUPPRIMER », puis le mot de passe du compte.
/// Ce que l'effacement a rendu.
nonisolated enum KernelEraseOutcome: Equatable, Sendable {
    case erased
    /// Le compte n'a pas de mot de passe : il en faut un d'abord.
    case needsPassword
    /// Rien n'est effacé ; `lastError` dit pourquoi.
    case refused
}

/// Effacer le Kernel : le mot à taper, puis le mot de passe du COMPTE (#26091). Un compte sans mot de passe est mené à
/// en créer un ; rien ne s'efface sans lui.
struct KernelDestroyConfirmView: View {
    @ObservedObject var model: KernelVaultModel
    /// `nil` : inconnu, l'écran demande le mot de passe et le serveur tranche.
    var accountHasPassword: @MainActor () async -> Bool? = { try? await AuthService.shared.hasPassword() }
    @State private var word = ""
    @State private var password = ""
    @State private var failed = false
    @State private var needsPassword = false
    @State private var creatingPassword = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var typeSize

    private var expected: String { String(localized: "kernel.destroy.word", defaultValue: "SUPPRIMER") }
    private var isComplete: Bool { word == expected && !password.isEmpty }

    var body: some View {
        NavigationStack {
            Form {
                if needsPassword { passwordToCreate } else { confirmation }
            }
            .navigationTitle(String(localized: "kernel.destroy.title", defaultValue: "Détruire le Kernel"))
            // Un grand titre en texte géant se coupe : il passe dans la barre.
            .navigationBarTitleDisplayMode(typeSize.isAccessibilitySize ? .inline : .automatic)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } } }
        }
        .task { await readPassword() }
        .sheet(isPresented: $creatingPassword, onDismiss: { Task { await readPassword() } }) { ChangePasswordView() }
    }

    @ViewBuilder private var confirmation: some View {
        Section {
            Text(String(localized: "kernel.destroy.body", defaultValue: "Tout le contenu de ton Kernel sera effacé, sans récupération possible."))
            TextField(String(localized: "kernel.destroy.type", defaultValue: "Tape \(expected)"), text: $word)
                .textInputAutocapitalization(.characters).autocorrectionDisabled()
            MeeshyPasswordField(String(localized: "kernel.destroy.password", defaultValue: "Mot de passe du compte"), text: $password, role: .current)
        } footer: {
            if failed, let reason = model.lastError {
                Text(reason).font(.footnote.weight(.medium)).foregroundStyle(MeeshyColors.error)
            }
        }
        Section {
            MeeshyButton(String(localized: "kernel.destroy.confirm", defaultValue: "Détruire mon Kernel"), kind: .danger, width: .fill,
                         isPending: model.isWorking,
                         disabledReason: isComplete ? nil : String(localized: "kernel.destroy.incomplete", defaultValue: "Tape le mot et ton mot de passe"),
                         action: erase)
                .disabled(!isComplete)
        }
    }

    private var passwordToCreate: some View {
        Section {
            Text(String(localized: "kernel.destroy.needsPassword", defaultValue: "Effacer ton Kernel demande un mot de passe de compte. Crée d'abord le tien."))
            MeeshyButton(String(localized: "kernel.destroy.createPassword", defaultValue: "Créer un mot de passe"), width: .fill) { creatingPassword = true }
        }
    }

    private func readPassword() async {
        needsPassword = await accountHasPassword() == false
    }

    private func erase() {
        failed = false
        Task {
            switch await model.destroy(accountPassword: password) {
            case .erased: dismiss()
            case .needsPassword: needsPassword = true
            case .refused:
                failed = true
                password = ""
                UIAccessibility.post(notification: .announcement, argument: model.lastError ?? "")
            }
        }
    }
}
