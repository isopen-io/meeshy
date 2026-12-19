import AVFoundation

// MARK: - Une vidéo ne joue qu'à UN endroit (#9575)
//
// Le moteur tient un seul `AVPlayer`. Sept surfaces le montaient sur « l'URL
// active est la mienne », sans lire le PiP : pendant que la fenêtre PiP jouait,
// la bulle d'origine remontait le MÊME player dans sa couche — deux images pour
// une lecture. Le verdict vit ici, en fonction pure ; les surfaces le consomment
// et ne réécrivent plus le prédicat.

/// Le rôle d'une surface qui demande à monter le lecteur partagé.
public nonisolated enum VideoSurfaceRole: Hashable, Sendable {
    /// Dans un fil : bulle, carte, commentaire, carte de réel du fil.
    case inline
    /// Un visualiseur plein écran : galerie, lecteur plein écran, lecteur de réels.
    case fullscreen
    /// La fenêtre Picture in Picture elle-même.
    case pictureInPicture
}

/// Ce que devient la lecture quand le plein écran se ferme.
public nonisolated enum FullscreenCloseDisposition: Equatable, Sendable {
    case keepsPlayingInPip
    case stops
}

extension SharedAVPlayerManager {

    /// **Le verdict unique** : cette surface, de ce rôle, peut-elle monter le
    /// lecteur pour ce média ?
    ///
    /// `surfaceMedia` / `activeMedia` sont la même sorte d'identité des deux
    /// côtés (URL contre `activeURL`, ou identifiant de pièce jointe contre
    /// `attachmentId`). Deux identités vides ne sont pas « le même média ».
    public nonisolated static func mayMountPlayer(role: VideoSurfaceRole,
                                                  surfaceMedia: String,
                                                  activeMedia: String,
                                                  isPipActive: Bool) -> Bool {
        guard !surfaceMedia.isEmpty, surfaceMedia == activeMedia else { return false }
        switch role {
        case .inline: return !isPipActive
        case .fullscreen: return true
        case .pictureInPicture: return isPipActive
        }
    }

    /// Le verdict pour une surface PLEIN ÉCRAN : il ne dépend pas du PiP —
    /// c'est elle qui le reprend (`reclaimFromPip`).
    public nonisolated static func mayMountFullscreenPlayer(surfaceMedia: String,
                                                            activeMedia: String) -> Bool {
        mayMountPlayer(role: .fullscreen,
                       surfaceMedia: surfaceMedia,
                       activeMedia: activeMedia,
                       isPipActive: false)
    }

    /// Le plein écran qui reprend SA vidéo arrête le PiP qui la jouait.
    public nonisolated static func fullscreenReclaimsPip(surfaceMedia: String,
                                                         activeMedia: String,
                                                         isPipActive: Bool) -> Bool {
        isPipActive && mayMountPlayer(role: .fullscreen,
                                      surfaceMedia: surfaceMedia,
                                      activeMedia: activeMedia,
                                      isPipActive: isPipActive)
    }

    /// Fermer le plein écran n'abandonne la lecture qu'au PiP — jamais à la
    /// bulle restée derrière.
    public nonisolated static func fullscreenCloseDisposition(pipHandedOff: Bool) -> FullscreenCloseDisposition {
        pipHandedOff ? .keepsPlayingInPip : .stops
    }

    /// La fermeture lue sur les TROIS signaux d'une fenêtre PiP : le passage de
    /// témoin demandé par le geste, la fenêtre ouverte (`didStart`), et celle
    /// qui s'ouvre encore (`willStart`). Ne lire que le premier arrêtait, à la
    /// croix, un PiP lancé depuis le menu.
    public nonisolated static func fullscreenCloseDisposition(requestedHandOff: Bool,
                                                              pipActive: Bool,
                                                              pipStartingOrEngaged: Bool) -> FullscreenCloseDisposition {
        fullscreenCloseDisposition(pipHandedOff: requestedHandOff || pipActive || pipStartingOrEngaged)
    }

