//
//  PiPCallController.swift
//  Meeshy
//
//  Lot 2/3 (PiP système) — orchestre `AVPictureInPictureController` +
//  `AVPictureInPictureVideoCallViewController` pour faire flotter la vidéo
//  distante par-dessus les autres apps. Branche un `PiPVideoRenderer` sur le
//  track distant le temps du PiP (attach sur willStart, detach sur didStop →
//  un seul chemin lourd actif à la fois). Reste agnostique de `CallManager` :
//  les décisions produit (quand démarrer, que faire au restore/stop) passent
//  par des callbacks injectés.
//
//  Le protocole `PiPCallProviding` est WebRTC-free (UIView + AnyObject) pour que
//  `CallManager`/`CallView` l'utilisent sans `#if`. L'implémentation et le choix
//  du singleton sont gardés sous garde de compilation WebRTC ; sinon `NoOpPiPController`.
//

import AVKit
import UIKit
import MeeshySDK
import os

// MARK: - Protocol (WebRTC-free, toujours compilé)

@MainActor
protocol PiPCallProviding: AnyObject {
    /// L'appareil supporte le PiP système (et n'est pas iOS-app-on-Mac).
    var isPiPSupported: Bool { get }
    /// Une fenêtre PiP système est actuellement affichée.
    var isPiPActive: Bool { get }

    /// Prépare le PiP. `sourceView` = la vue vidéo inline à l'écran (d'où le PiP
    /// « émerge »). `surface` : le flux distant (`RTCVideoTrack`, typé `AnyObject`
    /// pour garder le protocole WebRTC-free) ou, pour un appel AUDIO (#24156), la
    /// carte de la personne. `onStart` est appelé quand le PiP démarre,
    /// `onRestoreUI` quand l'utilisateur tape pour revenir, `onStop` quand il se
    /// ferme.
    func configure(sourceView: UIView,
                   surface: PiPCallSurface,
                   autoStart: Bool,
                   onStart: @escaping @MainActor () -> Void,
                   onRestoreUI: @escaping @MainActor () -> Void,
                   onStop: @escaping @MainActor () -> Void)
    /// Ré-attache le renderer à un nouveau track distant (ICE restart) sans
    /// reconstruire le controller. No-op si le PiP n'est pas configuré.
    func updateRemoteTrack(_ remoteTrack: AnyObject)
    /// Ajuste le framerate du PiP (thermal-aware).
    func setMaxFrameRate(_ fps: Int)
    /// Le pair a coupé (ou rallumé) sa caméra distante. `true` remplace le flux
    /// live par un placeholder générique dans le renderer, plutôt que de laisser
    /// le dernier frame reçu figé indéfiniment dans la fenêtre PiP flottante.
    func setRemoteVideoMuted(_ muted: Bool)
    func start()
    func stop()
    func tearDown()
}

/// Ce que la fenêtre PiP montre : le flux de l'autre, ou la carte d'un appel audio.
enum PiPCallSurface {
    case remoteVideo(AnyObject)
    case card(UIView)
}

/// Repli no-op : WebRTC absent (CI) ou PiP non supporté.
@MainActor
final class NoOpPiPController: PiPCallProviding {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    var isPiPSupported: Bool { false }
    var isPiPActive: Bool { false }
    func configure(sourceView: UIView, surface: PiPCallSurface, autoStart: Bool,
                   onStart: @escaping @MainActor () -> Void,
                   onRestoreUI: @escaping @MainActor () -> Void,
                   onStop: @escaping @MainActor () -> Void) {}
    func updateRemoteTrack(_ remoteTrack: AnyObject) {}
    func setMaxFrameRate(_ fps: Int) {}
    func setRemoteVideoMuted(_ muted: Bool) {}
    func start() {}
    func stop() {}
    func tearDown() {}
}

#if canImport(WebRTC)
@preconcurrency import WebRTC

@MainActor
final class PiPCallController: NSObject, PiPCallProviding {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = PiPCallController()

    let isPiPSupported: Bool
    var isPiPActive: Bool { pipController?.isPictureInPictureActive ?? false }

