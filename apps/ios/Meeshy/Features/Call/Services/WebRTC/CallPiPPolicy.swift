//
//  CallPiPPolicy.swift
//  Meeshy
//
//  Lot C (plan 3a) — décisions pures du PiP système et du mode de session
//  audio qu'il exige. Elles vivent hors de `CallManager` parce qu'elles y
//  seraient indécidables : `PiPCallController.shared` n'est pas injecté et
//  `AVPictureInPictureController.isPictureInPictureSupported()` est faux sur
//  simulateur, donc tout `attachSystemPiP` y sort en no-op avant d'atteindre
//  la moindre branche.
//
//  Référence : docs/superpowers/specs/2026-07-31-ios-system-integration-
//  callkit-nowplaying-pip-design.md (C1, C2, C6, C7).
//

import AVFoundation
import CoreGraphics

// MARK: - PiP

enum CallPiPPolicy {

    /// C1 — faut-il (re)construire le contrôleur AVKit ?
    ///
    /// `PiPCallController.configure()` commence par `tearDown()`, qui appelle
    /// `stopPictureInPicture()` : reconfigurer pendant qu'une fenêtre flotte la
    /// tue. Le cas se produit dès qu'une seconde ancre existe — `PiPSourceAnchor`
    /// est un `UIViewRepresentable` sans propriété stockée, donc chaque bascule
    /// de mode d'affichage démonte une ancre et en monte une autre, et
    /// `sourceChanged` est vrai à chaque bascule.
    ///
    /// L'ICE restart n'est pas menacé : un track distant recréé passe par
    /// `pip.updateRemoteTrack(...)`, qui ré-attache le renderer sans toucher au
    /// contrôleur AVKit.
    static func shouldReconfigure(isPiPActive: Bool, sourceChanged: Bool, trackChanged: Bool) -> Bool {
        guard !isPiPActive else { return false }
        return sourceChanged || trackChanged
    }

    /// #24156 — le PiP système d'un appel : le flux de l'autre quand il filme,
    /// sinon la CARTE de la personne (avatar, nom, durée). Un appel audio garde
    /// ainsi sa fenêtre flottante en arrière-plan, comme un appel vidéo.
    static func content(hasRemoteVideoTrack: Bool, isRemoteVideoEnabled: Bool) -> CallPiPContent {
        hasRemoteVideoTrack && isRemoteVideoEnabled ? .remoteVideo : .card
    }

    /// Le PiP s'offre dès qu'un appel est vivant, sur un appareil qui le sait.
    static func canActivate(isSupported: Bool, callIsActive: Bool) -> Bool {
        isSupported && callIsActive
    }

    /// #8435 — entrer en PiP QUITTE le plein écran. Le `fullScreenCover`
    /// restait présenté derrière la fenêtre flottante, et ses rendus vidéo
    /// tournaient pour personne. Le mode réduit le ferme ; la source AVKit
    /// survit, montée par `CallPresentationLayer` hors plein écran.
    /// `nil` = déjà réduit (pastille, bulle), rien à fermer.
    static func displayModeOnStart(current: CallDisplayMode) -> CallDisplayMode? {
        current == .fullScreen ? .pip : nil
    }

    /// C2 — mode d'affichage à appliquer quand la fenêtre PiP se ferme.
    /// `nil` = ne rien toucher.
    ///
    /// L'ancien code posait `.pip` inconditionnellement. Un appel PLEIN ÉCRAN
    /// quitté fait démarrer le PiP ; au retour dans l'app AVKit ferme la
    /// fenêtre, et l'appel se retrouvait dégradé en pilule alors que
    /// l'utilisateur revenait précisément à lui. Idem depuis la bulle, qui
    /// disparaissait au profit de la pilule.
    ///
    /// `modeAtStart` est OPTIONNEL, et c'est ce qui rend l'échec de démarrage
    /// sûr : `failedToStartPictureInPictureWithError` appelle `onStop` SANS que
    /// `onStart` ait tiré. Avec une valeur non optionnelle on restaurerait le
    /// mode d'un PiP PRÉCÉDENT — un échec de démarrage après un PiP ouvert
    /// depuis la pilule dégraderait en pilule un appel devenu plein écran.
    ///
    /// #8435 — le mode d'origine n'est rendu QUE sur le retour dans l'app
    /// d'un PiP AUTOMATIQUE (C2). Une fenêtre FERMÉE (la croix, depuis
    /// n'importe où) garde l'appel réduit : c'est ce que la croix demande.
    static func displayModeAfterStop(
        callIsActive: Bool,
        isRestoringUI: Bool,
        modeAtStart: CallDisplayMode?,
        origin: CallPiPStartOrigin,
        appIsForeground: Bool
    ) -> CallDisplayMode? {
        // Appel terminé pendant le PiP : `endCallInternal` a déjà posé le mode
        // porteur du panneau de fin (cf. `shouldRestoreFullScreenBeforeTeardown`).
        guard callIsActive else { return nil }
        // Tap « agrandir » : `onRestoreUI` a déjà posé `.fullScreen` en amont.
        guard !isRestoringUI else { return nil }
        guard origin == .automatic, appIsForeground else { return nil }
        // Le PiP n'a jamais démarré : il n'y a rien à restaurer.
        return modeAtStart
    }

