import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Call Pill Status

/// What the minimised call banner's status line should convey, derived purely
/// from `CallState`. Only `.connected` shows the running call duration (green +
/// glyphe signal) ; every pre-connection state shows a color-coded glyph
/// (amber = sonnerie/connexion, red = rupture réseau) so a call that is merely
/// ringing/connecting/reconnecting is never misrepresented as an established
/// 00:00 call.
enum CallPillStatus: Equatable {
    case connected
    case ringing
    case connecting
    case reconnecting

    /// `true` only for an established call → the banner shows the live duration.
    var isConnected: Bool { self == .connected }

    /// Pre-connection status label (empty for `.connected`, where the view shows
    /// the formatted duration instead). Porté par VoiceOver — visuellement,
    /// l'état est un glyphe code couleur (retour user 2026-07-04 : remplacer
    /// les textes « Sonnerie… »/« Connexion… » par des glyphes).
    var label: String {
        switch self {
        case .connected:    return ""
        case .ringing:      return String(localized: "call.pill.status.ringing", defaultValue: "Sonnerie…")
        case .connecting:   return String(localized: "call.pill.status.connecting", defaultValue: "Connexion…")
        case .reconnecting: return String(localized: "call.pill.status.reconnecting", defaultValue: "Reconnexion…")
        }
    }

    /// Glyphe d'état pré-connexion (nil pour `.connected` : la durée + le
    /// glyphe signal prennent le relais).
    var glyphSystemName: String? {
        switch self {
        case .connected:    return nil
        case .ringing:      return "bell.and.waves.left.and.right"
        case .connecting:   return "arrow.triangle.2.circlepath"
        case .reconnecting: return "wifi.exclamationmark"
        }
    }

    /// Code couleur de l'état : ambre = en attente (sonnerie/connexion),
    /// rouge = rupture réseau en cours de récupération. Le rouge est
    /// `errorSoft` et non `error` : sur l'aplat indigo de la bannière,
    /// #F87171 ne tient pas le 3:1 WCAG (CallBannerContrastTests).
    var glyphColor: Color? {
        switch self {
        case .connected:    return nil
        case .ringing:      return MeeshyColors.warning
        case .connecting:   return MeeshyColors.warning
        case .reconnecting: return CallBannerContrast.errorStateTint
        }
    }

    static func from(_ state: CallState) -> CallPillStatus {
        switch state {
        case .connected:  return .connected
        case .ringing:    return .ringing
        // Audit 2026-07-10 — `.offering` means the SDP offer is out and ICE is
        // negotiating, but the callee's phone is still physically ringing;
        // CallView already treats it as "still ringing" (outgoingRingingView),
        // not "establishing a connection". Minimizing an outgoing call before
        // it's answered must show the same "Sonnerie…" status, not "Connexion…".
        case .offering:     return .ringing
        case .connecting:   return .connecting
        case .reconnecting: return .reconnecting
        // The pill is hidden in `.idle`/`.ended` (callState.isActive == false);
        // map to a safe non-connected status so a stray render never shows green.
        case .idle, .ended: return .connecting
        }
    }
}

// MARK: - Floating Call Pill View