    private var pipController: AVPictureInPictureController?
    private var videoCallViewController: AVPictureInPictureVideoCallViewController?
    /// #24156 — la carte d'un appel audio, posée à la place du flux.
    private var cardView: UIView?
    private let surfaceView = PiPVideoSampleBufferView(frame: CGRect(x: 0, y: 0, width: 160, height: 240))
    private var renderer: PiPVideoRenderer?
    private weak var remoteTrack: RTCVideoTrack?
    private var onStart: (@MainActor () -> Void)?
    private var onRestoreUI: (@MainActor () -> Void)?
    private var onStop: (@MainActor () -> Void)?
    private var desiredFrameRate = QualityThresholds.pipFrameRateDefault
    /// Applied to the renderer on attach so a mid-PiP camera toggle is
    /// remembered even across a renderer re-attach (ICE restart, upgrade).
    private var isRemoteVideoMuted = false

    override init() {
        isPiPSupported = AVPictureInPictureController.isPictureInPictureSupported()
            && !ProcessInfo.processInfo.isiOSAppOnMac
        super.init()
    }

    // MARK: PiPCallProviding

    func configure(sourceView: UIView,
                   surface: PiPCallSurface,
                   autoStart: Bool,
                   onStart: @escaping @MainActor () -> Void,
                   onRestoreUI: @escaping @MainActor () -> Void,
                   onStop: @escaping @MainActor () -> Void) {
        guard isPiPSupported else { return }
        let content: UIView
        switch surface {
        case .remoteVideo(let remoteTrack):
            guard let track = remoteTrack as? RTCVideoTrack else { return }
            tearDown()
            self.remoteTrack = track
            content = surfaceView
        case .card(let card):
            tearDown()
            content = card
        }
        self.onStart = onStart
        self.onRestoreUI = onRestoreUI
        self.onStop = onStop

        let videoVC = AVPictureInPictureVideoCallViewController()
        videoVC.preferredContentSize = CGSize(width: 1080, height: 1920)
        content.frame = videoVC.view.bounds
        content.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        videoVC.view.addSubview(content)
        self.cardView = content === surfaceView ? nil : content
        self.videoCallViewController = videoVC

        let source = AVPictureInPictureController.ContentSource(
            activeVideoCallSourceView: sourceView,
            contentViewController: videoVC
        )
        let controller = AVPictureInPictureController(contentSource: source)
        controller.canStartPictureInPictureAutomaticallyFromInline = autoStart
        controller.delegate = self
        self.pipController = controller
    }

    func start() {
        guard let pipController, pipController.isPictureInPicturePossible,
              !pipController.isPictureInPictureActive else { return }
        pipController.startPictureInPicture()
    }

    func stop() {
        pipController?.stopPictureInPicture()
    }

    func updateRemoteTrack(_ remoteTrack: AnyObject) {
        guard pipController != nil, cardView == nil,
              let newTrack = remoteTrack as? RTCVideoTrack,
              newTrack !== self.remoteTrack else { return }
        // Ré-attache le renderer (s'il est actif) au nouveau track sans toucher
        // au controller AVKit → le PiP en cours ne saute pas.
        if let renderer {
            self.remoteTrack?.remove(renderer)
            newTrack.add(renderer)
        }
        self.remoteTrack = newTrack
    }

    func setMaxFrameRate(_ fps: Int) {
        desiredFrameRate = fps
        renderer?.setMaxFrameRate(fps)
    }

    func setRemoteVideoMuted(_ muted: Bool) {
        isRemoteVideoMuted = muted
        renderer?.setRemoteVideoMuted(muted)
    }

