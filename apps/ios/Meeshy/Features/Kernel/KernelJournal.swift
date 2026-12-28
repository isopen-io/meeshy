import MeeshySDK
import MeeshyUI
import SwiftUI

/// Ce que le journal du Kernel raconte (#24492), d'après le type que sert la passerelle. Un type que cette version ne connaît
/// pas se dit d'un mot neutre ; un type absent (passerelle ancienne) laisse la ligne sans nom.
nonisolated enum KernelJournalEvent: Equatable, CaseIterable {
    case opened, openFailed, openInterrupted, interruptedNotice, paused, created, codeChanged, folderCodeChanged, depositSettingChanged
    case erased, erasedByOwner, erasureBlocked, unknown

    init?(kind: String?) {
        guard let kind else { return nil }
        self = switch kind {
        case "KERNEL_UNLOCKED": .opened
        case "KERNEL_UNLOCK_FAILED": .openFailed
        case "KERNEL_UNLOCK_INTERRUPTED": .openInterrupted
        case "KERNEL_INTERRUPTED_NOTICE": .interruptedNotice
        case "KERNEL_LOCKED": .paused
        case "KERNEL_CREATED": .created
        case "KERNEL_CODE_CHANGED": .codeChanged
        case "KERNEL_CATEGORY_CODE_CHANGED": .folderCodeChanged
        case "KERNEL_DEPOSIT_SETTING_CHANGED": .depositSettingChanged
        case "KERNEL_DESTROYED": .erased
        case "KERNEL_DESTROYED_BY_OWNER": .erasedByOwner
        case "KERNEL_DESTROY_PASSWORD_BLOCKED": .erasureBlocked
        default: .unknown
        }
    }

    /// Une pause, un avis envoyé ou un effacement n'a ni réussi ni échoué, et l'issue d'un type inconnu ne se devine pas.
    var hasOutcome: Bool {
        switch self {
        case .interruptedNotice, .paused, .erased, .erasedByOwner, .unknown: false
        case .opened, .openFailed, .openInterrupted, .created, .codeChanged, .folderCodeChanged, .depositSettingChanged, .erasureBlocked: true
        }
    }

    var title: String {
        switch self {
        case .opened: String(localized: "kernel.journal.opened", defaultValue: "Ouverture")
        case .openFailed: String(localized: "kernel.journal.openFailed", defaultValue: "Code incorrect")
        case .openInterrupted: String(localized: "kernel.journal.openInterrupted", defaultValue: "Ouverture interrompue")
        case .interruptedNotice: String(localized: "kernel.journal.interruptedNotice", defaultValue: "Avis envoyé : ouvertures interrompues")
        case .paused: String(localized: "kernel.journal.paused", defaultValue: "Kernel mis en pause")
        case .created: String(localized: "kernel.journal.created", defaultValue: "Création du Kernel")
        case .codeChanged: String(localized: "kernel.journal.codeChanged", defaultValue: "Changement de code")
        case .folderCodeChanged: String(localized: "kernel.journal.folderCodeChanged", defaultValue: "Changement du code d'un dossier")
        case .depositSettingChanged: String(localized: "kernel.journal.depositSettingChanged", defaultValue: "Changement du réglage d'ajout")
        case .erased: String(localized: "kernel.journal.erased", defaultValue: "Kernel effacé")
        case .erasedByOwner: String(localized: "kernel.journal.erasedByOwner", defaultValue: "Kernel effacé à ta demande")
        case .erasureBlocked: String(localized: "kernel.journal.erasureBlocked", defaultValue: "Effacement refusé")
        case .unknown: String(localized: "kernel.journal.other", defaultValue: "Autre événement")
        }
    }

    var symbol: String? {
        switch self {
        case .interruptedNotice: "envelope.circle.fill"
        case .paused: "pause.circle.fill"
        case .erased, .erasedByOwner: "trash.circle.fill"
        case .unknown: "circle.fill"
        case .opened, .openFailed, .openInterrupted, .created, .codeChanged, .folderCodeChanged, .depositSettingChanged, .erasureBlocked: nil
        }
    }
}