    /// Une surface EN LIGNE qui quitte l'écran ne relâche la piste que si elle
    /// est la sienne et qu'aucun lieu plus haut ne la tient : un plein écran
    /// qui la présente, ou une fenêtre PiP ouverte ou en train de s'ouvrir.
    public nonisolated static func mayInlineSurfaceRelease(surfaceMedia: String,
                                                           activeMedia: String,
                                                           heldByFullscreen: Bool,
                                                           pipStartingOrEngaged: Bool) -> Bool {
        guard !surfaceMedia.isEmpty, surfaceMedia == activeMedia else { return false }
        return !heldByFullscreen && !pipStartingOrEngaged
    }

    /// Le compte des plein écrans qui tiennent un média, après une déclaration
    /// ou un retrait. Un retrait sans déclaration ne descend pas sous zéro.
    nonisolated static func fullscreenHoldsAfter(_ holds: [String: Int], media: String, delta: Int) -> [String: Int] {
        guard !media.isEmpty else { return holds }
        var next = holds
        let count = max(0, (holds[media] ?? 0) + delta)
        next[media] = count == 0 ? nil : count
        return next
    }

    /// Le verdict, lu sur l'état VIVANT du moteur. Les vues qui en dépendent
    /// pour leur rendu passent par la forme statique et leurs miroirs.
    public func mayMountPlayer(role: VideoSurfaceRole, urlString: String) -> Bool {
        Self.mayMountPlayer(role: role,
                            surfaceMedia: urlString,
                            activeMedia: activeURL,
                            isPipActive: isPipActive)
    }

    /// Le player DÉJÀ chargé pour cette pièce jointe, si une surface de ce rôle
    /// peut le monter (O16). Lecture seule : ne charge rien, ne préempte rien.
    public func loadedPlayer(matching attachmentId: String, role: VideoSurfaceRole) -> AVPlayer? {
        guard Self.mayMountPlayer(role: role,
                                  surfaceMedia: attachmentId,
                                  activeMedia: self.attachmentId ?? "",
                                  isPipActive: isPipActive) else { return nil }
        return player
    }

    /// Une surface plein écran reprend sa vidéo (retour au premier plan,
    /// ouverture sur un média déjà en PiP) : la fenêtre PiP se referme, la
    /// lecture continue dans la surface.
    public func reclaimFromPip(urlString: String) {
        guard Self.fullscreenReclaimsPip(surfaceMedia: urlString,
                                         activeMedia: activeURL,
                                         isPipActive: isPipActive || isPipEngaged) else { return }
        stopPip()
    }

    // MARK: - Tenue plein écran et relâchements

    /// Un plein écran déclare qu'il présente ce média. Compté : deux surfaces
    /// (galerie et lecteur) peuvent se relayer sans se défaire l'une l'autre.
    public func holdForFullscreen(urlString: String) {
        fullscreenHolds = Self.fullscreenHoldsAfter(fullscreenHolds, media: urlString, delta: 1)
    }

    public func releaseFullscreenHold(urlString: String) {
        fullscreenHolds = Self.fullscreenHoldsAfter(fullscreenHolds, media: urlString, delta: -1)
    }

    public func isHeldByFullscreen(urlString: String) -> Bool {
        (fullscreenHolds[urlString] ?? 0) > 0
    }

    /// Le relâchement d'une surface EN LIGNE (bulle, carrousel, aperçu de
    /// pièce) : sans effet tant qu'un plein écran ou une fenêtre PiP joue la
    /// même piste.
    public func releaseInline(urlString: String) {
        guard Self.mayInlineSurfaceRelease(
            surfaceMedia: urlString,
            activeMedia: activeURL,
            heldByFullscreen: isHeldByFullscreen(urlString: urlString),
            pipStartingOrEngaged: isPipActive || isPipStartingOrEngaged) else { return }
        stop()
    }

    /// **Le site unique de fermeture d'un plein écran** : la piste s'arrête,
    /// sauf si une fenêtre PiP la joue ou s'ouvre pour la jouer.
    @discardableResult
    public func closeFullscreen(urlString: String, pipHandedOff: Bool = false) -> FullscreenCloseDisposition {
        let disposition = Self.fullscreenCloseDisposition(
            requestedHandOff: pipHandedOff,
            pipActive: isPipActive,
            pipStartingOrEngaged: isPipStartingOrEngaged)
        if disposition == .stops { release(urlString: urlString) }
        return disposition
    }
}
