import AVFoundation
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

// MARK: - Pause ou boucle : ce que fait une story retenue (#9821)

/// **Une story retenue se FIGE ou BOUCLE, jamais rien d'autre** (décision du
/// porteur). Elle ne se fige — image arrêtée, son coupé — que pour
/// poser une réaction ou sur la pause demandée par l'utilisateur. Ouvrir les
/// commentaires, les options, composer une réponse (texte, pièce, panneau
/// « + », sélecteurs) ou la regarder en session plein écran (#21966) la laisse
/// JOUER : à sa fin, elle repart à son début au lieu de passer à la suivante
/// ou de fermer le lecteur.
///
/// `nil` : rien ne la retient, elle avance normalement.
nonisolated enum StoryPlaybackHold: Equatable {
    case pause
    case loop

    /// Ce que la fin de la story déclenche.
    enum EndAction: Equatable {
        case advance
        case restartInPlace
    }

    /// Une pause l'emporte sur une boucle : la réaction posée pendant qu'on
    /// compose fige l'image le temps de son vol, et l'appui long en session
    /// plein écran fige la story qui bouclait (#21966).
    static func resolve(_ causes: StoryPlaybackCauses) -> StoryPlaybackHold? {
        if causes.explicitPause || causes.reacting || causes.gestureInFlight || causes.coveredByScreen
            || causes.interrupted {
            return .pause
        }
        return (causes.engaged || causes.fullscreenSession) ? .loop : nil
    }

    static func endAction(for hold: StoryPlaybackHold?) -> EndAction {
        hold == .loop ? .restartInPlace : .advance
    }
}

/// Les raisons qu'a la story d'être retenue, rangées par effet.
///
/// - `explicitPause` : l'appui long de l'utilisateur.
/// - `reacting` : barre ou sélecteur de réactions ouvert, réaction en vol.
/// - `gestureInFlight` : glissé du lecteur, parcours du rail, cube entre deux
///   auteurs, fermeture — l'horloge attend la fin du geste.
/// - `entering` : la story ENTRE — sous son fondu, ou sous l'interlude
///   d'identité de son auteur. Elle joue déjà (#18509) ; sous l'interlude, elle
///   joue muette (`StoryIdentityVeilSound`, décision #18516). Ce n'est jamais
///   une cause de pause.
/// - `coveredByScreen` : un écran plein recouvre la story (composeur, citer ou
///   republier en post, lieu plein écran) — elle ne joue pas son son derrière.
/// - `interrupted` : un appel direct (qui sonne ou se tient), une interruption
///   système de la lecture (#11040, g) ou un événement du jeu (célébration
///   d'un palier, sa carte photo) passe devant elle.
/// - `engaged` : commentaires, composition, menu « … » ouvert, options,
///   langues, légende, transcription, feuilles posées sur la story — elle boucle.
/// - `fullscreenSession` : la session plein écran (glisser vers le haut, menu)
///   — la story boucle au lieu d'avancer seule, tant qu'on ne passe pas à la
///   story voisine et qu'on ne sort pas du plein écran (#21966).
nonisolated struct StoryPlaybackCauses: Equatable {
    var explicitPause = false
    var reacting = false
    var gestureInFlight = false
    var entering = false
    var coveredByScreen = false
    var interrupted = false
    var engaged = false
    var fullscreenSession = false
}

extension StoryViewerView {

    /// Un aperçu du centre de notifications / de contrôle n'y figure PAS : la
    /// lecture continue pendant ce genre de coup d'œil.
    /// Le vrai `.background` ferme le lecteur ailleurs.
    var playbackCauses: StoryPlaybackCauses {
        StoryPlaybackCauses(
            explicitPause: isLongPressPaused,
            reacting: showEmojiStrip || showFullEmojiPicker || reactionFlight != nil,
            gestureInFlight: drag.isInFlight || isScrubbingRail || transitionLatch.isTurningCube || isDismissing,
            entering: isTransitioning || showGroupIntro,
            coveredByScreen: isPaused,
            interrupted: isCallInterrupting || isGameMomentShown,
            engaged: isComposerEngaged || hasComposerContent
                || showCommentsOverlay || showLanguageOptions || showFullLanguagePicker
                || isCaptionExpanded || showAudioTranscript
                || showViewersSheet || storySaveRequested || sharedContentCell.value != nil
                || showReportSheet || selectedProfileUser != nil || optionsMenuWatch.declaredOpen,
            fullscreenSession: isFullscreenStorySession
        )
    }