    func tearDown() {
        // Si un PiP est actif (ex : l'appel se termine pendant que la fenêtre
        // flotte par-dessus une autre app), l'arrêter AVANT de libérer le
        // controller — sinon la fenêtre système reste orpheline à l'écran.
        if let pipController, pipController.isPictureInPictureActive {
            pipController.stopPictureInPicture()
        }
        detachRenderer()
        pipController?.delegate = nil
        pipController = nil
        videoCallViewController = nil
        surfaceView.removeFromSuperview()
        cardView?.removeFromSuperview()
        cardView = nil
        remoteTrack = nil
        onStart = nil
        onRestoreUI = nil
        onStop = nil
        // `PiPCallController` is a singleton, so a thermally-throttled fps from
        // the previous call must not silently carry over into the next one.
        desiredFrameRate = QualityThresholds.pipFrameRateDefault
        isRemoteVideoMuted = false
    }
}

// MARK: - AVPictureInPictureControllerDelegate

extension PiPCallController: AVPictureInPictureControllerDelegate {

    func pictureInPictureControllerWillStartPictureInPicture(_ controller: AVPictureInPictureController) {
        attachRenderer()
        onStart?()
    }

    /// Tap « revenir » (flèche) → restaurer le plein écran (le delta vs le X).
    func pictureInPictureController(
        _ controller: AVPictureInPictureController,
        restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void
    ) {
        onRestoreUI?()
        completionHandler(true)
    }

    /// Fermeture (X système OU après restore) → détache le renderer et notifie.
    func pictureInPictureControllerDidStopPictureInPicture(_ controller: AVPictureInPictureController) {
        detachRenderer()
        onStop?()
    }

    func pictureInPictureController(
        _ controller: AVPictureInPictureController,
        failedToStartPictureInPictureWithError error: Error
    ) {
        Logger.pip.error("PiP failed to start: \(error.localizedDescription, privacy: .public)")
        detachRenderer()
        onStop?()
    }
}

// MARK: - Renderer attach/detach (un seul chemin lourd à la fois)

extension PiPCallController {

    func attachRenderer() {
        guard renderer == nil, let remoteTrack else { return }
        // `PiPVideoRenderer` bypasses WebRTC's own RTCMTLVideoView (which applies
        // frame.rotation internally) and enqueues the raw, unrotated pixel buffer
        // straight onto the display layer — so a portrait-held remote camera
        // (the common case) renders sideways in the system PiP window unless the
        // rotation is compensated here. `PiPVideoSampleBufferView.applyRotation`
        // already existed for exactly this but was never wired to a rotation
        // source; `onRotation` closes that loop.
        let renderer = PiPVideoRenderer(
            sink: PiPSampleSink(layer: surfaceView.displayLayer),
            maxFrameRate: desiredFrameRate,
            onRotation: { [weak self] degrees in
                Task { @MainActor [weak self] in
                    self?.surfaceView.applyRotation(degrees)
                }
            }
        )
        // Applied BEFORE attaching to the track: if the peer's camera was
        // already off when the renderer re-attaches (ICE restart mid-mute),
        // the very first frame delivered must not slip through as a real one.
        renderer.setRemoteVideoMuted(isRemoteVideoMuted)
        remoteTrack.add(renderer)
        self.renderer = renderer
    }

    func detachRenderer() {
        guard let renderer else {
            // Never attached (or already detached) — nothing can be mid-flight on
            // a renderer queue, so a direct flush on MainActor is safe here.
            flushSurface()
            return
        }
        remoteTrack?.remove(renderer)
        self.renderer = nil
        // Vider la file du layer (le surfaceView est un singleton persistant) pour
        // ne pas retenir de CMSampleBuffer entre deux sessions. `remoteTrack.
        // remove(renderer)` n'arrête que les FUTURES frames — un bloc `consume()`
        // déjà posté sur la serial queue du renderer peut encore être en vol. Un
        // flush direct ici sur MainActor courrait donc ce bloc sur le même
        // `AVSampleBufferDisplayLayer` partagé. `flushOnQueue()` route le flush à
        // travers cette même serial queue (et attend qu'il tourne) : il s'exécute
        // strictement après tout ce qui y était déjà posté, et un ré-attach rapide
        // (qui crée un nouveau renderer/queue sur cette même surface persistante)
        // ne peut pas non plus le courir.
        renderer.flushOnQueue()
    }

    func flushSurface() {
        PiPSampleSink(layer: surfaceView.displayLayer).flush()
    }
}

#endif