/// Bannière d'appel réduite — pleine largeur façon WhatsApp, montée en tête
/// du VStack de compression de frame (CallPresentationLayer) : la frame de
/// TOUTE l'app (NavigationStack et headers de destinations compris) commence
/// sous la bannière — jamais de contenu caché ou inaccessible derrière — et
/// le fond remonte sous la status bar jusqu'au bord haut du viewport
/// (immersif). Toucher la
/// bannière revient au plein écran ; le bouton « agrandir » dédié a été retiré
/// (redondant avec le tap), les chevrons décoratifs de
/// bord aussi. L'avatar réel du correspondant est
/// résolu cache-first (Instant App) et l'état de connexion est porté par des
/// glyphes code couleur, pas par du texte.
struct FloatingCallPillView: View {
    // Audit P1-16 parity (see CallView.swift) — injected by the caller
    // (RootView/iPadRootView already hold their own @ObservedObject
    // callManager to gate the adjacent fullScreenCover) instead of a
    // `= CallManager.shared` default. A defaulted @ObservedObject is
    // reassigned — and its objectWillChange subscription torn down and
    // rebuilt — every time the parent's body re-evaluates for churn
    // unrelated to the call (unread counts, presence, navigation), and
    // both mount sites are top-level containers that re-evaluate often.
    // (@EnvironmentObject was tried before and crashed at launch: the pill
    // is mounted as a `.overlay` closure, which SwiftUI does NOT propagate
    // environment objects into — hence explicit injection, not environment.)
    @ObservedObject var callManager: CallManager
    /// `true` quand aucun mini-lecteur ne reste sous elle : en partant, la pilule sort
    /// alors par le haut de l'écran ; sinon elle se range sous la bande (#9048).
    var isLastBar: Bool = true
    /// L'encart haut, mesuré par la pile qui l'empile (`TopChromeInsetKey`).
    var topInset: CGFloat = 0
    /// L'écran visible est la conversation de l'appel : sa puce d'en-tête dit
    /// déjà l'appel, le bandeau se tait (#18457).
    var isInCallConversation: Bool = false
    /// #24309 — le visage du bandeau, sans geste ni mesure, que dessine la forme entre la vignette et lui.
    var isFace: Bool = false
    // Audit P2-iOS-9 — respect the user's Reduce Motion preference. The
    // slide-in/-out spring animation is the primary animation concern here;
    // when reduce motion is on, collapse it to a simple cross-fade.
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.sceneSafeAreaInsets) private var sceneSafeAreaInsets

    /// Suit le drag horizontal en direct pour l'offset + fondu visuels ; ne
    /// persiste rien (contrairement à `bubbleEdge`/`bubbleVerticalFraction`
    /// sur `CallManager`, qui ne concernent que la bulle repliée).
    @State private var pillDragOffset: CGFloat = 0
    /// #24156 — le bandeau tiré vers le bas, élastique : il se détache en vignette.
    @State private var pillPullOffset: CGFloat = 0
    @State private var pillDragAxis: CallPillDragAxis?
    @State private var pillLastDragSample: (time: Date, translationWidth: CGFloat)?
    /// P18.3 — les noms de l'en-tête (nom donné, nom du groupe), lus dans la
    /// conversation en cache : l'étiquette dit « Maman · 04:12 », pas le pseudo.
    @State private var names = CallHeaderNames(givenName: nil, groupName: nil)

    /// La hauteur du bandeau : la forme vers laquelle l'écran d'appel se contracte (#24303).
    static let bandHeight: CGFloat = 64
    private var pillHeight: CGFloat { Self.bandHeight }

    /// Le prédicat de visibilité de la pilule, sorti du `body` pour que la BANDE
    /// DU HAUT (#6579) se peigne exactement quand la pilule occupe le sommet.
    ///
    /// `callState.isActive` seul ne le dit pas : la pilule se masque aussi en
    /// plein écran (le cover est présenté par-dessus) et pendant le PiP système.
    /// Une bande calée sur `isActive` peindrait donc un ruban indigo au-dessus
    /// d'une barre absente — la bande DÉCOULE de la barre, elle ne la devine pas.
    /// Pas `nonisolated` : la conformité `Equatable` SYNTHÉTISÉE de
    /// `CallDisplayMode` est isolée au `MainActor` (la cible compile sous
    /// `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor`), donc `==` y est
    /// inutilisable depuis un contexte nonisolated. Les deux appelants — ce
    /// `body` et `CallPresentationLayer.body(content:)` — sont déjà
    /// MainActor-isolés.
    static func isShowingPill(
        displayMode: CallDisplayMode,
        callState: CallState,
        isSystemPiPActive: Bool,
        isInCallConversation: Bool = false,
        isVideo: Bool = false
    ) -> Bool {
        CallReducedPresence.resolve(
            displayMode: displayMode,
            isActive: callState.isActive,
            isSystemPiPActive: isSystemPiPActive,
            isInCallConversation: isInCallConversation,
            isVideo: isVideo
        ) == .pill
    }

    var body: some View {
        if isFace {
            bandFace
                .environment(\.colorScheme, .dark)
                .allowsHitTesting(false)
                .task(id: callManager.conversationId) {
                    names = await CallReducedCaption.names(conversationId: callManager.conversationId)
                }
        } else if Self.isShowingPill(
            displayMode: callManager.displayMode,
            callState: callManager.callState,
            isSystemPiPActive: callManager.isSystemPiPActive,
            isInCallConversation: isInCallConversation,
            isVideo: callManager.isVideoEnabled || callManager.isRemoteVideoEnabled
        ) {
            pillContent
                // Bannière verre + contrôles blancs : on épingle le verre en
                // sombre pour rester lisible quel que soit le mode système.
                .environment(\.colorScheme, .dark)
                // #9048 — le mouvement des barres du haut : la pilule descend du haut et
                // repart par le haut, un simple fondu sous « Réduire les animations »
                // (P2-iOS-9). Le ressort vit dans `CallPresentationLayer`, indexé sur la
                // visibilité de la pilule : posé ici, dans la branche que la fin d'un appel
                // retire, il n'animait rien.
                .transition(TopChromeBarMotion.transition(isLastBar: isLastBar, reduceMotion: reduceMotion, safeAreaTop: topInset))
                .zIndex(TopChromeBarMotion.layer(isLastBar: isLastBar, isCall: true))
        }
    }

    // MARK: - Pill Content

    private var pillContent: some View {
        bandFace
        .background {
            GeometryReader { proxy in
                Color.clear
                    .onAppear { CallBandGeometry.shared.frame = proxy.frame(in: .global) }
                    .adaptiveOnChange(of: proxy.frame(in: .global)) { _, frame in CallBandGeometry.shared.frame = frame }
            }
        }
        .offset(x: pillDragOffset, y: isIncoming ? pillPullOffset : 0)
        .opacity(pullFaceOpacity)
        .background(alignment: .topLeading) {
            if pullProgress > 0, !isIncoming { pullMorphFace }
        }
        .opacity(pillDragOpacity)
        .simultaneousGesture(collapseDragGesture, including: mayCollapseToBubble || isIncoming ? .all : .subviews)
        .contentShape(Rectangle())
        .onTapGesture {
            expandToFullScreen()
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(
            (incomingTitle ?? String(localized: "call.pill.ongoing", defaultValue: "Appel en cours"))
            + (reducedTitle.map { " — \($0)" } ?? "")
        )
        .accessibilityHint(CallStowedIncomingRule.hint(callState: callManager.callState))
        .accessibilityAddTraits(.isButton)
        .accessibilityActions {
            if mayCollapseToBubble {
                Button(String(localized: "a11y.call.pill.collapse", defaultValue: "Réduire en bulle", bundle: .main)) {
                    collapseToBubble(exitTranslation: 1)
                }
            }
        }
        .task(id: callManager.conversationId) {
            names = await CallReducedCaption.names(conversationId: callManager.conversationId)
        }
    }

    private var bandFace: some View {
        HStack(spacing: MeeshySpacing.md) {
            identitySection
            Spacer(minLength: 8)
            controlButtons
        }
        .animation(CallShareCapsuleMotion.swapAnimation(reduceMotion: reduceMotion), value: callManager.screenShare.isSharing)
        .padding(.horizontal, MeeshySpacing.mdPlus)
        // minHeight (not an exact height): userInfoSection stacks two
        // Dynamic-Type-scalable Text lines that can exceed pillHeight at
        // accessibility text sizes (AX1+) — an exact frame would force-clip
        // the name/status instead of letting the pill grow to fit.
        .frame(minHeight: pillHeight)
        // Pleine largeur (façon barre d'appel WhatsApp) : la bannière s'étire
        // d'un bord à l'autre au sommet de l'app au lieu de flotter en capsule.
        .frame(maxWidth: .infinity)
        // (second passage): PLEINEMENT indigo. Plus de
        // voile noir (l'ancien scrim 40 % faisait lire la zone status bar comme
        // une « barre noire ») ni de fondu transparent en bas.
        //
        // APLAT, et plus un dégradé 600→800 (#6579). La bannière TOUCHE la bande
        // du haut : leur joint est un pixel. Un dégradé DIAGONAL n'offre pas UNE
        // couleur à ce joint mais une rampe — `#4F45E4` à gauche, `#423CC5` au
        // milieu, `#3831A5` à droite — qu'aucun aplat ne peut raccorder ailleurs
        // qu'en un point. Le SEUL producteur de la couleur du chrome haut est
        // désormais `TopChromeTint` : la bande et la barre lisent la MÊME valeur,
        // donc la couture est continue par construction, à toute largeur.
        // Raisonnement complet et bilan de contraste : en-tête de
        // `TopChromeTint.swift` ; mesure de pixels : `TopChromeBandRenderTests`.
        //
        // La bannière ne peint QUE sa propre hauteur (#6579). Le débord jusqu'au
        // bord haut du viewport — l'indigo qui recouvre la zone status bar /
        // Dynamic Island — appartient à `TopChromeBand`, monté sur le VStack de
        // `CallPresentationLayer`. Cette barre le possédait, le mini-lecteur ne
        // le possédait pas : une écoute audio sans appel laissait donc le haut
        // au fond thématique. Une peinture portée par chaque barre est présente
        // chez l'une et absente chez l'autre — la bande a UN propriétaire.
        //
        // `ignoresSafeAreaEdges: []` est EXPLICITE : le défaut de
        // `.background(_:)` est `.all`, donc une barre adjacente à l'encart
        // système y étend son fond sans que rien ne le déclare — une seconde
        // propriété de la bande, muette, chez chaque barre. C'est le défaut que
        // ce lot ferme ; le laisser implicite le rouvrirait par omission.
        .background(callManager.screenShare.isSharing ? Color.clear : TopChromeTint.call.bandColor, ignoresSafeAreaEdges: [])
        .background {
            if callManager.screenShare.isSharing {
                Color.clear.meeshyGlass(in: Rectangle(), tint: MeeshyColors.error)
            }
        }
    }

    // MARK: - User Info

    /// P18.10 — pendant mon partage, la bannière dit l'écran et « nom · durée » sur sa
    /// seule ligne d'état (signal dégradé et feuille « Qualité » compris) ; hors
    /// partage (P18.3), l'avatar puis la même ligne, qui porte l'étiquette unique
    /// « nom · durée ».
    @ViewBuilder private var identitySection: some View {
        if callManager.screenShare.isSharing {
            statusEntry.transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
        } else {
            CallParticipantVisual(diameter: 44, callManager: callManager)
                .transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
            statusEntry
                .transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
        }
    }

    /// Le nom que j'ai donné, sinon le nom d'affichage ; en groupe, le nom du groupe.
    private var reducedTitle: String? {
        CallReducedRule.title(givenName: names.givenName, groupName: names.groupName, displayName: callManager.remoteUsername)
    }

    /// P18.3 — « Maman · 04:12 » une fois établi ; avant, le nom seul, à côté du glyphe d'état.
    private var reducedLabel: some View {
        Text(CallReducedRule.label(
            title: reducedTitle,
            duration: formattedDuration,
            isConnected: pillStatus.isConnected,
            unknown: String(localized: "call.pill.unknown", defaultValue: "Inconnu", bundle: .main)
        ))
        .font(.subheadline.weight(.medium).monospacedDigit())
        .foregroundStyle(Color.white)
        .lineLimit(1)
    }

    /// #24156 — la ligne d'état ne porte plus la feuille « Qualité » : la
    /// toucher revient au plein écran, comme le reste du bandeau.
    private var statusEntry: some View {
        statusLine
    }

    /// La ligne d'état : « nom · durée » et glyphe signal code couleur quand
    /// l'appel est établi ; sinon le glyphe d'état pré-connexion (sonnerie/connexion
    /// en ambre, rupture réseau en rouge) et le nom seul. Le libellé texte survit
    /// pour VoiceOver.
    private var statusLine: some View {
        CallDurationClock {
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack(spacing: MeeshySpacing.xs) {
                    if pillStatus.isConnected {
                        TransientCallSignalGlyph(strength: signalStrength, errorTint: CallBannerContrast.errorStateTint)
                        // Blanc, pas success : #34D399 ne tient que 3.3:1 contre
                        // l'arrêt haut de l'aplat indigo — sous le seuil 4.5:1 du
                        // texte courant (CallBannerContrastTests). L'état « établi »
                        // reste porté par le glyphe signal.
                        durationLabel
                    } else {
                        if let glyph = pillStatus.glyphSystemName, let color = pillStatus.glyphColor {
                            Image(systemName: glyph)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(color)
                        }
                        if !callManager.screenShare.isSharing {
                            reducedLabel
                        }
                    }
                }
                // #24396 — rangé, l'appel qui sonne le dit sous le nom.
                if let incomingTitle {
                    Text(incomingTitle)
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Color.white)
                        .lineLimit(1)
                }
            }
            .accessibilityElement(children: .combine)
            // When connected the line otherwise reads to VoiceOver as a bare
            // "02:34" with no hint it is the call duration. Name what the readout
            // measures via the label and expose the running time as the value;
            // pre-connection states keep their spoken status ("Sonnerie…").
            .accessibilityLabel(pillStatus.isConnected
                ? String(localized: "a11y.call.pill.duration", defaultValue: "Durée d'appel", bundle: .main)
                : incomingTitle ?? pillStatus.label)
            .accessibilityValue(pillStatus.isConnected ? spokenDuration : "")
            .accessibilityAddTraits(.updatesFrequently)
        }
    }

    @ViewBuilder private var durationLabel: some View {
        if callManager.screenShare.isSharing {
            CallReducedCaption(callManager: callManager, style: .screenShare)
        } else {
            reducedLabel
        }
    }

    /// Status conveyed by the banner's second line — drives whether the live
    /// duration (green) or a pre-connection glyph (amber/red) is shown.
    private var pillStatus: CallPillStatus {
        CallPillStatus.from(callManager.callState)
    }

    /// Même dérivation que CallView : stats RTT+perte d'abord, état ICE en
    /// repli — le mapping vit dans `CallSignalStrength` (pur, testé).
    private var signalStrength: CallSignalStrength {
        CallSignalStrength.from(
            level: callManager.liveVideoQualityLevel,
            connection: callManager.connectionQuality
        )
    }

    // MARK: - Control Buttons

    @ViewBuilder private var controlButtons: some View {
        if callManager.screenShare.isSharing {
            stopShareButton.transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
        } else {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(CallStowedIncomingRule.controls(callState: callManager.callState), id: \.self, content: stowedControl)
            }
            .transition(CallShareCapsuleMotion.swapTransition(reduceMotion: reduceMotion))
        }
    }

    @ViewBuilder
    private func stowedControl(_ control: CallStowedControl) -> some View {
        switch control {
        case .callerSound: CallPreviewSoundButton(preview: .shared, style: .glyph)
        case .answer: answerButton
        case .microphone: muteButton
        case .speaker: speakerButton
        case .hangUp: hangupButton
        }
    }

    // MARK: - #24396 Un appel entrant rangé : « Appel entrant », décrocher, entendre l'appelant

    private var isIncoming: Bool {
        CallStowedIncomingRule.isIncoming(callManager.callState)
    }

    private var incomingTitle: String? {
        CallStowedIncomingRule.title(callState: callManager.callState, isVideo: callManager.isVideoEnabled)
    }

    /// Décroché depuis le bandeau, avec les choix posés dans la bannière : la forme d'un appel décroché ensuite.
    private var answerButton: some View {
        let choice = IncomingPreAnswerMemory.shared.choice(for: callManager.currentCallId)
        let glyph = IncomingCallChoices.acceptGlyph(isVideoCall: callManager.isVideoEnabled, route: choice.route(isVideoCall: callManager.isVideoEnabled))
        return Button {
            HapticFeedback.medium()
            IncomingCallAnswer.answer(callManager, choice: choice, landing: CallInAppBannerRule.answeredMode(isVideo:))
        } label: {
            Image(systemName: glyph)
                .font(MeeshyFont.fixedGlyph(18, weight: .semibold))
                .foregroundStyle(Color.white)
                .frame(width: 44, height: 44)
                .meeshyGlass(in: Circle(), tint: MeeshyColors.success, isInteractive: true)
        }
        .buttonStyle(CallPressButtonStyle(glassPressesItself: true))
        .accessibilityLabel(CallInAppBannerCopy.label(for: .answer, isOn: true))
    }

    /// La bannière revient du bandeau tel qu'on le voit, tiré compris.
    private func postBannerReturn(pulledBy offset: CGFloat) {
        let band = CallDockMorph.band(
            measured: CallBandGeometry.shared.frame,
            fallback: CallFormMorph.pillForm(container: DeviceLayout.windowSize, top: topInset, height: pillHeight).rect
        )
        CallBannerReturnHandoff.shared.post(CallBannerArrival(
            callId: callManager.currentCallId,
            form: CallForm(rect: band.offsetBy(dx: 0, dy: offset), cornerRadius: 0, container: DeviceLayout.windowSize)
        ))
    }

    /// #16664 — je partage mon écran : la capsule offre l'écran et « Arrêter ».
    private var stopShareButton: some View {
        CallShareStopButton { callManager.screenShare.stopSharing() }
    }

    private var muteButton: some View {
        Button {
            callManager.toggleMute()
            HapticFeedback.light()
        } label: {
            Image(systemName: callManager.isMuted ? "mic.slash.fill" : "mic.fill")
                .font(.subheadline.weight(.medium))
                // errorSoft, pas error : #F87171 ne tient pas le 3:1 WCAG
                // contre l'aplat indigo de la bannière (CallBannerContrastTests).
                .foregroundColor(callManager.isMuted ? CallBannerContrast.errorStateTint : .white)
                .frame(width: 44, height: 44)
                .background(
                    Circle()
                        .fill(callManager.isMuted ? CallBannerContrast.errorStateTint.opacity(0.2) : Color.white.opacity(0.1))
                )
        }
        .pressable()
        .accessibilityLabel(callManager.isMuted
            ? String(localized: "call.pill.unmute", defaultValue: "Réactiver le micro")
            : String(localized: "call.pill.mute", defaultValue: "Couper le micro"))
        .accessibilityHint(String(localized: "call.control.mute.hint", defaultValue: "Coupe votre micro pour le correspondant", bundle: .main))
        .toggleStateAccessibility(isToggle: true, isActive: callManager.isMuted)
    }

    /// #8208 — le menu « Sortie » de l'écran d'appel, habillé pour l'aplat
    /// indigo : toucher bascule le haut-parleur, maintenir ouvre le sélecteur
    /// de sortie (AirPods, Bluetooth, AirPlay) sans quitter l'écran en cours.
    private var speakerButton: some View {
        CallOutputMenu(
            isSpeaker: callManager.isSpeaker,
            onToggleSpeaker: {
                callManager.toggleSpeaker()
                HapticFeedback.light()
            }
        ) { route in
            Image(systemName: route.outputSymbol(isSpeaker: callManager.isSpeaker))
                .font(.subheadline.weight(.medium))
                // indigo200, pas indigo400 : ce dernier ne tient que 2.1:1
                // contre l'aplat indigo de la bannière (CallBannerContrastTests).
                .foregroundColor(isOutputLit(route) ? CallBannerContrast.speakerActiveTint : .white)
                .frame(width: 44, height: 44)
                .background(
                    Circle()
                        .fill(isOutputLit(route) ? CallBannerContrast.speakerActiveTint.opacity(0.2) : Color.white.opacity(0.1))
                )
        }
    }

    /// L1.3 — même loi que la pilule de l'écran : le haut-parleur d'office d'un
    /// appel vidéo est le repos, un appareil externe reste allumé.
    private func isOutputLit(_ route: CallAudioRouteState) -> Bool {
        CallOutputButtonRule.kind(
            isSpeaker: callManager.isSpeaker,
            routesExternally: route.routesExternally,
            isVideoCall: callManager.isVideoUIActive
        ) == .active
    }

    private var hangupButton: some View {
        Button {
            callManager.endCall()
            HapticFeedback.error()
        } label: {
            Image(systemName: "phone.down.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.white)
                .frame(width: 44, height: 44)
                .background(
                    Circle()
                        .fill(
                            LinearGradient(
                                colors: [MeeshyColors.error, MeeshyColors.error.opacity(0.85)],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            )
                        )
                )
        }
        .pressable()
        .accessibilityLabel(String(localized: "call.pill.hangup", defaultValue: "Raccrocher"))
        .accessibilityHint(String(localized: "call.end.hint", defaultValue: "Termine l'appel en cours", bundle: .main))
    }

    // MARK: - Collapse Gesture

    /// P18.10 — pendant mon partage, la capsule ne se replie pas en bulle.
    private var mayCollapseToBubble: Bool {
        CallStowedIncomingRule.mayCollapseToBubble(callState: callManager.callState, isSharing: callManager.screenShare.isSharing)
    }

    /// #24396 — un appel qui sonne, tiré, s'efface en descendant vers la bannière ; décroché, il cède à la vignette.
    private var pullFaceOpacity: Double {
        guard isIncoming else { return pullProgress > 0 ? 0 : 1 }
        return CallBannerReturnMorph.bandOpacity(pullProgress: pullProgress)
    }

    /// #24309 — tiré vers le bas, le bandeau devient la vignette sous le doigt : son visage s'efface sur l'image
    /// de l'autre, et la forme va du bandeau au cadre où la vignette se posera au lâcher.
    private var pullProgress: CGFloat {
        CallDockMorph.pullProgress(offset: pillPullOffset)
    }

    private var pullMorphFace: some View {
        let insets = WindowInsets(published: sceneSafeAreaInsets)
        let container = DeviceLayout.windowSize
        let band = CallDockMorph.band(
            measured: CallBandGeometry.shared.frame,
            fallback: CallFormMorph.pillForm(container: container, top: topInset, height: pillHeight).rect
        )
        let vignette = CallFormMorph.bubbleForm(
            container: container, safeTop: insets.top, safeBottom: insets.bottom, edge: callManager.bubbleEdge,
            verticalFraction: CallReducedForm.undockedVerticalFraction,
            size: CallBubbleGestureResolver.interpolatedSize(progress: CallBubbleGestureResolver.progress(startingTier: callManager.bubbleSizeTier, scale: 1))
        )
        let docked = 1 - pullProgress
        let frame = CallDockMorph.frame(from: vignette.rect, to: band, progress: docked)
        return CallDockMorphFace(
            size: frame.size,
            cornerRadius: CallDockMorph.cornerRadius(from: vignette.cornerRadius, to: 0, progress: docked),
            progress: docked,
            callManager: callManager
        )
        .frame(width: frame.width, height: frame.height)
        .offset(x: frame.minX - band.minX, y: frame.minY - band.minY)
    }

    private var pillDragOpacity: Double {
        let progress = min(abs(pillDragOffset) / 300, 1.0)
        return 1.0 - Double(progress) * 0.6
    }

    private var collapseDragGesture: some Gesture {
        DragGesture(minimumDistance: 10)
            .onChanged { value in
                let axis = pillDragAxis ?? CallPillDragAxis.of(value.translation)
                pillDragAxis = axis
                switch axis {
                case .pull:
                    pillPullOffset = CallReducedForm.pillPullOffset(value.translation.height)
                case .swipe:
                    guard mayCollapseToBubble else { return }
                    // Sample BEFORE updating pillDragOffset, so onEnded can diff
                    // against the second-to-last position — an instantaneous
                    // velocity estimate, not one diluted by a slow start earlier
                    // in the same gesture.
                    pillLastDragSample = (Date(), pillDragOffset)
                    pillDragOffset = value.translation.width
                }
            }
            .onEnded { value in
                let axis = pillDragAxis ?? CallPillDragAxis.of(value.translation)
                pillDragAxis = nil
                switch axis {
                case .pull: endPull(value)
                case .swipe: endSwipe(value)
                }
            }
    }

    /// #24156 — tiré assez bas, le bandeau se détache en vignette juste sous le haut ;
    /// sinon il remonte d'un ressort.
    private func endPull(_ value: DragGesture.Value) {
        guard CallReducedForm.pillRelease(
            translation: value.translation.height,
            predicted: value.predictedEndTranslation.height
        ) == .undock, CallStowedIncomingRule.pullTarget(callState: callManager.callState) == .banner else {
            return endPullIntoVignette(value)
        }
        HapticFeedback.success()
        postBannerReturn(pulledBy: pillPullOffset)
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) {
            callManager.displayMode = .banner
            pillPullOffset = 0
        }
    }

    private func endPullIntoVignette(_ value: DragGesture.Value) {
        guard mayCollapseToBubble, CallReducedForm.pillRelease(
            translation: value.translation.height,
            predicted: value.predictedEndTranslation.height
        ) == .undock else {
            withAnimation(reduceMotion ? nil : CallReducedFormMotion.undockSpring) { pillPullOffset = 0 }
            return
        }
        HapticFeedback.success()
        // #24352 — le bandeau tiré cède sa place d'un coup : s'il remontait en s'effaçant pendant que la vignette
        // paraît, l'avatar se montrerait deux fois, à deux endroits.
        var instant = Transaction()
        instant.disablesAnimations = true
        withTransaction(instant) {
            callManager.bubbleVerticalFraction = CallReducedForm.undockedVerticalFraction
            callManager.displayMode = .bubble
            pillPullOffset = 0
        }
    }

    private func endSwipe(_ value: DragGesture.Value) {
        guard mayCollapseToBubble else { return }
        // iOS 16 floor — `DragGesture.Value.velocity` is iOS 17+, so
        // velocity is approximated from elapsed wall-clock time
        // instead (no existing precedent in this codebase uses the
        // iOS 17 API either).
        let velocityWidth: CGFloat
        if let sample = pillLastDragSample {
            let elapsed = Date().timeIntervalSince(sample.time)
            velocityWidth = elapsed > 0 ? (value.translation.width - sample.translationWidth) / CGFloat(elapsed) : 0
        } else {
            velocityWidth = 0
        }
        pillLastDragSample = nil

        if CallBubbleGestureResolver.shouldCollapse(
            translationWidth: value.translation.width,
            velocityWidth: velocityWidth
        ) {
            collapseToBubble(exitTranslation: value.translation.width)
        } else {
            withAnimation(reduceMotion ? nil : .spring(response: 0.4, dampingFraction: 0.7)) {
                pillDragOffset = 0
            }
            HapticFeedback.light()
        }
    }

    private func collapseToBubble(exitTranslation: CGFloat) {
        HapticFeedback.success()
        let exitOffset: CGFloat = exitTranslation >= 0 ? 500 : -500
        withAnimation(reduceMotion ? nil : .easeIn(duration: 0.25)) {
            pillDragOffset = exitOffset
        }
        Task { @MainActor in
            if !reduceMotion {
                _ = await cancellableSleep(for: .milliseconds(250))
            }
            // The call can end during this 250ms exit animation (user hangs
            // up immediately after swiping, remote hangs up, etc.) — guard
            // against flipping displayMode to .bubble for a call that's no
            // longer active, matching CallBubbleView's own display guard.
            guard callManager.callState.isActive else { return }
            guard mayCollapseToBubble else {
                withAnimation(CallShareCapsuleMotion.swapAnimation(reduceMotion: reduceMotion)) { pillDragOffset = 0 }
                return
            }
            callManager.displayMode = .bubble
            callManager.bubbleSizeTier = .small
            pillDragOffset = 0
        }
    }

    // MARK: - Actions

    private func expandToFullScreen() {
        HapticFeedback.medium()
        if isIncoming { postBannerReturn(pulledBy: 0) }
        // #24303 — le bandeau lui-même s'étire jusqu'au plein écran : le
        // mouvement inverse de collapseIntoPip, partagé avec la vignette.
        let band = CallFormMorph.pillForm(container: DeviceLayout.windowSize, top: topInset, height: pillHeight)
        CallPipMorph.expand(callManager, from: CallShareCapsuleMotion.window(reduceMotion: reduceMotion, from: band), reduceMotion: reduceMotion)
    }

    // MARK: - Formatting

    private var formattedDuration: String {
        callManager.formattedDuration
    }

    /// Jumelle PARLÉE de `formattedDuration`, et même règle de délégation : le
    /// pill ne réimplémente ni l'une ni l'autre.
    private var spokenDuration: String {
        callManager.spokenDuration
    }
}
