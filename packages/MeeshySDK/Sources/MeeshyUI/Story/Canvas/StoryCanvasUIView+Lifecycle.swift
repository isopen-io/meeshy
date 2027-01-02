import UIKit
import QuartzCore
import CoreMedia
import AVFoundation
import Metal
import PencilKit
import Combine
import os
import MeeshySDK

// MARK: - StoryCanvasUIView + Lifecycle

extension StoryCanvasUIView {
    // MARK: - Window lifecycle

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil {
            startEditDisplayLinkIfNeeded()
            // Le canevas sonore d'édition qui arrive à l'écran prend la main
            // sur le son de la scène, à la phase où elle en était (#10362).
            if mode == .edit, playsAudioInEditMode {
                claimEditAudio()
                resumeEditAudioIfSilenced()
            }
            // Ré-arme le link de lecture invalidé par `willMove(toWindow: nil)`
            // quand le canvas revient à l'écran sans repasser par `setMode`
            // (cover/sheet présenté au-dessus du viewer puis dismissé).
            if mode == .play, displayLink == nil {
                // Un canvas en pause qui revient à l'écran ne coupe personne (#9827).
                if !isPlaybackPaused { registerAsActiveAndPreemptOthers() }
                startPlayback()
                if isPlaybackPaused {
                    // Le canvas était long-press pausé au détachement : on
                    // ré-arme l'horloge (sinon le resume `displayLink?.isPaused
                    // = false` tomberait sur nil → gel définitif) mais on
                    // préserve l'état pause — pas de vidéo/audio sous une
                    // slide visuellement gelée.
                    displayLink?.isPaused = true
                    backgroundLayer.isPlaybackActive = false
                    foregroundVideosPlaybackActive = false
                } else {
                    // Miroir de `setMode(.play)` : willMove a stoppé le mixer
                    // et rendu la session — sans cette restauration le slide
                    // rejouait en vidéo muette après le dismiss d'un cover.
                    reconfigureAudioForPlayback()
                    startAudioPlayback()
                }
            }
        } else {
            stopEditDisplayLink()
        }
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        // Stage Manager / Split View on iPad can change horizontal/vertical
        // size classes without bounds changing; force a rebuild defensively.
        // La reconstruction part à la passe de MISE EN PAGE (`layoutSubviews`),
        // jamais ici : UIKit notifie les traits PENDANT la mise à jour SwiftUI
        // qui insère le canvas, et `rebuildLayers` y relayait
        // `onContentProgress` — l'hôte écrivait son `@State` en pleine mise à
        // jour, puis plantait au passage d'un auteur à l'autre (#10803).
        setNeedsLayout()
    }

    // MARK: - Canvas birth

    /// La moitié de l'`init` qui suit `super.init` : arbre de calques, gestes,
    /// observateurs, préemption et démarrage éventuel de la lecture.
    func startCanvasSession(startsPaused: Bool) {
        installLayerTree()
        setupGesturesAll()
        observeAppLifecycle()
        observeMuteNotifications()
        observeStoryPlayerNotifications()
        wireBackgroundPlayerAttach()
        // Single-owner audio registry: registering the reader mixer lets a
        // second reader surface (viewer + composer preview mounted together)
        // stop this engine before starting its own (RC4.6).
        PlaybackCoordinator.shared.registerExternal(audioMixer)
        // Canvas-wide preemption : si on entre en `.play`, on coupe TOUS les
        // canvases déjà en `.play` (bg AVPlayer + FG AVPlayer + audio mixer).
        // Doit arriver AVANT `backgroundLayer.isPlaybackActive = true` plus
        // bas, sinon le bg AVPlayer de self démarre AVANT que les autres
        // canvases soient coupés → leur audio bleed pendant la fenêtre de
        // teardown SwiftUI (~16-33 ms entre body re-render et
        // removeFromSuperview du canvas évincé). Cas réel :
        // « quand je reviens à une story arrière avec vidéo de fond puis
        // repars à la story suivante, j'ai les deux médias qui jouent en
        // même temps ».
        //
        // **Un canvas né EN PAUSE ne réclame rien** : la page voisine
        // du lecteur de réels naît en `.play` puis en pause, et coupait le
        // mixer du réel affiché sans jamais jouer. Il réclame en REPRENANT.
        let claimsPlaybackAtBirth = mode == .play && !startsPaused
        if claimsPlaybackAtBirth {
            registerAsActiveAndPreemptOthers()
        }
        observeAudioSessionEvents()
        // Calcul initial de la couche active à partir du contenu initial.
        // `slide.didSet` ne se déclenche pas dans l'init donc on appelle
        // explicitement (silencieux : pas de callback car la valeur n'a pas
        // « changé » depuis sa valeur par défaut `.canvas`).
        updateManipulationLayer()
        // Alignement initial du gate de lecture du background vidéo sur le
        // mode du canvas. Sans cette ligne, un canvas créé directement en
        // `.play` (cas du viewer via `StoryReaderRepresentable`) n'active
        // jamais `isPlaybackActive` (pas de transition de mode) et la vidéo
        // de fond reste figée même quand l'utilisateur la regarde. Pour
        // les canvas en `.edit` (prefetcher, composer preview), on reste
        // sur `false` — la vidéo est attachée silencieuse, prête à jouer
        // dès la promotion au mode `.play`.
        backgroundLayer.isPlaybackActive = (mode == .play)
        // Démarre le `CADisplayLink` quand le canvas est créé directement
        // en `.play` (StoryReaderRepresentable.makeUIView). Sans ça, le
        // displayLink n'est créé que via `setMode(.play)` — qui n'est
        // appelé QU'AU SLIDE-CHANGE (identityChanged). Pour la première
        // story ouverte (canvas frais en .play, pas de transition), le
        // displayLink resterait inexistant → `displayLinkTick` jamais appelé
        // → `currentTime` n'avancerait pas → `onPlaybackTime` jamais émis
        // → progress bar du viewer gelée à 0 % même quand la vidéo BG
        // jouerait en boucle (video bg piloté par `isPlaybackActive`,
        // indépendant du displayLink) : « la vidéo joue en boucle mais la
        // progress bar n'avance pas ».
        if mode == .play {
            // ALL-STOP préventif des autres mixers externes AVANT que le
            // displayLink + setReaderContext de ce canvas démarrent leur
            // audio. Empêche l'audio du slide précédent de jouer pendant
            // la fenêtre `oldCanvas.deinit` → deferred Task → unregister
            // (qui peut prendre plusieurs runloop ticks) — « des audios de slide précédent
            // jouent dans les autres slide ». Le `willStartPlaying(external:)`
            // itère tous les externals enregistrés et les stop sauf
            // celui passé en argument.
            if claimsPlaybackAtBirth {
                PlaybackCoordinator.shared.willStartPlaying(external: audioMixer)
            }
            startPlayback()
            if startsPaused { setStoryPlaybackPaused(true) }
        }
    }

    // MARK: - App lifecycle (UIScene-aware)

    func observeAppLifecycle() {
        let nc = NotificationCenter.default
        // `didEnterBackgroundNotification` / `willEnterForegroundNotification`
        // (PAS `willResignActiveNotification` / `didBecomeActiveNotification`)
        // — ces dernières fireraient aussi pour un simple pull-down de
        // Notification Center / Control Center (l'app reste `.inactive` sans
        // jamais atteindre `.background`), ce qui coupait l'audio de fond ET
        // le faisait recommencer à 0 au retour (aucun seek-resume côté
        // `ReaderAudioMixer` — directive user 2026-07-14, la lecture doit
        // continuer sans coupure pendant ce genre de peek, comme une vidéo en
        // PIP). `didEnterBackgroundNotification` ne fire QUE pour un vrai
        // passage en arrière-plan (changement d'app, verrouillage) — c'est le
        // seul cas où couper l'audio pour ne pas le laisser fuiter derrière
        // une autre app reste justifié (RC4.5).
        nc.addObserver(self,
                       selector: #selector(handleDidEnterBackground),
                       name: UIApplication.didEnterBackgroundNotification,
                       object: nil)
        nc.addObserver(self,
                       selector: #selector(handleWillEnterForeground),
                       name: UIApplication.willEnterForegroundNotification,
                       object: nil)
    }

    func observeMuteNotifications() {
        let nc = NotificationCenter.default
        nc.addObserver(self,
                       selector: #selector(handleComposerMute),
                       name: .storyComposerMuteCanvas,
                       object: nil)
        nc.addObserver(self,
                       selector: #selector(handleComposerUnmute),
                       name: .storyComposerUnmuteCanvas,
                       object: nil)
        nc.addObserver(self,
                       selector: #selector(handleSelectManipulationLayer(_:)),
                       name: .storyComposerSelectManipulationLayer,
                       object: nil)
        muteRegistryCancellable = StoryReaderAudioMuteRegistry.shared.$muted
            .receive(on: DispatchQueue.main)
            .sink { [weak self] muted in
                self?.applyPerTrackMute(muted)
            }
    }

    /// Listens to viewer-level pause/resume notifications (`.storyPlayerPause`
    /// / `.storyPlayerResume`) emitted when the user toggles the story with
    /// a long-press. The story progress-bar timer in `StoryViewerView` and
    /// this canvas form a single playback unit: pausing the timer pauses
    /// every media here (bg video, foreground videos, audio mixer, effect
    /// display-link), exactly like pausing a video player.
    func observeStoryPlayerNotifications() {
        let nc = NotificationCenter.default
        nc.addObserver(self,
                       selector: #selector(handleStoryPlayerPause),
                       name: .storyPlayerPause,
                       object: nil)
        nc.addObserver(self,
                       selector: #selector(handleStoryPlayerResume),
                       name: .storyPlayerResume,
                       object: nil)
        playbackInterruptionCancellable = PlaybackInterruption.shared.$isActive
            .removeDuplicates()
            .sink { [weak self] active in self?.setPlaybackInterrupted(active) }
    }

    @objc func handleDidEnterBackground() {
        // Pause transitoire SANS effacer l'intention `isPlaybackActive` —
        // symétrique au `backgroundLayer.handleAppLifecycle`. Le retour
        // foreground ne relancera que les vidéos que le canvas autorisait.
        forEachMediaLayer { $0.handleAppLifecycle(active: false) }
        backgroundLayer.handleAppLifecycle(active: false)
        // RC4.5 — cut the reader audio engine the moment the app truly
        // backgrounds so no sound leaks behind another app. Releasing the
        // session lets other apps' audio un-duck. Ne fire plus pour un simple
        // peek Notification Center / Control Center (cf. `observeAppLifecycle`).
        audioMixer.stop()
        releasePlaybackSessionIfNeeded()
    }

    @objc func handleWillEnterForeground() {
        // `window != nil` est OBLIGATOIRE pour TOUTES les reprises, pas
        // seulement l'audio mixer : un canvas `.play` retenu hors écran
        // (viewer fermé mais instance vivante, canvas sortant de cross-fade)
        // reçoit aussi cette notification — sans le guard, ses AVPlayer
        // foreground + le fond vidéo rejouaient à la réouverture de l'app
        // alors qu'aucun viewer n'était visible.
        guard mode == .play, window != nil else { return }
        // Une story mise en pause AVANT le passage en arrière-plan doit revenir
        // en pause : sans ce gate, quitter l'app puis y revenir relançait les
        // médias sous une slide visuellement gelée (long-press, double tap,
        // interstitiel d'identité, overlay commentaires). Miroir exact du
        // traitement que `didMoveToWindow` applique déjà au ré-attachement.
        guard !isPlaybackPaused else { return }
        // Réaligne les players sur le playhead AVANT de les relancer. Le
        // playhead est l'unique source de vérité du temps de la slide ; pendant
        // le background il ne bouge pas alors que les AVPlayer, eux, ont pu être
        // arrêtés à des positions distinctes. Sans ce recalage, fond, vidéos
        // foreground et audio repartaient chacun d'où ils s'étaient arrêtés —
        // c'est là que naissent les décalages son/image après un aller-retour.
        pushSlidePlayheadToLayers()
        // Reprise gated par layer : ne relance que les vidéos foreground dont
        // le canvas avait levé `isPlaybackActive` (slide à l'écran, non pausée),
        // en phase avec la reprise de la vidéo de fond.
        forEachMediaLayer { $0.handleAppLifecycle(active: true) }
        backgroundLayer.handleAppLifecycle(active: true)
        // Resume reader audio (re-acquires the session via startAudioPlayback)
        // only while the slide has not finished.
        if !completionFired {
            startAudioPlayback()
        }
    }

    /// RC4.5 — deterministic teardown when SwiftUI detaches the canvas view
    /// (viewer dismissed, slide swiped away) without waiting for ARC `deinit`.
    /// On coupe TOUTES les sources audio/vidéo (background video, foreground
    /// AVPlayers, audio mixer) pour éviter que les media de la slide quittée
    /// continuent à jouer pendant que SwiftUI monte la suivante. Bug user
    /// 2026-05-27 « les média semblent jouent en double ou s'entrevauche ».
    public override func willMove(toWindow newWindow: UIWindow?) {
        super.willMove(toWindow: newWindow)
        // Un canvas qui quitte l'écran en plein geste le TERMINE : l'historique
        // ne reste jamais suspendu à un doigt disparu (#14208).
        if newWindow == nil { manipulatedItemId = nil }
        guard newWindow == nil else { return }
        endTransitionRehearsal()
        unregisterFromActive()
        // RC5 — `stopPlayback()` (pas seulement la pause des médias) : le
        // CADisplayLink de lecture cible `self` et le RETIENT. Détaché de la
        // fenêtre sans invalidation (swipe-to-dismiss, slide swipée), la
        // chaîne run loop → link → canvas rendait le canvas entier immortel
        // (deinit inatteignable : layer tree, bitmaps, ReaderAudioMixer +
        // AVAudioEngine leakés à chaque fermeture). Ré-armé symétriquement
        // dans `didMoveToWindow` pour le cas re-attach sans `setMode`.
        stopPlayback()
        // La capture plein cadre du verre (une texture Metal à la taille du
        // rendu) ne sert qu'à l'écran : hors fenêtre, elle se rend, et la
        // lecture la refait au retour — sa clé part avec elle (#9864).
        backdropCapture.invalidate()
        forEachAVPlayer { $0.pause() }
        audioMixer.stop()
        releasePlaybackSessionIfNeeded()
        // Rend la main APRÈS s'être tu : le canevas d'en dessous reprend le
        // son à la phase partagée (#10362).
        releaseEditAudio()
    }
}