    /// #8435 — le glissé vers le bas d'un appel en DUO quitte le plein écran,
    /// en vidéo comme en audio. #24156 — il RÉDUIT dans l'app : vidéo ⇒
    /// vignette, audio ⇒ bandeau (`CallReducedForm`) ; le PiP système est celui
    /// de l'arrière-plan. En groupe la scène garde ses propres
    /// gestes ; barre d'effets ouverte, ses curseurs gardent les leurs.
    ///
    /// Le geste est PROGRESSIF et ANNULABLE: l'écran
    /// suit le doigt sur sa course, et relâcher avant 75 % de la course le
    /// ramène — sauf un lancer franc, dont la fin prévue dépasse la course.
    static let swipeDownCourse: CGFloat = 300
    static let swipeDownCommitFraction: CGFloat = 0.75

    /// Le décalage que l'écran d'appel suit pendant le geste.
    static func swipeDownOffset(translation: CGFloat, isGroup: Bool, isEffectsOpen: Bool) -> CGFloat {
        guard !isGroup, !isEffectsOpen else { return 0 }
        return min(max(translation, 0), swipeDownCourse)
    }

    static func swipeDownOutcome(
        translation: CGFloat,
        predictedTranslation: CGFloat,
        isGroup: Bool,
        isEffectsOpen: Bool
    ) -> CallSwipeDownOutcome {
        guard !isGroup, !isEffectsOpen, translation > 0 else { return .none }
        let isCommitted = translation >= swipeDownCourse * swipeDownCommitFraction
            || predictedTranslation >= swipeDownCourse
        return isCommitted ? .reduce : .none
    }

    /// #8435 — `PiPCallController.start()` sort en silence quand AVKit ne peut
    /// pas démarrer. Si, le délai passé, aucune fenêtre n'a démarré et que
    /// l'appel est toujours plein écran, le geste retombe sur la pastille.
    static func shouldFallBackToPill(isPiPActive: Bool, displayMode: CallDisplayMode) -> Bool {
        !isPiPActive && displayMode == .fullScreen
    }

    /// C6 — l'appel se termine pendant que la fenêtre PiP flotte au-dessus
    /// d'une autre app.
    ///
    /// La pilule et la bulle se masquent toutes deux sur `callState.isActive`,
    /// faux dès `.ended`, et le `fullScreenCover` exige
    /// `displayMode == .fullScreen` : sans restauration, l'utilisateur revient
    /// dans une app où l'appel a simplement disparu, sans motif de fin.
    ///
    /// La condition sur `isPiPActive` n'est pas cosmétique : sans elle, chaque
    /// raccrochage depuis la pilule — le flux le plus courant — imposerait un
    /// modal plein écran.
    static func shouldRestoreFullScreenBeforeTeardown(
        isPiPActive: Bool,
        currentMode: CallDisplayMode
    ) -> Bool {
        isPiPActive && currentMode != .fullScreen
    }
}

/// Qui a ouvert la fenêtre PiP : le bouton ou le glissé (`manual`), ou AVKit
/// au passage de l'app en arrière-plan (`automatic`).
enum CallPiPStartOrigin: Equatable, Sendable {
    case manual
    case automatic
}

/// Ce que montre la fenêtre PiP système (#24156).
enum CallPiPContent: Equatable, Sendable {
    case remoteVideo
    case card
}

/// Ce que fait le glissé vers le bas de l'écran d'appel.
enum CallSwipeDownOutcome: Equatable, Sendable {
    case none
    case reduce
}

// MARK: - Session audio

enum CallAudioSessionPolicy {

    /// C7 — `AVPictureInPictureVideoCallViewController` exige `.playAndRecord`
    /// avec le mode `.videoChat`.
    ///
    /// Le prédicat historique était `isVideoEnabled`, la caméra LOCALE. Or
    /// `canActivateSystemPiP` n'exige qu'un track DISTANT : sur escalade vidéo
    /// unilatérale (je reçois la vidéo du correspondant, ma caméra reste
    /// éteinte) la session restait en `.voiceChat` et le PiP pouvait refuser de
    /// démarrer alors que l'UI affichait déjà le layout vidéo. Le prédicat juste
    /// est donc `isVideoUIActive`.
    ///
    /// `.default` sur iOS-app-on-Mac : le voice-processing I/O unit engagé par
    /// `.voiceChat`/`.videoChat` faute sur l'uplink micro et le pair n'entend
    /// rien. La règle vaut pour les deux sites appelants.
    static func mode(videoUIActive: Bool, isiOSAppOnMac: Bool) -> AVAudioSession.Mode {
        guard !isiOSAppOnMac else { return .default }
        return videoUIActive ? .videoChat : .voiceChat
    }

    /// #8269 — the activation `configureAudioSession` may request: `nil` means
    /// "apply the configuration, leave activation alone".
    ///
    /// With CallKit, `provider:didActivate` owns activation — and on an
    /// OUTGOING call it lands BEFORE the setup task reaches the configuration.
    /// `setConfiguration(_, active: false)` is `setActive(false)` on the
    /// session CallKit just activated: the audio unit stops, nobody hears
    /// anyone while video keeps flowing. Without CallKit
    /// (iOS-app-on-Mac, foreground in-app call) we own activation: activate now.
    static func activation(usesCallKit: Bool) -> Bool? {
        usesCallKit ? nil : true
    }

    /// Faut-il rendre la session soi-même à la fin de l'appel ? Sans CallKit,
    /// toujours. Avec CallKit, seulement si l'APP l'a activée elle-même — filet
    /// « micro muet » quand `didActivate` n'est jamais venu, ou sonnerie in-app
    /// promue en CallKit au passage en arrière-plan : CallKit ne l'ayant jamais
    /// activée, `didDeactivate` ne vient pas, et la musique des autres apps
    /// restait atténuée après l'appel.
    static func shouldDeactivateOnEnd(usesCallKit: Bool, sessionSelfActivated: Bool) -> Bool {
        !usesCallKit || sessionSelfActivated
    }
}
