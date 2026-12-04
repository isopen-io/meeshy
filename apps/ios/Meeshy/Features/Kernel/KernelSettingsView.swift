import MeeshySDK
import MeeshyUI
import SwiftUI

/// N12 — réglages du Kernel.
struct KernelSettingsView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var changingCode = false
    @State private var ownCodeFor: KernelCategory?
    @State private var destroying = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                Button(String(localized: "kernel.settings.changeCode", defaultValue: "Changer le code du Kernel")) { changingCode = true }
            }
            Section {
                ForEach(KernelCategory.allCases) { category in
                    Toggle(KernelCategoryLabel.title(category), isOn: ownCodeBinding(category))
                }
            } header: {
                Text(String(localized: "kernel.settings.ownCodes", defaultValue: "Code propre par catégorie"))
            } footer: {
                Text(String(localized: "kernel.settings.ownCodesFooter", defaultValue: "Une catégorie à code propre demande un second code, même identique à celui du Kernel. Les échecs comptent pour tout le Kernel."))
            }
            Section(String(localized: "kernel.settings.autoLock", defaultValue: "Verrouillage automatique")) {
                Picker(String(localized: "kernel.settings.autoLock", defaultValue: "Verrouillage automatique"), selection: $model.autoLockSeconds) {
                    Text(String(localized: "kernel.settings.autoLock.now", defaultValue: "Immédiat")).tag(0)
                    Text(String(localized: "kernel.settings.autoLock.1m", defaultValue: "1 minute")).tag(60)
                    Text(String(localized: "kernel.settings.autoLock.5m", defaultValue: "5 minutes")).tag(300)
                }
            }
            Section {
                NavigationLink(String(localized: "kernel.settings.journal", defaultValue: "Journal des tentatives")) { KernelAttemptsView(model: model) }
            }
            Section {
                Button(String(localized: "kernel.settings.destroy", defaultValue: "Détruire maintenant"), role: .destructive) { destroying = true }
            }
        }
        .navigationTitle(String(localized: "kernel.settings", defaultValue: "Réglages du Kernel"))
        .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } } }
        .sheet(isPresented: $changingCode) { KernelNewCodeSheet(title: String(localized: "kernel.settings.newCode", defaultValue: "Nouveau code")) { await model.changeVaultCode(to: $0) } }
        .sheet(item: $ownCodeFor) { category in
            KernelNewCodeSheet(title: String(localized: "kernel.settings.categoryCode", defaultValue: "Code de \(KernelCategoryLabel.title(category))")) {
                await model.setOwnCode($0, for: category)
            }
        }
        .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model) }
    }

    private func ownCodeBinding(_ category: KernelCategory) -> Binding<Bool> {
        Binding(
            get: { model.mode(of: category) == .ownCode },
            set: { enabled in
                if enabled { ownCodeFor = category } else { Task { _ = await model.removeOwnCode(for: category) } }
            })
    }
}

/// Saisie et confirmation d'un nouveau code (changement, code de catégorie).
struct KernelNewCodeSheet: View {
    let title: String
    let save: (String) async -> Bool
    @State private var first: String?
    @State private var warning: String?
    @State private var rejection = 0
    @State private var working = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        KernelPinPad(title: first == nil ? title : String(localized: "kernel.create.confirm", defaultValue: "Confirme ton code"),
                     warning: warning, isWorking: working, rejection: rejection) { code in
            if let rule = KernelCodeRule.rejection(for: code) { warning = rule; rejection += 1; return }
            guard let first else { self.first = code; return }
            guard first == code else { self.first = nil; warning = String(localized: "kernel.create.mismatch", defaultValue: "Les deux codes diffèrent. Recommence."); rejection += 1; return }
            working = true
            Task {
                let ok = await save(code)
                working = false
                if ok { dismiss() } else { self.first = nil; rejection += 1 }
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
struct KernelDestroyConfirmView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var word = ""
    @State private var password = ""
    @State private var failed = false
    @Environment(\.dismiss) private var dismiss

    private var expected: String { String(localized: "kernel.destroy.word", defaultValue: "SUPPRIMER") }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(String(localized: "kernel.destroy.body", defaultValue: "Tout le contenu de ton Kernel sera effacé, sans récupération possible."))
                    TextField(String(localized: "kernel.destroy.type", defaultValue: "Tape \(expected)"), text: $word)
                        .textInputAutocapitalization(.characters).autocorrectionDisabled()
                    SecureField(String(localized: "kernel.destroy.password", defaultValue: "Mot de passe du compte"), text: $password)
                        .textContentType(.password)
                }
                if failed {
                    Text(model.lastError ?? "").foregroundStyle(MeeshyColors.error)
                }
                Section {
                    MeeshyButton(String(localized: "kernel.destroy.confirm", defaultValue: "Détruire mon Kernel"), kind: .danger, width: .fill,
                                 isPending: model.isWorking,
                                 disabledReason: word == expected && !password.isEmpty ? nil : String(localized: "kernel.destroy.incomplete", defaultValue: "Tape le mot et ton mot de passe")) {
                        Task {
                            if await model.destroy(accountPassword: password) { dismiss() } else { failed = true }
                        }
                    }
                }
            }
            .navigationTitle(String(localized: "kernel.destroy.title", defaultValue: "Détruire le Kernel"))
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } } }
        }
    }
}