    var playbackHold: StoryPlaybackHold? { StoryPlaybackHold.resolve(playbackCauses) }

    /// Le minuteur ET le canvas ne s'arrêtent que sur une pause ; en boucle,
    /// ils jouent.
    var shouldPauseTimer: Bool { playbackHold == .pause }

    /// La fin de la story courante : en boucle, la barre repart de zéro et le
    /// canvas est rembobiné (vidéo, audio, animations) ; sinon on avance.
    ///
    /// Le menu « … » n'y compte que s'il couvre ENCORE la scène (#9949) : un
    /// menu refermé d'un toucher à côté peut ne jamais dire sa fermeture.
    func storyDidReachItsEnd() {
        optionsMenuWatch.forgetUnlessShown()
        switch StoryPlaybackHold.endAction(for: playbackHold) {
        case .restartInPlace:
            slideTimer.seek(toFraction: 0)
            storyLoopPass += 1
        case .advance:
            goToNext()
        }
    }
}

// MARK: - Le tour de boucle rembobine le canvas monté

/// Même chemin qu'un parcours du rail ramené au début (#7878) : le canvas
/// recale son horloge, ses vidéos et relance son audio depuis zéro, sans être
/// recréé — aucun rechargement de média, aucun écran de chargement.
struct StoryLoopRestart: ViewModifier {
    let pass: Int
    let scrubber: ScenePlaybackScrubber

    func body(content: Content) -> some View {
        content.adaptiveOnChange(of: pass) { _, _ in
            scrubber.begin()
            scrubber.end(atFraction: 0)
        }
    }
}

// MARK: - Ce qui passe devant la story : un appel, une interruption, le jeu

/// Trois signaux, lus dès le montage (`@Published` livre sa valeur courante) :
/// un appel Meeshy qui sonne déjà quand on ouvre la story la fige aussi ; une
/// interruption SYSTÈME de la lecture (appel téléphonique, Siri, son d'une
/// autre app) fige son horloge et la relance à la reprise (#11040, décision
/// g) ; un événement du jeu passe devant elle.
struct StoryPlaybackInterruptions: ViewModifier {
    @Binding var interrupting: Bool
    @Binding var gameMomentShown: Bool
    /// La pause de l'utilisateur : elle l'emporte sur la reprise, et une
    /// interruption finie sans reprise la pose.
    @Binding var explicitPause: Bool
    /// La story joue (ni retenue, ni déjà figée) au moment de l'événement.
    let storyIsPlaying: Bool

    @State private var hostInterrupting = false
    @State private var session = StorySessionInterruption()

    func body(content: Content) -> some View {
        content
            .onReceive(PlaybackInterruption.shared.$isActive.removeDuplicates()) { active in
                hostInterrupting = active
                publishInterruption()
            }
            .onReceive(GameMomentPresence.shared.$isPresented.removeDuplicates()) { gameMomentShown = $0 }
            .onReceive(MediaSessionCoordinator.shared.events.receive(on: DispatchQueue.main)) { event in
                apply(session.handle(event, storyIsPlaying: storyIsPlaying))
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didBecomeActiveNotification)) { _ in
                apply(session.returnedToForeground(
                    otherAudioPlaying: AVAudioSession.sharedInstance().isOtherAudioPlaying
                ))
            }
            .adaptiveOnChange(of: explicitPause) { _, paused in
                guard paused, session.isFrozen else { return }
                session.userPaused()
                publishInterruption()
            }
            .onAppear { MediaSessionCoordinator.shared.observeSystemEvents() }
    }

    private func apply(_ outcome: StorySessionInterruption.Outcome) {
        if outcome == .settleAsPause { explicitPause = true }
        publishInterruption()
    }

    private func publishInterruption() {
        let interrupted = hostInterrupting || session.isFrozen
        if interrupting != interrupted { interrupting = interrupted }
    }
}

// MARK: - Ce que la pause explicite et le plein écran entraînent (#21966)

