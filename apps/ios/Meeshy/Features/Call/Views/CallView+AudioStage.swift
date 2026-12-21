import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
import os

/// P9.6 — l'anneau et le halo de la personne, de SA couleur, à la parole seulement :
/// la loi unique du duo audio et de la caméra coupée. Ils restent dans l'arbre en
/// opacité 0 au repos et se fondent (`CallRemoteVideoFade`, plus court sous « Réduire
/// les animations »). La décoration de profil reste sous l'anneau, dans le visage.
/// Le niveau reçu est relevé tant que l'écran le suit (`follows`), sauf quand le
/// maillage d'un groupe le relève déjà (`relayedSpeaking`).
struct CallPeerSpeechRing<Avatar: View>: View {
    let peerUserId: String?
    let relayedSpeaking: Bool?
    let follows: Bool
    let sampleLevel: @MainActor () async -> Double?
    @ViewBuilder let avatar: (String) -> Avatar

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var sampledSpeaking = false

    private var isSpeaking: Bool { follows && (relayedSpeaking ?? sampledSpeaking) }

    var body: some View {
        let hex = CallPeerSpeech.colorHex(forPeer: peerUserId)
        let color = Color(uiColor: HexColor(hex: hex)?.uiColor ?? .white)
        avatar(hex)
            .modifier(CallSpeakerHalo(shape: Circle(), color: color, spread: 1.25, isSpeaking: isSpeaking))
            .overlay {
                Circle()
                    .stroke(color, lineWidth: 3)
                    .padding(-6)
                    .opacity(isSpeaking ? 1 : 0)
            }
            .animation(
                .easeInOut(duration: CallRemoteVideoFade.duration(reduceMotion: reduceMotion)),
                value: isSpeaking
            )
            .task(id: follows && relayedSpeaking == nil) {
                guard follows, relayedSpeaking == nil else { return }
                await followSpeech()
            }
    }

    private func followSpeech() async {
        var speech = CallPeerSpeech()
        while !Task.isCancelled {
            speech = speech.recording(level: await sampleLevel(), at: Date())
            if speech.isSpeaking != sampledSpeaking { sampledSpeaking = speech.isSpeaking }
            guard await cancellableSleep(for: .milliseconds(400)) else { return }
        }
    }
}

/// P9.6 · P11.5 · P14.4 — le halo de qui parle, à SA couleur : UNE loi pour le
/// disque du duo et pour la vignette d'un groupe. Il reste dans l'arbre en opacité 0
/// au repos ; l'hôte en règle le fondu (`CallRemoteVideoFade`). Il ne prend aucun toucher.
struct CallSpeakerHalo<HaloShape: Shape>: ViewModifier {
    let shape: HaloShape
    let color: Color
    let spread: CGFloat
    let isSpeaking: Bool

    func body(content: Content) -> some View {
        content.background {
            shape
                .fill(color.opacity(MeeshyOpacity.medium))
                .scaleEffect(spread)
                .blur(radius: 14)
                .opacity(isSpeaking ? 1 : 0)
                .allowsHitTesting(false)
        }
    }
}

extension CallPeerSpeechRing {
    /// Le duo audio : la parole de l'autre vient du maillage quand un groupe est encore
    /// montré en duo, sinon elle se relève ici, et seulement une fois l'audio établi.
    @MainActor
    init(callManager: CallManager, mesh: GroupCallMeshCoordinator, @ViewBuilder avatar: @escaping (String) -> Avatar) {
        let established: Bool
        switch callManager.callState {
        case .connected, .reconnecting: established = true
        default: established = false
        }
        self.init(
            peerUserId: callManager.remoteUserId,
            relayedSpeaking: CallPeerSpeech.relayed(meshActive: mesh.isGroupCallActive, speakers: mesh.speakingUserIds, peer: callManager.remoteUserId),
            follows: established,
            sampleLevel: { await callManager.primaryAudioLevels()?.primary },
            avatar: avatar
        )
    }
}

/// G4.2 — la caméra du pair est coupée : son avatar, et l'anneau et le halo de SA
/// couleur quand il parle (rien au repos, `CallPeerSpeechRing`).
struct CallRemoteCameraOffPlaceholder<Avatar: View>: View {
    let peerUserId: String?
    let relayedSpeaking: Bool?
    let sampleLevel: @MainActor () async -> Double?
    @ViewBuilder let avatar: (String) -> Avatar

