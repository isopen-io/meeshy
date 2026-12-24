import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que l'édition de ma vitrine règle en plus de mon identité (planche `Moi-Edition`, #19512) : ma voix
/// publique. Un BROUILLON : il part avec « Enregistrer », dans le même PATCH, appliqué d'abord.
nonisolated struct ProfileEditSettings: Equatable, Sendable {
    var voicePublic: Bool

    static func make(user: MeeshyUser?) -> ProfileEditSettings {
        ProfileEditSettings(voicePublic: user?.voicePublic == true)
    }

    /// Ce qui part pour ma voix : `nil` quand rien n'a bougé (omis du PATCH). Une voix jamais servie compte comme privée.
    func voicePublicToSend(original: MeeshyUser) -> Bool? {
        voicePublic == (original.voicePublic == true) ? nil : voicePublic
    }
}

/// La dernière réponse connue de « ai-je des clés de chiffrement ? », par compte (#19512) : ma vitrine la montre dès
/// l'ouverture, puis la passerelle la confirme. Une réponse sans résumé n'efface pas ce qu'on savait.
struct ProfileOwnEncryptionMemory {
    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    private static func key(_ userId: String) -> String {
        "profile.ownEncryption.\(userId)"
    }

    func remembered(userId: String) -> Bool? {
        defaults.object(forKey: Self.key(userId)) as? Bool
    }

    func remember(_ hasSignalKeys: Bool?, userId: String) {
        guard let hasSignalKeys else { return }
        defaults.set(hasSignalKeys, forKey: Self.key(userId))
    }
}

/// « Hors ligne — tes changements partiront au retour du réseau » au pied de l'édition (planche `Moi-Edition`) : la
/// note du kit (K46) suit le réseau en direct. Elle seule se redessine quand il change, pas la fiche.
struct ProfileEditOfflineBand: View {
    let isEditing: Bool

    @State private var isOffline = NetworkMonitor.shared.isOffline

    static func isShown(isEditing: Bool, isOffline: Bool) -> Bool {
        isEditing && isOffline
    }

    static var emphasis: String {
        String(localized: "profile.edit.offline.emphasis", defaultValue: "Hors ligne", bundle: .main)
    }

    static var text: String {
        String(localized: "profile.edit.offline",
               defaultValue: "Hors ligne — tes changements partiront au retour du réseau", bundle: .main)
    }

    var body: some View {
        VStack {
            Spacer()
            if Self.isShown(isEditing: isEditing, isOffline: isOffline) {
                MeeshyNote(Self.text, emphasis: Self.emphasis, form: .band, kind: .warn,
                           lead: .systemImage("icloud.slash"))
                    .meeshyGlass(in: RoundedRectangle(cornerRadius: CGFloat(MeeshyNoteRecipe.bandRadius), style: .continuous),
                                 tone: .theme)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.bottom, MeeshySpacing.lg)
                    .meeshyTransition(.move(edge: .bottom).combined(with: .opacity))
                    .accessibilityIdentifier("profile.edit.offline")
            }
        }
        .meeshyMotion(.rise, value: isOffline)
        .onReceive(NetworkMonitor.shared.isOfflinePublisher.receive(on: DispatchQueue.main)) { isOffline = $0 }
    }
}