/// Deux effets, hors de l'horloge, des deux états que le lecteur tient :
///
/// - **le gel du canvas** suit la pause EXPLICITE, et elle seule. Poster
///   `.storyPlayerPause` sur les autres causes ferait un cycle pause/lecture du
///   mixeur audio et de la vidéo de fond à chaque feuille ouverte — un accroc
///   audible. Le canvas ne se fige comme une vidéo que sur demande.
/// - **le chrome** suit `StoryReaderChromeLaw` : visible ⇔ ni session plein
///   écran, ni pause d'appui long. C'est le SEUL site qui écrit
///   `chromeVisible` ; aucun geste ne le pose à la main.
///
/// Toute reprise — second appui long, toucher de bord, double tap, changement
/// de story — lève la pause d'appui long : le chrome revient (hors plein écran)
/// sans qu'aucun de ces chemins ait à le dire.
struct StoryPauseAndChromeEffects: ViewModifier {
    let explicitPause: Bool
    let isFullscreenSession: Bool
    @Binding var isHoldPaused: Bool
    @Binding var chromeVisible: Bool
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    private var chromeLawVisible: Bool {
        StoryReaderChromeLaw.isVisible(isFullscreenSession: isFullscreenSession, isHoldPaused: isHoldPaused)
    }

    func body(content: Content) -> some View {
        content
            .adaptiveOnChange(of: explicitPause) { _, paused in
                NotificationCenter.default.post(name: paused ? .storyPlayerPause : .storyPlayerResume, object: nil)
                if !paused, isHoldPaused { isHoldPaused = false }
            }
            .adaptiveOnChange(of: chromeLawVisible) { _, visible in
                withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) { chromeVisible = visible }
                guard !visible else { return }
                UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            }
    }
}

/// **Sortir du plein écran sans le geste** (#21966). Le chrome y est masqué et
/// aucun geste ne le révèle : le menu « … » n'est plus atteignable, et le
/// glisser vers le bas n'existe ni pour VoiceOver ni pour Switch Control.
/// L'action n'est offerte QUE pendant la session — hors d'elle, elle
/// n'aurait aucun effet.
struct StoryFullscreenExitAction: ViewModifier {
    let isFullscreenSession: Bool
    let exit: () -> Void

    func body(content: Content) -> some View {
        content.accessibilityActions {
            if isFullscreenSession {
                Button(String(localized: "story.viewer.fullscreen.exit", defaultValue: "Quitter le plein écran", bundle: .main)) {
                    exit()
                }
            }
        }
    }
}

/// **Le lecteur se pilote au clavier** (#25565) : sur iPad, un clavier physique
/// avance, recule et sort sans toucher l'écran. Échap quitte le plein écran
/// pendant la session, ferme le lecteur hors d'elle ; les flèches suivent le
/// sens de lecture (reflétées en droite à gauche). Pendant la frappe d'un
/// commentaire, les touches appartiennent au champ : aucun raccourci ne répond.
nonisolated enum StoryReaderKeyboard {

    enum Key: CaseIterable, Equatable {
        case escape
        case leftArrow
        case rightArrow

        var equivalent: KeyEquivalent {
            switch self {
            case .escape: return .escape
            case .leftArrow: return .leftArrow
            case .rightArrow: return .rightArrow
            }
        }
    }

    enum Command: Equatable {
        case next
        case previous
        case exitFullscreen
        case close
    }

    static func command(for key: Key, isFullscreenSession: Bool, isRightToLeft: Bool,
                        isTyping: Bool = false) -> Command? {
        guard !isTyping else { return nil }
        switch key {
        case .escape: return isFullscreenSession ? .exitFullscreen : .close
        case .rightArrow: return isRightToLeft ? .previous : .next
        case .leftArrow: return isRightToLeft ? .next : .previous
        }
    }
}

/// Monte les raccourcis sur des boutons invisibles, cachés à VoiceOver qui a
/// déjà ses propres actions (suivante, précédente, quitter le plein écran).
struct StoryReaderKeyboardShortcuts: ViewModifier {
    let isFullscreenSession: Bool
    let isTyping: Bool
    let next: () -> Void
    let previous: () -> Void
    let close: () -> Void
    let exitFullscreen: () -> Void
    @Environment(\.layoutDirection) private var layoutDirection

    private func perform(_ command: StoryReaderKeyboard.Command?) {
        guard let command else { return }
        switch command {
        case .next: next()
        case .previous: previous()
        case .close: close()
        case .exitFullscreen: exitFullscreen()
        }
    }

    func body(content: Content) -> some View {
        content.background {
            ForEach(StoryReaderKeyboard.Key.allCases, id: \.self) { key in
                Button {
                    perform(StoryReaderKeyboard.command(for: key, isFullscreenSession: isFullscreenSession,
                                                        isRightToLeft: layoutDirection == .rightToLeft,
                                                        isTyping: isTyping))
                } label: {
                    Text(verbatim: "")
                }
                .keyboardShortcut(key.equivalent, modifiers: [])
                .disabled(isTyping)
                .frame(width: 0, height: 0)
                .opacity(0)
                .accessibilityHidden(true)
            }
        }
    }
}

