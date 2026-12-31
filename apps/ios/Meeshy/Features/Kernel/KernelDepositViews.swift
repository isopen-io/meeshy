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
               defaultValue: "Désactivé : ajout sans code. Voir, envoyer et retirer le demandent toujours.")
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

/// **La file des ajouts, sur l'accueil du Kernel** (#22949) : où en est l'envoi, le dossier à ouvrir pour finir, et ce que le Kernel
/// refuse, à quoi l'on peut renoncer. Rien n'attend, rien ne paraît.
struct KernelQueueStrip: View {
    /// Un dossier fermé demande déjà son code à l'écran : la bande ne le redit pas.
    let showing: KernelHomeChip
    let onOpen: (KernelHomeChip) -> Void
    let onRetry: () -> Void
    @State private var report = KernelQueueRunner.shared.report
    @State private var confirmsGivingUp = false
    @Environment(\.colorScheme) private var scheme

    private static let ring: CGFloat = 28

    var body: some View {
        Group {
            if report.progress != nil || report.stopped != nil || !report.refused.isEmpty || !closed.isEmpty {
                VStack(alignment: .leading, spacing: MeeshySpacing.sm) { lines }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .transition(.opacity)
            }
        }
        .meeshyMotion(.rise, value: report.outline + closed.map(\.rawValue))
        .onReceive(KernelQueueRunner.shared.$report) { report = $0 }
        .alert(KernelQueueCopy.giveUpQuestion, isPresented: $confirmsGivingUp) {
            Button(KernelQueueCopy.giveUp, role: .destructive) { Task { await KernelQueueRunner.shared.giveUp() } }
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
    }

    private var closed: [KernelCategory] { report.closed.filter { .holding([$0]) != showing } }

    @ViewBuilder private var lines: some View {
        if let progress = report.progress { sending(progress, count: report.count) }
        if let stopped = report.stopped {
            MeeshyNote(stopped, kind: .warn, lead: .systemImage("exclamationmark.triangle"), detail: KernelKeepCopy.waiting(report.count)) {
                MeeshyButton(KernelKeepCopy.retry, kind: .text, action: onRetry).accessibilityIdentifier("kernel.queue.retry")
            }
        }
        ForEach(closed, id: \.self) { folder in
            MeeshyNote(KernelQueueCopy.opensFirst(folder), lead: .systemImage("lock")) {
                MeeshyButton(KernelKeepCopy.open, kind: .text) { onOpen(.holding([folder])) }.accessibilityIdentifier("kernel.queue.open")
            }
        }
        if !report.refused.isEmpty {
            MeeshyNote(Set(report.refused.values).sorted().joined(separator: "\n"), kind: .warn, lead: .systemImage("exclamationmark.triangle"),
                       detail: KernelKeepCopy.waiting(report.refused.count)) {
                MeeshyButton(KernelQueueCopy.giveUp, kind: .text) { confirmsGivingUp = true }.accessibilityIdentifier("kernel.queue.giveUp")
            }
        }
    }

    private func sending(_ progress: Double, count: Int) -> some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshyProgressRing(progress: progress, label: nil, diameter: Self.ring, showsPercent: false, tone: .theme) { EmptyView() }
            VStack(alignment: .leading, spacing: 1) {
                Text(KernelKeepCopy.adding).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                if count > 1 {
                    Text(KernelKeepCopy.waiting(count)).font(MeeshyFont.relative(MeeshyFont.captionSize))
                        .foregroundStyle(MeeshyColors.textSecondary(isDark: scheme == .dark))
                }
            }
            Spacer(minLength: MeeshySpacing.sm)
            Text(KernelQueueCopy.percent(progress)).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold)).monospacedDigit()
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(count > 1 ? "\(KernelKeepCopy.adding) \(KernelKeepCopy.waiting(count))" : KernelKeepCopy.adding)
        .accessibilityValue(KernelQueueCopy.percent(progress))
        .accessibilityIdentifier("kernel.queue.sending")
    }
}

enum KernelQueueCopy {
    static var giveUp: String { String(localized: "kernel.queue.giveUp", defaultValue: "Ne plus ajouter") }
    static var giveUpQuestion: String {
        String(localized: "kernel.queue.giveUp.question", defaultValue: "Ne plus ajouter ces éléments au Kernel ? Leur copie en attente sera effacée.")
    }
    static func opensFirst(_ folder: KernelCategory) -> String {
        String(localized: "kernel.queue.opensFirst", defaultValue: "Ouvre « \(KernelCategoryLabel.title(folder)) » pour finir l'ajout.")
    }
    static func percent(_ progress: Double) -> String { progress.formatted(.percent.precision(.fractionLength(0))) }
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
