import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Où en est la porte du coffre pendant une ouverture** (#26080) : `KernelVaultModel.unlock` la pose à chaque étape
/// qu'il franchit vraiment, la vue ne la devine pas. Elle ne bouge qu'une fois le code ACCEPTÉ par le serveur.
nonisolated enum KernelVaultDoor: Equatable, Sendable {
    case closed
    /// Le code est parti, la réponse n'est pas là : le coffre reste fermé.
    case checking
    case ajar
    /// Le contenu se lit : la part des dossiers dont la lecture est finie, aboutie ou non.
    case opening(Double)

    static let ajarOpenness = 0.18

    /// 0 = fermée, 1 = grande ouverte.
    var openness: Double {
        switch self {
        case .closed, .checking: 0
        case .ajar: Self.ajarOpenness
        case .opening(let progress): Self.ajarOpenness + (1 - Self.ajarOpenness) * min(1, max(0, progress))
        }
    }

    var isAccepted: Bool { openness > 0 }

    static func reading(_ done: Int, of total: Int) -> KernelVaultDoor {
        .opening(total > 0 ? Double(done) / Double(total) : 1)
    }

    /// Une porte laissée ouverte par l'ouverture précédente ne se montre pas au-dessus d'un nouveau code à saisir.
    func shown(whileWorking isLive: Bool) -> KernelVaultDoor { isLive ? self : .closed }

    /// Ce que VoiceOver dit du coffre.
    var spoken: String {
        switch self {
        case .closed: String(localized: "kernel.vault.a11y.closed", defaultValue: "Coffre fermé")
        case .checking: String(localized: "kernel.vault.a11y.checking", defaultValue: "Coffre fermé, code en vérification")
        case .ajar, .opening: String(localized: "kernel.vault.a11y.opening", defaultValue: "Code accepté, le coffre s'ouvre")
        }
    }
}

/// Le coffre au-dessus du pavé : il prend la place que le pavé lui laisse, et s'efface avant lui.
enum KernelVaultDoorLayout {
    static let largest: CGFloat = 120
    static let smallest: CGFloat = 44
    /// Le pavé garde des touches de cette taille avant que le coffre ne prenne sa part.
    static let comfortableKey: CGFloat = 50

    /// L'écart avec le pavé, dont le titre a déjà son air.
    static let spacing: CGFloat = 12

    /// L'air au-dessus du coffre : la porte grande ouverte ne touche aucun contrôle.
    static func margin(side: CGFloat) -> CGFloat { KernelVaultArt.overhang(side: side) }

    /// `nil` : pas de place, le pavé reste seul. `measured` : au-dessus de la liste de « Ajouter au Kernel », ce que
    /// le pavé prend vraiment hors de ses touches ; elles descendent à leur cible tactile avant que le coffre ne disparaisse.
    static func side(in available: CGSize, isAccessibilitySize: Bool, measured: CGFloat? = nil, kind: KernelCodeKind = .digits) -> CGFloat? {
        guard !isAccessibilitySize else { return nil }
        // Sans touches (#26080), le champ et « Valider » : le coffre reste au-dessus du clavier.
        guard kind == .digits else {
            return side(in: available.height, below: (measured ?? KernelPinPadLook.chromeHeight) + KernelPinPadLook.fieldRows)
        }
        let chrome = measured ?? KernelPinPadLook.chromeHeight
        let comfortable = side(in: available.height, below: chrome + comfortableKey * 4.6)
        return measured == nil ? comfortable : comfortable ?? side(in: available.height, below: chrome + KernelPinPadLook.smallestKey * 4.6)
    }

    /// Ce que le coffre laisse au pavé.
    static func padHeight(in height: CGFloat, below side: CGFloat?) -> CGFloat {
        guard let side else { return height }
        return height - spacing - side - margin(side: side)
    }

    private static func side(in height: CGFloat, below pad: CGFloat) -> CGFloat? {
        let side = (height - pad - spacing) / (1 + margin(side: 1))
        return side >= smallest - 0.01 ? min(largest, side) : nil
    }
}

/// Le coffre fermé d'un écran qui demande le code. « Réduire les animations » : l'état final, en fondu.
struct KernelVaultDoorView: View {
    let door: KernelVaultDoor
    let side: CGFloat
    /// Incrémenté à chaque refus : le coffre reste fermé et se secoue.
    var rejection = 0
    @State private var shake: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        art
            .modifier(KernelShake(amount: shake))
            .adaptiveOnChange(of: rejection) { _, _ in
                guard !reduceMotion else { return }
                meeshyWithMotion(.morph, reduceMotion: false) { shake += 1 }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(door.spoken)
            .accessibilityAddTraits(.updatesFrequently)
            // Née déjà acceptée (la feuille « Ajouter au Kernel »), la porte le dit aussi.
            .onAppear { announceOpening(door.isAccepted) }
            .adaptiveOnChange(of: door.isAccepted) { _, accepted in announceOpening(accepted) }
    }

    private func announceOpening(_ accepted: Bool) {
        guard accepted else { return }
        UIAccessibility.post(notification: .announcement, argument: door.spoken)
    }

    @ViewBuilder private var art: some View {
        if reduceMotion {
            ZStack {
                vault(openness: door.isAccepted ? 1 : 0).id(door.isAccepted).transition(.opacity)
            }
            .meeshyAnimation(nil, reduced: .easeInOut(duration: 0.2), value: door.isAccepted)
        } else {
            vault(openness: door.openness).meeshyAnimation(.easeOut(duration: 0.35), value: door)
        }
    }

    private func vault(openness: Double) -> some View {
        KernelVaultArt(side: side, isClosed: openness == 0, openness: openness)
            // Un dessin à sa taille : ses symboles ne grandissent pas avec le texte.
            .dynamicTypeSize(.large)
    }
}
