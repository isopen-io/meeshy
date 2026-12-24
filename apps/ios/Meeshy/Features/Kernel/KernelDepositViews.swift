import MeeshySDK
import MeeshyUI
import SwiftUI

enum KernelDepositCopy {
    static var addedWithoutCode: String { String(localized: "kernel.item.addedWithoutCode", defaultValue: "Ajouté sans code") }
    static var unreadable: String { String(localized: "kernel.item.unreadableDeposit", defaultValue: "Ajout illisible") }
    static var removeUnreadable: String {
        String(localized: "kernel.deposit.unreadable.remove", defaultValue: "Retirer les ajouts illisibles")
    }
    static var codeOnAdd: String { String(localized: "kernel.settings.codeOnAdd", defaultValue: "Demander le code à chaque ajout") }
    static var codeOnAddFooter: String {
        String(localized: "kernel.settings.codeOnAdd.footer",
               defaultValue: "Désactivé : ajouter ne demande pas le code. Voir, envoyer et retirer le demandent toujours.")
    }
    static func unreadable(_ count: Int) -> String { count > 1 ? "\(unreadable) · \(count.formatted())" : unreadable }
}

/// Le détail d'un élément dit qu'il a été ajouté sans code : n'importe qui tenant l'appareil a pu l'y mettre.
struct KernelDepositMention: ViewModifier {
    let isDeposit: Bool

    func body(content: Content) -> some View {
        if isDeposit {
            content.safeAreaInset(edge: .bottom) {
                Text(KernelDepositCopy.addedWithoutCode)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .padding(MeeshySpacing.md)
                    .accessibilityIdentifier("kernel.item.addedWithoutCode")
            }
        } else {
            content
        }
    }
}

/// Les ajouts d'un dossier qui ne s'ouvrent pas : dits, sans contenu, et retirés d'un geste.
struct KernelUnreadableDeposits: View {
    @ObservedObject var model: KernelVaultModel
    let category: KernelCategory

    var body: some View {
        let rows = model.unreadableDeposits[category] ?? []
        if !rows.isEmpty {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                MeeshyNote(KernelDepositCopy.unreadable(rows.count), kind: .warn, lead: .systemImage("exclamationmark.triangle"))
                if !model.removableDeposits(in: category).isEmpty {
                    MeeshyButton(KernelDepositCopy.removeUnreadable, kind: .text,
                                 action: { Task { await model.removeUnreadableDeposits(in: category) } })
                    .disabled(model.isWorking)
                    .accessibilityIdentifier("kernel.deposit.unreadable.remove")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.lg)
        }
    }
}

/// « Demander le code à chaque ajout » : absent quand le serveur ne sait pas ajouter sans code.
struct KernelCodeOnAddSection: View {
    @ObservedObject var model: KernelVaultModel

    var body: some View {
        if model.offersCodeOnAdd {
            Section {
                Toggle(KernelDepositCopy.codeOnAdd, isOn: Binding(
                    get: { model.asksCodeOnAdd },
                    set: { required in Task { await model.setCodeOnAdd(required) } }))
                    .disabled(!model.deposits.canChangeSetting || model.pendingCodeOnAdd != nil)
                    .accessibilityIdentifier("kernel.settings.codeOnAdd")
            } footer: {
                Text(KernelDepositCopy.codeOnAddFooter)
            }
        }
    }
}
