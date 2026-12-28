import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La lecture automatique du plein écran audio (#26782)
//
// Demande du porteur : « Lorsqu'on a un audio en plein écran il faut un autoplay qu'on peut activer ou désactiver
// (état par défaut). Et lorsque fini l'audio on peut ainsi passer ou non au suivant. »
//
// Elle ne décide que de la FIN d'un vocal, et seulement tant que le plein écran est ouvert : le fil garde
// l'enchaînement des vocaux non écoutés (#14899), et un « suivant » touché avance toujours.

/// Qui dit ce qui suit la fin naturelle d'une piste du lecteur partagé.
@MainActor
protocol AudioTrackEndDeciding: AnyObject {
    /// Ce qui se jouera, parmi ce que la file avait prévu ; vide ⇒ la lecture s'arrête.
    func upcoming(atTrackEnd queue: [QueuedAudio]) -> [QueuedAudio]
}

nonisolated enum AudioFullscreenAutoplayLaw {

    /// Désactivée, rien ne suit. Activée, la suite dans son ordre, sans ce qui ne doit pas partir seul.
    static func upcoming(_ queue: [QueuedAudio], isOn: Bool) -> [QueuedAudio] {
        isOn ? queue.filter(\.mayStartAlone) : []
    }

    /// **Un vocal qui s'efface ou qui se cache ne se lit jamais tout seul** : vue unique, éphémère, flouté. Un vocal
    /// seulement chiffré, si : dans une conversation chiffrée, ils le sont tous et s'écoutent comme les autres.
    static func mayStartAlone(_ message: Message) -> Bool {
        let offer = message.exitOffer
        return offer.nature == .ordinary && !offer.holdsBlur
    }

    /// La page touchée pour l'écouter part toujours ; une page rejointe ensuite (d'un balayage) ne part que si son
    /// vocal a le droit de partir seul. Sinon elle attend son bouton Lecture.
    static func startsOnArrival(mayStartAlone: Bool, isOpening: Bool) -> Bool {
        mayStartAlone || isOpening
    }
}

/// Le choix, retenu sur l'appareil et par compte. Rien d'écrit ⇒ désactivée.
@MainActor
struct AudioFullscreenAutoplayMemory {
    let defaults: UserDefaults
    let account: String

    init(defaults: UserDefaults = .standard, account: String = AuthManager.shared.currentUser?.id ?? "") {
        self.defaults = defaults
        self.account = account
    }

    private var key: String { "meeshy.audio-fullscreen.autoplay.\(account)" }

    var isOn: Bool { defaults.bool(forKey: key) }

    func remember(_ isOn: Bool) { defaults.set(isOn, forKey: key) }
}

@MainActor
final class AudioFullscreenAutoplay: ObservableObject, AudioTrackEndDeciding {
    nonisolated deinit {}

    @Published private(set) var isOn: Bool
    private let memory: AudioFullscreenAutoplayMemory

    init(memory: AudioFullscreenAutoplayMemory = AudioFullscreenAutoplayMemory()) {
        self.memory = memory
        self.isOn = memory.isOn
    }

    func set(_ on: Bool) {
        guard on != isOn else { return }
        isOn = on
        memory.remember(on)
    }

    func upcoming(atTrackEnd queue: [QueuedAudio]) -> [QueuedAudio] {
        AudioFullscreenAutoplayLaw.upcoming(queue, isOn: isOn)
    }
}

/// L'interrupteur tel qu'une page le reçoit — `nil` sur la page quand rien ne peut suivre (un seul vocal).
struct AudioFullscreenAutoplaySwitch {
    let isOn: Bool
    let set: (Bool) -> Void
}

// MARK: - L'interrupteur

/// « Lecture automatique » et son interrupteur, au bout de la barre du haut. Le nom s'écrit quand il tient ; sinon le
/// glyphe « piste suivante » le remplace, et VoiceOver lit toujours le nom.
struct AudioFullscreenAutoplayToggle: View {
    let control: AudioFullscreenAutoplaySwitch
    let accent: Color
    let isDark: Bool

    private var title: String {
        String(localized: "audio.fullscreen.autoplay", defaultValue: "Lecture automatique", bundle: .main)
    }

    var body: some View {
        ViewThatFits(in: .horizontal) {
            face { Text(title).lineLimit(1) }
            face { Image(systemName: "forward.end.fill") }
        }
        .layoutPriority(1)
    }

    private func face<Mark: View>(@ViewBuilder _ mark: () -> Mark) -> some View {
        Toggle(isOn: Binding(get: { control.isOn }, set: { control.set($0) })) {
            mark()
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
        }
        .toggleStyle(.switch)
        .tint(accent)
        .accessibilityLabel(title)
        .fixedSize()
        .padding(.leading, MeeshySpacing.md)
        .padding(.trailing, MeeshySpacing.xs)
        .frame(minHeight: FullscreenChromeMetrics.tapTarget)
        .meeshyGlass(in: Capsule(), tone: .theme, density: .dense)
    }
}

// MARK: - L'arrivée sur une page

extension AudioFullscreenPage {

    /// La page vient d'être posée : elle joue — sauf un vocal qui s'efface, rejoint d'un balayage. Celui-là attend son
    /// bouton, et le vocal qu'on vient de quitter se tait.
    func arrive() {
        let coordinator = ConversationAudioCoordinator.sharedForTesting
        guard startsOnArrival() || coordinator.isActive(attachmentId: attachment.id) else {
            loadWaveform()
            if coordinator.isPlaying { coordinator.togglePlayPause() }
            return
        }
        startPlayback()
    }
}
