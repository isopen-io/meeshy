import MeeshySDK
import MeeshyUI
import SwiftUI

/// Les réglages, derrière le code quand le Kernel s'est rouvert sans lui (D7).
struct KernelSettingsDoor: View {
    @ObservedObject var model: KernelVaultModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        if model.isReduced {
            KernelUnlockView(model: model, info: model.lockInfo, onCancel: { dismiss() })
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() } } }
        } else {
            KernelSettingsView(model: model)
        }
    }
}

/// N12 — réglages du Kernel.
struct KernelSettingsView: View {
    @ObservedObject var model: KernelVaultModel
    var accountHasPassword: @MainActor () async -> Bool? = { try? await AuthService.shared.hasPassword() }
    @State private var changingCode = false
    @State private var ownCodeFor: KernelFolderDoor?
    @State private var removal = KernelOwnCodeRequest()
    @State private var refusal: String?
    @State private var destroying = false
    @State private var replaying = false
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Form {
            Section {
                Button(String(localized: "kernel.settings.changeCode", defaultValue: "Changer le code du Kernel")) { changingCode = true }
                // La forme servie, sous le geste qui la change ; absente si la passerelle ne la dit pas (#22846).
                if let kind = model.status?.vaultCodeKind {
                    Text(kind.title).font(.footnote).foregroundStyle(.secondary)
                }
            }
            KernelCodeOnAddSection(model: model)
            KernelAlertPositionSection(model: model)
            if model.servesMessages, KernelStay.served.count > 1 { KernelStaySection(account: model.account()) }
            Section {
                ForEach(KernelCategory.allCases) { category in
                    Toggle(KernelCategoryLabel.title(category), isOn: ownCodeBinding(.media(category)))
                }
                // Sans second code possible, la ligne dit lequel les ouvre.
                if model.servesMessages {
                    ForEach(KernelKeptShelf.Folder.allCases, id: \.self) { folder in
                        if model.status?.separates(folder.separate) == true {
                            Toggle(KernelKeptLabel.title(folder), isOn: ownCodeBinding(.kept(folder.separate)))
                        } else {
                            LabeledContent(KernelKeptLabel.title(folder), value: KernelSetupCopy.kernelCode)
                        }
                    }
                }
            } header: {
                Text(String(localized: "kernel.settings.ownCodes", defaultValue: "Code propre par catégorie"))
            } footer: {
                // Un pied de section ne pose que sa première vue.
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(String(localized: "kernel.settings.ownCodesFooter", defaultValue: "Un second code, même identique. Celui du Kernel peut le remplacer ou l’enlever."))
                    if model.servesMessages, !model.isApart(.conversations) { Text(KernelKeptCopy.opensWithKernelCode) }
                    if KernelSeparateFolder.allCases.contains(where: { model.status?.separates($0) == true }) { Text(KernelKeptCopy.apartNotice) }
                }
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
        .sheet(item: $ownCodeFor) { folder in
            KernelNewCodeSheet(title: KernelNewCodeSheet.title(of: folder)) { code, _ in
                switch folder {
                case .media(let category): await model.setOwnCode(code, for: category)
                case .kept(let folder): await model.apart.setCode(code, for: folder)
                }
            }
        }
        .sheet(item: $removal.asked, onDismiss: removeReopened) { folder in
            NavigationStack {
                KernelUnlockView(model: model, info: model.lockInfo, category: folder.category, kept: folder.kept, onCancel: { removal.asked = nil }, onOpened: {
                    if !removal.opened(folder) { left(folder) }
                }, onReset: {
                    // Déjà changé ou enlevé avec le code du Kernel : il n'y a plus rien à retirer.
                    removal.asked = nil
                    left(folder)
                })
                .environment(\.kernelUnlockIsAbandoned) { removal.asked != folder }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(KernelHomeCopy.cancel) { removal.asked = nil } } }
            }
        }
        .modifier(KernelRefusalAlert(message: $refusal))
        .sheet(isPresented: $replaying) {
            KernelIntroReplaySheet(alertsByMail: KernelAlertAddress.masked(AuthManager.shared.currentUser?.email) != nil)
        }
        .sheet(isPresented: $destroying) { KernelDestroyConfirmView(model: model, accountHasPassword: accountHasPassword) }
    }

    private func ownCodeBinding(_ folder: KernelFolderDoor) -> Binding<Bool> {
        Binding(
            get: { hasOwnCode(folder) },
            set: { enabled in
                if enabled { ownCodeFor = folder } else { turnOffOwnCode(of: folder) }
            })
    }

    private func hasOwnCode(_ folder: KernelFolderDoor) -> Bool {
        switch folder {
        case .media(let category): model.mode(of: category) == .ownCode
        case .kept(let folder): model.isApart(folder.chip)
        }
    }

    private func left(_ folder: KernelFolderDoor) {
        switch folder {
        case .media(let category): model.categoryLeft(category)
        case .kept(let folder): model.apart.left(folder)
        }
    }

    private func removal(of folder: KernelFolderDoor) async -> KernelOwnCodeRemoval {
        switch folder {
        case .media(let category): await model.turnOffOwnCode(of: category)
        case .kept(let folder): await model.apart.removeCode(of: folder)
        }
    }

    private func turnOffOwnCode(of folder: KernelFolderDoor) {
        Task {
            switch await removal(of: folder) {
            case .removed: break
            case .needsItsCode: removal.asked = folder
            case .refused(let reason): refusal = reason
            }
        }
    }

    private func removeReopened() {
        if let folder = removal.takeReopened() { turnOffOwnCode(of: folder) }
    }
}

/// Le dossier refermé dont on retire le code : ce code se demande d'abord. « Annuler » pendant qu'il se vérifie renonce au
/// retrait, même si le code était bon.
nonisolated struct KernelOwnCodeRequest: Equatable {
    var asked: KernelFolderDoor?
    private(set) var reopened: KernelFolderDoor?

    /// `false` : plus personne ne l'attend.
    mutating func opened(_ folder: KernelFolderDoor) -> Bool {
        guard asked == folder else { return false }
        (asked, reopened) = (nil, folder)
        return true
    }

    mutating func takeReopened() -> KernelFolderDoor? {
        defer { reopened = nil }
        return reopened
    }
}

/// Ce que « couper le code propre » d'un dossier a donné.
nonisolated enum KernelOwnCodeRemoval: Equatable {
    case removed
    /// Le dossier est refermé : seul son code le rouvre, et sans lui rien ne se retire.
    case needsItsCode
    case refused(String)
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
    @Environment(\.kernelCodeHaptic) private var haptic

    static func title(of folder: KernelFolderDoor) -> String {
        String(localized: "kernel.settings.categoryCode", defaultValue: "Code de \(folder.title)")
    }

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
                haptic(.soft)
            case .rejected(let reason):
                warning = reason
                rejection += 1
            case .save(let code):
                working = true
                Task {
                    let ok = await save(code, kind)
                    working = false
                    guard ok else { return rejection += 1 }
                    haptic(.soft)
                    dismiss()
                }
            }
        }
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