    var body: some View {
        ZStack {
            Color.black.opacity(MeeshyOpacity.strong)
            VStack(spacing: MeeshySpacing.mdPlus) {
                CallPeerSpeechRing(peerUserId: peerUserId, relayedSpeaking: relayedSpeaking, follows: true,
                                   sampleLevel: sampleLevel, avatar: avatar)
                    .accessibilityHidden(true)
                HStack(spacing: MeeshySpacing.xsPlus) {
                    Image(systemName: "video.slash.fill")
                        .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                        .accessibilityHidden(true)
                    Text(String(localized: "call.video.remoteOff", defaultValue: "Caméra désactivée", bundle: .main))
                        .font(.footnote.weight(.medium))
                }
                .foregroundStyle(Color.white.opacity(0.6))
                .accessibilityElement(children: .combine)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

/// P9b.15 (#18206) — le duo audio, du repos (avatar de 120 pt au centre, nom, durée, états) au journal
/// ouvert dans la pilule (avatar de 56 pt en tête, le nom et la durée à côté) : UNE vue d'avatar, dont
/// la disposition change (`AnyLayout` garde son identité). Elle glisse et se réduit vers l'en-tête
/// compact pendant que le nom et la durée la rejoignent en fondu, ≈ 200 ms, puis le chemin inverse.
/// « Réduire les animations » : chaque disposition est une vue à part, qui se fond sur place.
struct CallAudioStage<Avatar: View, Compact: View, Rest: View>: View {
    let isJournalOpen: Bool
    let compactTopInset: CGFloat
    let avatar: (Bool) -> Avatar
    let compact: (Bool) -> Compact
    let rest: Rest

    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var stageHeight: CGFloat = 0

    init(isJournalOpen: Bool, compactTopInset: CGFloat, @ViewBuilder avatar: @escaping (Bool) -> Avatar,
         @ViewBuilder compact: @escaping (Bool) -> Compact, @ViewBuilder rest: () -> Rest) {
        self.isJournalOpen = isJournalOpen
        self.compactTopInset = compactTopInset
        self.avatar = avatar
        self.compact = compact
        self.rest = rest()
    }

    var body: some View {
        let form = CallAudioStageLayout.form(isJournalOpen: isJournalOpen, stageHeight: stageHeight, topClearance: compactTopInset)
        return ZStack {
            arrangement(form)
                .id(CallAudioStageLayout.identity(form: form, reduceMotion: reduceMotion))
                .transition(.opacity)
        }
        // #18488 — plancher nul : la scène cède sa place à la pilule, qui reste entière dans la fenêtre ;
        // ce qui déborde est rogné, jamais posé sur la pilule.
        .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
        .background(GeometryReader { stage in
            Color.clear.preference(key: CallAudioStageHeightKey.self, value: stage.size.height)
        })
        .onPreferenceChange(CallAudioStageHeightKey.self) { stageHeight = $0 }
        .clipped()
        .animation(.easeInOut(duration: CallAudioStageLayout.transitionDuration(reduceMotion: reduceMotion)), value: form.isCompact)
    }

    private func arrangement(_ form: CallAudioStageLayout.Form) -> some View {
        let isCompact = form.isCompact
        let layout = isCompact ? AnyLayout(HStackLayout(spacing: MeeshySpacing.md)) : AnyLayout(VStackLayout(spacing: MeeshySpacing.lg))
        return layout {
            avatar(isCompact)
                .padding(.bottom, isCompact ? 0 : MeeshySpacing.sm)
            if isCompact {
                compact(form.showsStatuses).transition(.opacity)
            } else {
                rest.transition(.opacity)
            }
        }
        .padding(.horizontal, isCompact ? MeeshySpacing.lg : 0)
        .padding(.top, isCompact ? compactTopInset : 0)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: isCompact ? .topLeading : .center)
    }
}

private nonisolated struct CallAudioStageHeightKey: PreferenceKey {
    static let defaultValue: CGFloat = 0

    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

/// #17343 — l'en-tête compact de l'appel audio quand le journal ouvert dans la pilule prend une part
/// de la fenêtre : le nom et la durée, à côté de l'avatar resserré que `CallAudioStage` pose. La
/// durée se relit sous l'horloge, à 1 Hz.
struct CallCompactAudioHeader: View {
    let name: String
    let duration: () -> String
    let spokenDuration: () -> String
    @Binding var showsQualityDetail: Bool
    /// #18488 — à hauteur courte seulement : les états de l'appel restent sous la durée.
    var statuses: CallAudioStatuses?

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            Text(name)
                .font(.system(.headline, design: .rounded).weight(.semibold))
                .foregroundStyle(Color.white)
                .lineLimit(1)

            CallDurationClock {
                Text(duration())
                    .font(.caption.weight(.medium).monospacedDigit())
                    .foregroundStyle(MeeshyColors.indigo400)
                    // Aucune rangée d'états ici : la durée s'annonce nommée,
                    // « Durée de l'appel, 0:34 », jamais un « 0:34 » nu.
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(String(localized: "call.duration.a11y.label"))
                    .accessibilityValue(spokenDuration())
                    .accessibilityAddTraits(.updatesFrequently)
            }
            .callQualityDetailTrigger(isPresented: $showsQualityDetail)

            if let statuses {
                CallAudioStatusRow(statuses: statuses)
            }
        }
    }
}

/// Les états de l'appel audio, tels que la rangée du repos et l'en-tête compact les portent.
struct CallAudioStatuses: Equatable {
    let isReconnecting: Bool
    let isMuted: Bool
    let isPeerMuted: Bool
    let isSpeaker: Bool
    let isSignalingDegraded: Bool

    @MainActor
    init(callManager: CallManager) {
        if case .reconnecting = callManager.callState { isReconnecting = true } else { isReconnecting = false }
        isMuted = callManager.isMuted
        isPeerMuted = !callManager.isRemoteAudioEnabled
        isSpeaker = callManager.isSpeaker
        isSignalingDegraded = callManager.isSignalingDegraded
    }
}

/// Les états de l'appel audio sous la durée (reconnexion, micro coupé, contact en sourdine,
/// haut-parleur, serveur déconnecté) : une vue feuille qui ne reçoit que des primitives.
/// #24129 — chaque état se dit par son ICÔNE seule (`CallStateIcon`) ; sa phrase entière
/// reste ce que VoiceOver lit.
struct CallAudioStatusRow: View {
    let statuses: CallAudioStatuses

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            ForEach(statuses.icons, id: \.symbol) { icon in
                CallStateIconView(icon: icon)
            }
        }
    }
}