/// Une ligne du journal, prête à montrer et à dire.
nonisolated struct KernelJournalLine: Equatable {
    let title: String?
    let symbol: String
    /// `nil` : rien n'a réussi ni échoué.
    let succeeded: Bool?
    let place: String

    init(_ row: KernelAttemptRow) {
        let event = KernelJournalEvent(kind: row.kind)
        title = event?.title
        succeeded = event?.hasOutcome ?? true ? row.success : nil
        symbol = event?.symbol ?? (row.success ? "checkmark.circle.fill" : "xmark.octagon.fill")
        place = [row.location, row.ip, row.device.map(KernelJournalDevice.label(for:))].compactMap { $0 }.joined(separator: " · ")
    }

    /// Ce que VoiceOver dit de l'issue, que seule l'icône montrait.
    var outcome: String? {
        succeeded.map {
            $0 ? String(localized: "kernel.journal.succeeded", defaultValue: "Réussie") : String(localized: "kernel.journal.failed", defaultValue: "Échouée")
        }
    }
}

/// L'appareil d'une ligne. La passerelle sert un libellé prêt à lire (« iPhone 14 Pro · iOS 18.2 · Meeshy 3.4 ») : il se montre
/// tel quel. Une ligne d'avant ne garde que l'agent brut (« Meeshy/2 CFNetwork/… Darwin/… », ou celui d'un navigateur), qui ne
/// porte pas le modèle : on en dit le système et l'app, jamais plus.
nonisolated enum KernelJournalDevice {
    static func label(for served: String) -> String {
        isRawAgent(served) ? reading(served) : served
    }

    /// Un agent brut commence toujours par « produit/version ».
    private static func isRawAgent(_ served: String) -> Bool {
        served.range(of: #"^[^\s/]+/\d"#, options: .regularExpression) != nil
    }

    private static func reading(_ agent: String) -> String {
        let system = systems.first { agent.contains($0.mark) }?.name
        let app = apps.first { agent.contains($0.mark) }?.name
        let label = [app, system].compactMap { $0 }.joined(separator: " · ")
        return label.isEmpty ? agent : label
    }

    /// L'ordre compte : un Android dit aussi « Linux », un iPhone « like Mac OS X ».
    private static let systems: [(mark: String, name: String)] = [
        ("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("okhttp", "Android"), ("Macintosh", "Mac"),
        ("Darwin", "iOS"), ("Windows", "Windows"), ("Linux", "Linux"),
    ]
    /// L'ordre compte : Edge et Opera disent aussi « Chrome », et Chrome « Safari ».
    private static let apps: [(mark: String, name: String)] = [
        ("Meeshy", "Meeshy"), ("Edg", "Edge"), ("OPR/", "Opera"), ("Firefox/", "Firefox"), ("FxiOS/", "Firefox"),
        ("Chrome/", "Chrome"), ("CriOS/", "Chrome"), ("Safari/", "Safari"),
    ]
}

/// N13 — journal des tentatives : l'événement, son issue, quand, où, depuis quel appareil.
struct KernelAttemptsView: View {
    @ObservedObject var model: KernelVaultModel
    @State private var rows: [KernelAttemptRow] = []

    var body: some View {
        List(rows) { KernelJournalRow(line: KernelJournalLine($0), at: $0.at) }
            .navigationTitle(String(localized: "kernel.settings.journal", defaultValue: "Journal des tentatives"))
            .task { rows = await model.attempts() }
    }
}

struct KernelJournalRow: View {
    let line: KernelJournalLine
    let at: Date

    private var when: String { at.formatted(date: .abbreviated, time: .shortened) }
    private var tint: Color { line.succeeded.map { $0 ? MeeshyColors.success : MeeshyColors.error } ?? Color.secondary }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Image(systemName: line.symbol).foregroundStyle(tint).accessibilityHidden(true)
                Text(line.title ?? when)
            }
            Text([line.title == nil ? "" : when, line.place].filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        }
        .accessibilityElement(children: .combine)
        .accessibilityValue(line.outcome ?? "")
    }
}
