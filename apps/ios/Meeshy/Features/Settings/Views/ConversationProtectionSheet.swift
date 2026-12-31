import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Une seule porte pour les codes et les protections des conversations** (#26798) : Réglages, Sécurité ne dit que « Code
/// PIN principal · Gérer ». Le code saisi, tout s'allume et s'éteint ici. Avant, rien ne dit qu'un chat protégé, la
/// biométrie ou un code de recherche existent. Quitter l'app referme la porte.
struct ConversationProtectionSheet: View {
    /// Le code PIN principal juste saisi, gardé le temps de la feuille : allumer la biométrie l'exige.
    @State private var masterPin: String?
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        Group {
            if let masterPin {
                ConversationProtectionSettings(masterPin: masterPin, onMasterPin: { self.masterPin = $0 }, onClose: { dismiss() })
            } else {
                ConversationLockSheet(mode: .openProtections, conversationId: nil, conversationName: "",
                                      onSuccess: {}, onMasterPin: { masterPin = $0 })
            }
        }
        .adaptiveOnChange(of: scenePhase) { _, phase in if phase == .background { dismiss() } }
    }
}

struct ConversationProtectionSettings: View {
    /// Le code PIN principal garde les verrous : il ne part pas avant eux.
    enum MasterPinRemoval: Equatable {
        case offered, keptByLocks, unavailable
    }

    let masterPin: String
    let onMasterPin: (String) -> Void
    let onClose: () -> Void

    @ObservedObject private var lockManager: ConversationLockManager
    @State private var changesMasterPin = false
    @State private var confirmsUnlockAll = false
    @State private var confirmsRemoval = false

    init(masterPin: String, lockManager: ConversationLockManager = .shared,
         onMasterPin: @escaping (String) -> Void, onClose: @escaping () -> Void) {
        self.masterPin = masterPin
        self.lockManager = lockManager
        self.onMasterPin = onMasterPin
        self.onClose = onClose
    }

    /// Des verrous comptés l'expliquent ; sinon la suppression ne se propose pas, sans dire pourquoi.
    static func masterPinRemoval(lockedCount: Int, isOffered: Bool) -> MasterPinRemoval {
        guard !isOffered else { return .offered }
        return lockedCount > 0 ? .keptByLocks : .unavailable
    }

    /// Le code de recherche ne se règle que s'il a des chats à cacher, ou s'il est déjà posé.
    static func offersChats(lockedCount: Int, asksCode: Bool) -> Bool {
        lockedCount > 0 || asksCode
    }