extension View {
    func storyLoopRestart(pass: Int, scrubber: ScenePlaybackScrubber) -> some View {
        modifier(StoryLoopRestart(pass: pass, scrubber: scrubber))
    }
}

// MARK: - Le menu « … » ouvert : une cause de boucle (#9821)

/// Un `Menu` SwiftUI n'a aucun état observable. L'en-tête, reconstruit à
/// chaque tick de la barre, ne peut pas le tenir : il le REMONTE au lecteur
/// par l'environnement, comme il demande le composer (`meeshyComposeSeedRequest`).
/// `nil` hors du lecteur (aperçu du composer) : rien à retenir.
private struct StoryOptionsMenuPresenceKey: EnvironmentKey {
    static let defaultValue: ((Bool) -> Void)? = nil
}

extension EnvironmentValues {
    var storyOptionsMenuPresenceChange: ((Bool) -> Void)? {
        get { self[StoryOptionsMenuPresenceKey.self] }
        set { self[StoryOptionsMenuPresenceKey.self] = newValue }
    }
}

extension View {
    func storyOptionsMenuPresence(_ watch: StoryOptionsMenuWatch) -> some View {
        environment(\.storyOptionsMenuPresenceChange, { watch.declare($0) })
            .background(StorySceneCoverProbe(watch: watch).allowsHitTesting(false))
    }
}

// MARK: - Le menu ne retient la story que tant qu'il est RÉELLEMENT présenté (#9949)

/// Le contenu d'un `Menu` ne reçoit pas son `onDisappear` à coup sûr quand on
/// le referme d'un toucher à côté (iOS 26): la story
/// bouclait alors sans fin. La déclaration d'ouverture ne suffit donc pas ; à
/// la fin de la story, le lecteur vérifie qu'un menu couvre ENCORE la scène.
/// Sans sonde, ou si rien ne la couvre, le menu ne retient rien : la règle ne
/// bloque jamais la story — au pire, elle avance sous un menu ouvert.
nonisolated enum StoryOptionsMenuPresence {
    static func isShown(declaredOpen: Bool, sceneCovered: Bool?) -> Bool {
        declaredOpen && sceneCovered == true
    }
}

/// Une référence stable (`@State`) : l'en-tête, reconstruit à chaque tick, y
/// déclare l'ouverture ; la fin de la story la vérifie. Rien n'est affiché
/// d'après elle, elle n'a donc pas à être observée.
final class StoryOptionsMenuWatch {
    private(set) var declaredOpen = false
    weak var probe: UIView?

    nonisolated deinit {}

    func declare(_ open: Bool) { declaredOpen = open }

    /// Vérifie la déclaration contre la scène, et oublie une déclaration
    /// orpheline (menu refermé sans signal).
    func forgetUnlessShown() {
        let shown = StoryOptionsMenuPresence.isShown(
            declaredOpen: declaredOpen,
            sceneCovered: probe.flatMap(StorySceneCover.isCovered)
        )
        if !shown { declaredOpen = false }
    }
}

/// Un menu présenté pose son conteneur AU-DESSUS du contrôleur qui porte la
/// story, au niveau de la fenêtre : c'est lui qui reçoit le toucher qui le
/// referme. Au centre de la sonde, la fenêtre désigne donc une vue étrangère
/// au contrôleur tant que le menu est là.
enum StorySceneCover {
    static func isCovered(_ probe: UIView) -> Bool? {
        guard let window = probe.window, let owner = owningView(of: probe) else { return nil }
        let center = probe.convert(CGPoint(x: probe.bounds.midX, y: probe.bounds.midY), to: window)
        guard let hit = window.hitTest(center, with: nil) else { return false }
        return !hit.isDescendant(of: owner)
    }

    private static func owningView(of view: UIView) -> UIView? {
        var responder: UIResponder? = view.next
        while let current = responder {
            if let controller = current as? UIViewController { return controller.view }
            responder = current.next
        }
        return nil
    }
}

/// La sonde, posée derrière le lecteur : elle ne reçoit aucun toucher.
private struct StorySceneCoverProbe: UIViewRepresentable {
    let watch: StoryOptionsMenuWatch

    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        view.backgroundColor = .clear
        watch.probe = view
        return view
    }

    func updateUIView(_ uiView: UIView, context: Context) {
        watch.probe = uiView
    }
}
