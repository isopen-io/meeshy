import Foundation
import MeeshySDK

/// #24130 — un état de micro, de caméra ou de partage tel qu'un flux le donne,
/// avec celui qui le précédait (`nil` pour la première valeur vue).
struct CallMediaTransition: Equatable, Sendable {
    let previous: Bool?
    let current: Bool

    func next(_ value: Bool) -> CallMediaTransition {
        CallMediaTransition(previous: current, current: value)
    }
}

/// #24130 — ce qui, d'un micro, d'une caméra ou d'un partage qui bascule,
/// entre au journal de l'appel. Lois pures : le registre (`CallCaptureLedger`)
/// filtre ensuite les ré-annonces d'un état déjà connu.
enum CallMediaJournalRules {

    /// Mes bascules ne s'écrivent qu'appel établi : régler son micro pendant la
    /// sonnerie n'est pas un événement de l'appel.
    static func journalsLocalToggles(in state: CallState) -> Bool {
        switch state {
        case .connected, .reconnecting: return true
        default: return false
        }
    }

    /// Ma propre bascule : une ligne seulement sur un changement de valeur.
    static func local(
        _ media: CallToggledMedia,
        transition: CallMediaTransition,
        userId: String,
        displayName: String,
        at: Date
    ) -> CallMediaToggleSignal? {
        guard let previous = transition.previous, previous != transition.current, !userId.isEmpty else { return nil }
        return CallMediaToggleSignal(userId: userId, displayName: displayName, media: media, enabled: transition.current, previous: previous, at: at)
    }

    /// L'état que l'écran d'un appel à deux tenait AVANT la bascule du pair :
    /// il sert la première bascule vue, les suivantes se comparent au registre.
    static func duoPrevious(_ media: CallToggledMedia, remoteMedia: RemoteMediaState, remoteCameraEnabled: Bool, isRemoteSharing: Bool) -> Bool {
        switch media {
        case .audio: return remoteMedia.isAudioEnabled
        case .video: return remoteCameraEnabled
        case .screen: return isRemoteSharing
        }
    }

    /// Les bascules d'un appel de groupe, lues entre deux états de la grille :
    /// un membre qui arrive ou qui part ne bascule rien.
    static func rosterToggles(from old: GroupCallRoster, to new: GroupCallRoster, at: Date) -> [CallMediaToggleSignal] {
        new.members.flatMap { member -> [CallMediaToggleSignal] in
            guard let before = old.member(member.userId) else { return [] }
            let pairs: [(CallToggledMedia, Bool, Bool)] = [
                (.audio, !before.isMicMuted, !member.isMicMuted),
                (.video, before.isCameraOn, member.isCameraOn),
                (.screen, before.isScreenSharing, member.isScreenSharing),
            ]
            return pairs.compactMap { media, was, now in
                guard was != now else { return nil }
                return CallMediaToggleSignal(userId: member.userId, displayName: member.displayName, media: media, enabled: now, previous: was, at: at)
            }
        }
    }
}