    var body: some View {
        let lockedCount = lockManager.removableLockIds.count
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                    masterPinCard
                    if Self.offersChats(lockedCount: lockManager.protectedConversationIds.count, asksCode: lockManager.asksProtectedCode) {
                        chatsCard(lockedCount: lockedCount)
                    }
                    removalCard(lockedCount: lockedCount)
                }
                .padding(MeeshySpacing.lg)
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(ConversationProtectionCopy.title)
            .navigationBarTitleDisplayMode(.inline)
        }
        .meeshyGlassTone(.theme)
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        .sheet(isPresented: $changesMasterPin) {
            ConversationLockSheet(mode: .changeMasterPin, conversationId: nil, conversationName: "",
                                  onSuccess: {}, onMasterPin: onMasterPin)
                .environmentObject(ThemeManager.shared)
        }
    }

    private var masterPinCard: some View {
        MeeshyGroupCard(overline: ConversationProtectionCopy.masterPin, layout: .group) {
            VStack(spacing: 0) {
                MeeshyToggleRow(ConversationProtectionCopy.changeMasterPin, systemImage: "circle.grid.3x3.fill",
                                accessory: .chevron, action: { changesMasterPin = true })
                    .accessibilityIdentifier("settings.security.master_pin.change")
                if let kind = lockManager.biometricKind {
                    MeeshyToggleRow(ConversationProtectionCopy.biometrics, systemImage: kind.systemImage,
                                    accessory: .toggle(isOn: lockManager.biometricUnlockEnabled), showsDivider: true,
                                    action: toggleBiometrics)
                        .accessibilityIdentifier("settings.security.biometrics")
                }
            }
        }
    }

    @ViewBuilder private func chatsCard(lockedCount: Int) -> some View {
        if lockedCount > 0 {
            MeeshyGroupCard(overline: ConversationShelfCopy.protected, layout: .group) {
                MeeshyToggleRow(ConversationProtectionCopy.unlockAll, systemImage: "lock.open.fill",
                                subtitle: SecurityLockWords.locksText(count: lockedCount), kind: .destructive,
                                action: { confirmsUnlockAll = true })
                    .accessibilityIdentifier("settings.security.unlock_all")
            }
            .confirmationDialog(ConversationProtectionCopy.unlockAll, isPresented: $confirmsUnlockAll, titleVisibility: .visible) {
                Button(ConversationProtectionCopy.unlockAll, role: .destructive) { lockManager.removeLocksOutsideKernel() }
                Button(ConversationProtectionCopy.cancel, role: .cancel) {}
            } message: {
                Text(ConversationProtectionCopy.unlockAllMessage)
            }
        }
        ProtectedChatsAccessEditor(lockManager: lockManager)
    }

    @ViewBuilder private func removalCard(lockedCount: Int) -> some View {
        let removal = Self.masterPinRemoval(lockedCount: lockedCount, isOffered: lockManager.offersMasterPinRemoval)
        if removal != .unavailable {
            MeeshyGroupCard(layout: .group) {
                MeeshyToggleRow(ConversationProtectionCopy.removeMasterPin, systemImage: "trash",
                                subtitle: removal == .keptByLocks ? ConversationProtectionCopy.stillNeeded : nil,
                                kind: .destructive, action: { confirmsRemoval = true })
                    .disabled(removal == .keptByLocks)
                    .accessibilityIdentifier("settings.security.master_pin.remove")
            }
            .confirmationDialog(ConversationProtectionCopy.removeMasterPin, isPresented: $confirmsRemoval, titleVisibility: .visible) {
                Button(ConversationProtectionCopy.remove, role: .destructive, action: removeMasterPin)
                Button(ConversationProtectionCopy.cancel, role: .cancel) {}
            } message: {
                Text(ConversationProtectionCopy.removeMasterPinMessage)
            }
        }
    }

    private func toggleBiometrics() {
        guard !lockManager.biometricUnlockEnabled else { return lockManager.disableBiometricUnlock() }
        guard lockManager.enableBiometricUnlock(authorizedBy: masterPin) == .granted, lockManager.biometricUnlockEnabled else {
            return FeedbackToastManager.shared.showError(ConversationProtectionCopy.failed)
        }
        HapticFeedback.success()
    }

    private func removeMasterPin() {
        guard lockManager.removeMasterPin() else { return FeedbackToastManager.shared.showError(ConversationProtectionCopy.stillNeeded) }
        HapticFeedback.success()
        onClose()
    }
}

enum ConversationProtectionCopy {
    static var title: String { String(localized: "settings.security.protection.title", defaultValue: "Codes et protections", bundle: .main) }
    static var masterPin: String { String(localized: "settings.security.master_pin", defaultValue: "Code PIN principal", bundle: .main) }
    static var changeMasterPin: String { String(localized: "settings.security.master_pin.change", defaultValue: "Changer le code", bundle: .main) }
    static var biometrics: String {
        String(localized: "settings.security.biometric_unlock", defaultValue: "Déverrouiller par biométrie", bundle: .main)
    }
    static var unlockAll: String { String(localized: "settings.security.unlock_all", defaultValue: "Déverrouiller tout", bundle: .main) }
    static var unlockAllMessage: String {
        String(localized: "settings.security.unlock_all.message",
               defaultValue: "Ces conversations perdent leur code et reviennent dans la liste.", bundle: .main)
    }
    static var removeMasterPin: String {
        String(localized: "conversation.lock.title.removeMasterPin", defaultValue: "Supprimer le code PIN principal", bundle: .main)
    }
    static var removeMasterPinMessage: String {
        String(localized: "settings.security.master_pin.remove.message",
               defaultValue: "La biométrie et l'accès par code s'éteignent avec lui.", bundle: .main)
    }
    static var stillNeeded: String {
        String(localized: "conversation.lock.error.masterPinStillNeeded",
               defaultValue: "Des conversations sont encore verrouillées. Déverrouillez-les d'abord.", bundle: .main)
    }
    static var remove: String { String(localized: "common.delete", defaultValue: "Supprimer", bundle: .main) }
    static var cancel: String { String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main) }
    static var failed: String { String(localized: "kernel.error.generic", defaultValue: "Une erreur est survenue. Réessaie.", bundle: .main) }
}