extension CallAudioStatuses {
    var icons: [CallStateIcon] {
        CallStateIcon.statusRow(
            isReconnecting: isReconnecting,
            isMuted: isMuted,
            isPeerMuted: isPeerMuted,
            isSpeaker: isSpeaker,
            isSignalingDegraded: isSignalingDegraded
        )
    }
}

extension CallStateIcon {
    /// La phrase entière d'un état, pour VoiceOver : l'écran n'en montre que l'icône.
    var accessibilityLabel: String {
        switch self {
        case .reconnecting:
            return String(localized: "call.a11y.reconnecting", defaultValue: "Reconnexion en cours…", bundle: .main)
        case .networkLost:
            return String(localized: "call.quality.lost", defaultValue: "Signal très faible", bundle: .main)
        case .signalingDegraded:
            return String(localized: "call.status.signaling", defaultValue: "Serveur déconnecté", bundle: .main)
        case .muted:
            return String(localized: "call.status.muted", defaultValue: "Micro coupé", bundle: .main)
        case .peerMuted:
            return String(localized: "call.status.peer.muted", defaultValue: "Contact en sourdine", bundle: .main)
        case .speaker:
            return String(localized: "call.status.speaker", defaultValue: "Haut-parleur", bundle: .main)
        }
    }
}

/// Un état de l'appel en icône dans sa pastille teintée : aucun texte visible.
struct CallStateIconView: View {
    let icon: CallStateIcon

    var body: some View {
        let color = CallStateIconColor.color(icon.tone)
        Image(systemName: icon.symbol)
            .font(.footnote.weight(.semibold))
            .foregroundStyle(color)
            .frame(width: 28, height: 28)
            .background(Circle().fill(color.opacity(MeeshyOpacity.light)))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(icon.accessibilityLabel)
    }
}
