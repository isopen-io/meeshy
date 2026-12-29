import MeeshySDK
import MeeshyUI
import SwiftUI

/// La roue dentée de « Chats protégés » (#26798), en haut à droite de leur liste et d'elle seule.
struct ProtectedChatsSettingsButton: View {
    @State private var isPresented = false

    var body: some View {
        HeaderActionButton(systemImage: "gearshape.fill", label: ProtectedChatsCodeCopy.settings, chrome: .glass) { isPresented = true }
            .accessibilityIdentifier("conversation.protected.settings")
            .sheet(isPresented: $isPresented) { ProtectedChatsCodeSheet() }
    }
}

/// Poser un code se fait d'ici ; en changer ou le retirer passe d'abord par le code PIN principal. Quitter l'app referme.
struct ProtectedChatsCodeSheet: View {
    @State private var isAuthorized: Bool
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    init(lockManager: ConversationLockManager = .shared) {
        _isAuthorized = State(initialValue: !lockManager.guardsProtectedCode)
    }

    var body: some View {
        Group {
            if isAuthorized {
                editor
            } else {
                ConversationLockSheet(mode: .openProtections, conversationId: nil, conversationName: "",
                                      onSuccess: {}, onMasterPin: { _ in isAuthorized = true })
                    .environmentObject(ThemeManager.shared)
            }
        }
        .adaptiveOnChange(of: scenePhase) { _, phase in if phase == .background { dismiss() } }
    }

    private var editor: some View {
        NavigationStack {
            ScrollView {
                ProtectedChatsAccessEditor(saysWhereToRecover: true, onDone: { dismiss() })
                    .padding(MeeshySpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(ConversationShelfCopy.protected)
            .navigationBarTitleDisplayMode(.inline)
        }
        .meeshyGlassTone(.theme)
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}

/// **Comment on arrive aux chats protégés** (#26798) : en tirant la liste, ou par un code tapé dans la recherche. Le code
/// se tape deux fois, puis se valide ; rien n'est posé avant. Le même réglage sert la roue dentée de leur liste et
/// Réglages, Sécurité, derrière le code PIN principal.
struct ProtectedChatsAccessEditor: View {
    private enum Field: Hashable {
        case first, second
    }

    /// Dire où retirer un code oublié : inutile là où l'on y est déjà.
    let saysWhereToRecover: Bool
    let onDone: () -> Void

    @ObservedObject private var lockManager: ConversationLockManager
    @State private var draft = ProtectedChatsCodeDraft()
    @State private var isChoosing = false
    @State private var isRefused = false
    @FocusState private var focus: Field?

    init(lockManager: ConversationLockManager = .shared, saysWhereToRecover: Bool = false, onDone: @escaping () -> Void = {}) {
        self.lockManager = lockManager
        self.saysWhereToRecover = saysWhereToRecover
        self.onDone = onDone
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            access
            if isChoosing { choice }
            if saysWhereToRecover, isOn { MeeshyNote(ProtectedChatsCodeCopy.forgotten) }
        }
        .adaptiveOnChange(of: draft) { _, _ in isRefused = false }
    }

    private var access: some View {
        MeeshyGroupCard(layout: .group) {
            VStack(spacing: 0) {
                MeeshyToggleRow(ProtectedChatsCodeCopy.access, subtitle: ProtectedChatsCodeCopy.how(byCode: isOn),
                                accessory: .toggle(isOn: isOn), action: toggle)
                    .accessibilityIdentifier("conversation.protected.code.toggle")
                if lockManager.asksProtectedCode, !isChoosing {
                    MeeshyToggleRow(ProtectedChatsCodeCopy.change, accessory: .chevron, showsDivider: true, action: choose)
                        .accessibilityIdentifier("conversation.protected.code.change")
                }
            }
        }
    }

    private var choice: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            entry(ProtectedChatsCodeCopy.code, text: $draft.first, field: .first)
            entry(ProtectedChatsCodeCopy.again, text: $draft.second, field: .second)
            advice
            MeeshyButton(ProtectedChatsCodeCopy.confirm, width: .fill, action: confirm)
                .disabled(!draft.isReady)
                .accessibilityIdentifier("conversation.protected.code.confirm")
        }
        .onAppear { focus = .first }
    }

    @ViewBuilder private var advice: some View {
        if isRefused {
            MeeshyNote(ProtectedChatsCodeCopy.notSaved, kind: .warn, announces: true)
        } else if draft.diverges {
            MeeshyNote(ProtectedChatsCodeCopy.mismatch, kind: .warn, announces: true)
        } else {
            MeeshyNote(ProtectedChatsCodeCopy.rule)
        }
    }

    private func entry(_ prompt: String, text: Binding<String>, field: Field) -> some View {
        MeeshyPasswordField(prompt, text: text, role: .secret, focus: $focus, equals: field)
            .submitLabel(field == .first ? .next : .done)
            .onSubmit { if field == .first { focus = .second } else { confirm() } }
            .modifier(KernelCodeFieldSurface())
    }

    private var isOn: Bool { isChoosing || lockManager.asksProtectedCode }

    private func toggle() {
        guard isOn else { return choose() }
        isChoosing = false
        lockManager.removeProtectedCode()
    }

    private func choose() {
        draft = ProtectedChatsCodeDraft()
        isChoosing = true
    }

    private func confirm() {
        guard draft.isReady else { return }
        guard lockManager.setProtectedCode(draft.first) else {
            isRefused = true
            return
        }
        HapticFeedback.success()
        isChoosing = false
        onDone()
        FeedbackToastManager.shared.showSuccess(ProtectedChatsCodeCopy.done)
    }
}

enum ProtectedChatsCodeCopy {
    static var settings: String {
        String(localized: "conversation.protected.settings", defaultValue: "Réglages des chats protégés", bundle: .main)
    }
    static var access: String { String(localized: "conversation.protected.code.access", defaultValue: "Accès par code", bundle: .main) }
    static func how(byCode: Bool) -> String {
        byCode
            ? String(localized: "conversation.protected.code.on", defaultValue: "Tape ton code dans la recherche pour les voir", bundle: .main)
            : String(localized: "conversation.protected.code.off", defaultValue: "Tire la liste deux fois pour les voir", bundle: .main)
    }
    static var change: String { String(localized: "conversation.protected.code.change", defaultValue: "Changer le code", bundle: .main) }
    static var code: String { String(localized: "conversation.protected.code.first", defaultValue: "Ton code", bundle: .main) }
    static var again: String { String(localized: "conversation.protected.code.second", defaultValue: "Le même code, encore une fois", bundle: .main) }
    static var rule: String {
        String(localized: "conversation.protected.code.rule",
               defaultValue: "4 caractères au moins : un mot ou des chiffres que tu ne cherches jamais.", bundle: .main)
    }
    static var mismatch: String {
        String(localized: "conversation.lock.error.codeMismatch", defaultValue: "Les codes ne correspondent pas", bundle: .main)
    }
    static var notSaved: String {
        String(localized: "conversation.lock.error.codeNotSaved", defaultValue: "Le code n'a pas pu être enregistré. Réessayez.", bundle: .main)
    }
    static var confirm: String { String(localized: "common.confirm", defaultValue: "Confirmer", bundle: .main) }
    static var forgotten: String {
        String(localized: "conversation.protected.code.forgotten",
               defaultValue: "Code oublié ? Réglages, Sécurité, « Gérer », puis ton code PIN principal.", bundle: .main)
    }
    static var done: String {
        String(localized: "conversation.protected.code.done", defaultValue: "Code activé : tape-le dans la recherche des chats", bundle: .main)
    }
}
