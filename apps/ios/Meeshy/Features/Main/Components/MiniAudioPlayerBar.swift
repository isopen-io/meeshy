import SwiftUI
import MeeshySDK
import MeeshyUI

/// Habillage du mini-lecteur : **aplat indigo, angles droits, pleine largeur**.
///
/// Le bandeau ne flotte pas — il occupe une bande du `VStack` de compression de
/// `RootView`, au même titre que la bannière d'appel. Un aplat de marque opaque
/// dit exactement cela ; la capsule Liquid Glass qu'il portait jusqu'au
/// 2026-08-13 promettait au contraire un objet flottant, et empruntait sa
/// couleur au contenu qui défilait derrière.
///
/// Le fond étant désormais un indigo soutenu dans les DEUX thèmes, les contenus
/// ne peuvent plus s'en remettre à `.primary`/`.secondary` : ils vireraient au
/// noir en thème clair. Les deux tokens ci-dessous sont donc la seule source de
/// couleur de texte et d'icône de la barre.
enum MiniAudioPlayerBarStyle {
    /// Lu depuis `TopChromeTint` (#6579) : la bande du haut et cette barre se
    /// TOUCHENT, et un joint continu se prouve par un producteur unique, pas par
    /// deux constantes qu'on jure égales. `TopChromeTint.audio.bandColor` reste
    /// `MeeshyColors.indigo600`, ce que `test_barStyle_paintsAnOpaqueIndigo`
    /// continue de tenir.
    static var background: Color { TopChromeTint.audio.bandColor }
    static var primaryForeground: Color { .white }
    static var secondaryForeground: Color { Color.white.opacity(0.72) }
}

/// **L'avancement du mini-lecteur est l'anneau du kit autour de lecture / pause**
/// (#21526, #21831) : le même contrôle que la bulle (`AudioPlayerPlayControl`),
/// au plus petit disque du kit, dans le cadre de 44 pt. Son pourcentage s'y lit
/// comme une valeur : le mini-lecteur n'a pas encore de plein écran à ouvrir.
enum MiniAudioPlayerProgressRule {
    /// Le diamètre du disque, dans le cadre de toucher de 44 pt.
    static let ringDiameter: CGFloat = CGFloat(MeeshyGlassButtonSize.s32.diameter)

    /// La progression que la feuille compare : celle de la recette commune,
    /// bornée et arrondie au pas. Le tic du moteur (20 Hz) ne redessine
    /// l'anneau qu'au franchissement d'un pas.
    static func quantized(_ progress: Double) -> Double {
        AudioProgressRingRecipe.quantized(progress)
    }

    /// La valeur dite : le pourcentage de la loi commune (arrondi, comme l'anneau).
    static func spokenValue(_ progress: Double, locale: Locale = .current) -> String {
        AudioWaveformChipLaw.spokenPercent(fraction: progress, locale: locale)
    }

    /// Le décompte « −m:ss » à côté du titre : là où la forme de l'audio le porte (fichier son, talkie), par la loi
    /// des formes (#21694), jamais redécidée ici.
    static func showsRemainingClock(audioKind: AudioKind?) -> Bool {
        AudioKindPresentation.Ornaments.of(AudioKindPresentation.track(for: audioKind)).showsRemainingClock
    }
}

/// Lecture / pause du mini-lecteur : l'atome du kit, à l'identique de la bulle. Une feuille : elle ne se
/// redessine qu'au changement d'état ou au franchissement d'un pas.
struct MiniAudioPlayerPlayGlyph: View, Equatable {
    let isPlaying: Bool
    let progress: Double
    var onPlay: () -> Void = {}

    static func == (lhs: MiniAudioPlayerPlayGlyph, rhs: MiniAudioPlayerPlayGlyph) -> Bool {
        lhs.isPlaying == rhs.isPlaying && lhs.progress == rhs.progress
    }

    var body: some View {
        AudioPlayerPlayControl(
            availability: .ready,
            isCompact: true,
            isDark: true,
            accent: MiniAudioPlayerBarStyle.primaryForeground,
            isPlaying: isPlaying,
            isLoading: false,
            fileSize: 0,
            playbackFraction: progress,
            isLive: true,
            percent: AudioWaveformChipLaw.percentage(progress),
            onPlay: onPlay,
            onDownload: nil,
            onOpenFullscreen: nil,
            belowClearance: MiniAudioPlayerProgressRule.percentClearance,
            size: .s32
        )
    }
}

extension MiniAudioPlayerProgressRule {
    /// La marge sous le disque dans laquelle le pourcentage se pose : le reste du
    /// cadre de 44 pt puis le pied du bandeau. La barre ne grandit pas.
    static let percentClearance: CGFloat = (44 - ringDiameter) / 2 + MeeshySpacing.smPlus
}

/// Mini-player flottant qui suit le `ConversationAudioCoordinator.shared`.
///
/// Visibilité contrôlée par `coordinator.activeContext`. Pendant 5s après la fin de
/// queue (`activeContext` → nil), conserve une copie du contexte (`graceContext`).
///
/// Ce que la barre doit afficher (`displayedContext`) ne passe à l'écran
/// (`presentedContext`) que sous le mouvement des barres du haut (#9048) : elle descend
/// du haut en arrivant, et remonte hors de l'écran en partant, le contenu de l'app la
/// suivant dans la même transaction.
///
/// Pure orchestration UX produit — kept app-side per SDK purity rule.
///
/// Habillage : aplat indigo bord à bord, angles droits — voir
/// `MiniAudioPlayerBarStyle`.
struct MiniAudioPlayerBar: View {
    /// Named magic numbers for the mini-player's grace-fade lifecycle.
    private enum Constants {
        /// Window during which the bar keeps showing the last-played context
        /// after the queue runs out, before it slides away.
        static let graceDurationSeconds: TimeInterval = 5.0
        static let graceDurationNanos: UInt64 = UInt64(graceDurationSeconds * 1_000_000_000)
    }

    @ObservedObject private var coordinator: ConversationAudioCoordinator
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var graceContext: ActiveAudioContext?
    @State private var graceTask: Task<Void, Never>?
    @State private var lastObservedContext: ActiveAudioContext?
    /// Ce qui est À L'ÉCRAN : `displayedContext`, rejoint sous le ressort des barres du
    /// haut (#9048). Une animation posée sur la barre seule n'anime ni sa sortie (mesuré :
    /// barre et bande partaient en une image) ni le contenu qu'elle libère — seul un
    /// changement d'état fait sous `withAnimation` emporte les deux.
    @State private var presentedContext: ActiveAudioContext?

    /// `true` quand aucune barre d'appel n'est au-dessus : en partant, la barre sort alors
    /// par le haut de l'écran ; sinon elle se range sous la barre d'appel.
    private let isLastBar: Bool
    /// L'encart haut, mesuré par la pile qui l'empile (`TopChromeInsetKey`).
    private let topInset: CGFloat

    private let onTapBody: () -> Void
    private let routerForTesting: ((String) -> Void)?
    /// When non-nil and the returned conversation id matches the
    /// currently-playing audio's `conversationId`, the mini-player hides
    /// itself. The bubble in the active conversation already exposes the
    /// same controls, so overlapping the bar on top is redundant. Read as
    /// a closure (not a value) so callers can wire the live `Router.path`
    /// without forcing the parent to observe the coordinator at 20 Hz —
    /// the closure is re-invoked on each body eval, which already runs
    /// when `coordinator.activeContext` changes.
    private let currentConversationId: () -> String?
    /// Remonte ce que la barre AFFICHE — pas ce que le coordinateur joue (#6579).
    ///
    /// La bande du haut (`TopChromeBand`) doit se peindre exactement quand cette
    /// barre occupe le sommet. Or la barre se MASQUE à l'intérieur de la
    /// conversation qui joue, et se MAINTIENT 5 s après la fin de la file
    /// (`graceContext`) : deux règles que seule elle connaît. Elle les remonte
    /// donc, plutôt que de laisser son hôte les réécrire — et l'hôte évite ainsi
    /// d'observer un coordinateur qui publie à ~20 Hz.
    private let onDisplayedContextChange: (ActiveAudioContext?) -> Void

    init(coordinatorForTesting: ConversationAudioCoordinator? = nil,
         onTapBody: @escaping () -> Void = {},
         currentConversationId: @escaping () -> String? = { nil },
         onDisplayedContextChange: @escaping (ActiveAudioContext?) -> Void = { _ in },
         isLastBar: Bool = true,
         topInset: CGFloat = 0,
         routerForTesting: ((String) -> Void)? = nil) {
        self._coordinator = ObservedObject(
            wrappedValue: coordinatorForTesting ?? .shared
        )
        self.onTapBody = onTapBody
        self.currentConversationId = currentConversationId
        self.onDisplayedContextChange = onDisplayedContextChange
        self.isLastBar = isLastBar
        self.topInset = topInset
        self.routerForTesting = routerForTesting
    }

    var shouldDisplayForTesting: Bool {
        displayedContext != nil
    }

    var shouldDisplayDuringGraceForTesting: Bool {
        displayedContext != nil || graceContext != nil
    }

    var displayedContextForTesting: ActiveAudioContext? {
        displayedContext
    }

    /// `true` when the user is currently inside the same conversation
    /// driving the playback. The mini-player MUST hide in this case — the
    /// audio bubble in the conversation is the single source of UI truth.
    private var isInsidePlayingConversation: Bool {
        // Use the grace context as a fallback when the queue just finished
        // (`activeContext` → nil during the ~5s grace window). Otherwise the bar
        // fades in INSIDE the source conversation during the grace window,
        // overlapping the in-conversation audio bubble it must defer to.
        guard let active = coordinator.activeContext ?? graceContext,
              let currentId = currentConversationId() else { return false }
        return active.conversationId == currentId
    }

    private var displayedContext: ActiveAudioContext? {
        if isInsidePlayingConversation { return nil }
        return coordinator.activeContext ?? graceContext
    }

    var body: some View {
        VStack(spacing: 0) {
            // L'ANCRE, de hauteur nulle (#9048) : un conteneur sans enfant n'installe aucun de
            // ses modificateurs — ni `onAppear` ni `onChange`. Barre masquée, la barre doit
            // pourtant suivre son contexte pour savoir QUAND entrer.
            Color.clear.frame(height: 0)
            if let context = presentedContext {
                content(for: context)
                    .transition(TopChromeBarMotion.transition(isLastBar: isLastBar, reduceMotion: reduceMotion, safeAreaTop: topInset))
            }
        }
        .zIndex(TopChromeBarMotion.layer(isLastBar: isLastBar, isCall: false))
        // Chaque entrée de `displayedContext` — le coordinateur, la conversation courante, la
        // fermeture, la fin de la grâce — appelle `present` après avoir posé son état. Jamais un
        // `onChange` sur `displayedContext` lui-même : à la fin d'une file, il verrait `nil`
        // AVANT que la grâce ne soit posée, et ferait partir une barre qui doit rester.
        .adaptiveOnChange(of: coordinator.activeContext) { _, newValue in
            handleContextChange(newValue)
            present(displayedContext)
        }
        .adaptiveOnChange(of: currentConversationId()) { _, _ in
            present(displayedContext)
        }
        // Une fermeture pendant la grâce d'une file épuisée (#8983) : `activeContext` y vaut déjà
        // `nil`, donc seul ce passage à `.fermee` dit à la barre de partir — grâce comprise.
        .adaptiveOnChange(of: coordinator.derniereFin) { _, fin in
            guard fin == .fermee else { return }
            graceTask?.cancel()
            graceTask = nil
            graceContext = nil
            present(displayedContext)
        }
        .onAppear {
            lastObservedContext = coordinator.activeContext
            presentedContext = displayedContext
            onDisplayedContextChange(presentedContext)
        }
    }

    /// Fait rejoindre l'écran à ce que la barre doit afficher, sous le ressort des barres du
    /// haut, et remonte la valeur AFFICHÉE à l'hôte, qui peint la bande en conséquence (#6579).
    /// Les deux dans la MÊME transaction : la bande part et arrive avec sa barre.
    private func present(_ target: ActiveAudioContext?) {
        guard target != presentedContext else { return }
        withAnimation(TopChromeBarMotion.animation(reduceMotion: reduceMotion)) {
            presentedContext = target
            onDisplayedContextChange(target)
        }
    }

    private func handleContextChange(_ newValue: ActiveAudioContext?) {
        if newValue == nil {
            graceTask?.cancel()
            graceTask = nil
            // La croix ferme sur le champ (#8983) : seule une file épuisée garde la barre. Et
            // seulement une barre À L'ÉCRAN : masquée dans la conversation qui joue, il n'y a
            // rien à garder.
            guard coordinator.derniereFin == .epuisee, presentedContext != nil else {
                graceContext = nil
                lastObservedContext = nil
                return
            }
            graceContext = lastObservedContext
            graceTask = Task { @MainActor in
                guard await cancellableSleep(for: .nanoseconds(Constants.graceDurationNanos)), !Task.isCancelled else { return }
                graceContext = nil
                present(displayedContext)
            }
        } else {
            graceContext = nil
            graceTask?.cancel()
            graceTask = nil
        }
        lastObservedContext = newValue
    }

    @ViewBuilder
    private func content(for context: ActiveAudioContext) -> some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            // Now-playing cluster (avatar + track meta + progress). Tapping it
            // opens the source conversation — so VoiceOver exposes it as a single
            // button rather than as disconnected monogram / name / percent
            // fragments, and the whole-card tap action stays reachable non-visually.
            HStack(spacing: MeeshySpacing.smPlus) {
                // Visage de l'expéditeur : sa photo, sinon ses initiales —
                // jamais les deux. L'accent est celui de la personne (et non
                // un indigo qui se fondrait dans le fond de la barre) ; le
                // liseré blanc translucide détache le cercle du fond.
                CachedAvatarImage(
                    urlString: context.senderAvatarURL,
                    name: context.senderName,
                    size: 36,
                    accentColor: DynamicColorGenerator.colorForName(context.senderName)
                )
                .overlay(Circle().strokeBorder(Color.white.opacity(0.22), lineWidth: 1))

                MiniAudioTrackLines(lines: context.displayLines, isFileTitle: context.title != nil)

                if MiniAudioPlayerProgressRule.showsRemainingClock(audioKind: context.audioKind) {
                    AudioRemainingClock(total: coordinator.duration, elapsed: coordinator.currentTime,
                                        isCompact: true, isDark: true)
                        .equatable()
                }
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(Self.nowPlayingAccessibilityLabel(for: context))
            .accessibilityValue(progressAccessibilityValue)
            .accessibilityHint(openConversationAccessibilityHint)
            .accessibilityAddTraits(.isButton)
            .accessibilityAddTraits(coordinator.isPlaying ? .updatesFrequently : [])
            .accessibilityAction { openConversation(for: context) }

            Spacer(minLength: 4)

            // Transport controls. `.buttonStyle(.plain)` adds no padding of its
            // own, so each label's frame IS its tappable region — hence the
            // 44×44 floor (Apple HIG), matching the floating call pill this bar
            // mirrors. The glyphs stay font-sized; only the hit area grew.
            //
            // spacing: 0 because the 44 pt boxes already separate the glyphs: a
            // ~14 pt symbol centred in 44 pt leaves ~15 pt each side, so the gap
            // reads as it did with the old 10 pt spacing around smaller frames.
            // Keeping both would cost the single-line, truncating track title
            // another 20 pt of width for no visual gain.
            HStack(spacing: 0) {
                MiniAudioPlayerPlayGlyph(isPlaying: coordinator.isPlaying, progress: shownProgress,
                                         onPlay: { coordinator.togglePlayPause() })
                    .equatable()
                    .frame(width: 44, height: 44)

                Button(action: { coordinator.playNext() }) {
                    Image(systemName: "forward.fill")
                        .font(.footnote.weight(.semibold))
                        .foregroundColor(MiniAudioPlayerBarStyle.secondaryForeground)
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "mini_player.next", defaultValue: "Suivant", bundle: .main))

                Button(action: { coordinator.close() }) {
                    Image(systemName: "xmark")
                        .font(.caption.weight(.bold))
                        .foregroundColor(MiniAudioPlayerBarStyle.secondaryForeground)
                        .frame(width: 44, height: 44)
                        // Tout le cadre se touche (#8983) : sa partie transparente tombait sur
                        // le corps de la barre, qui ouvre la conversation au lieu de fermer.
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(String(localized: "mini_player.close", defaultValue: "Fermer le lecteur", bundle: .main))
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.vertical, MeeshySpacing.smPlus)
        // Les 6 pt de respiration sont ABSORBÉS par le bandeau (#6579) : posés
        // APRÈS `.background`, ils laissaient une couture de 6 pt non teintés
        // entre la bande du haut et l'aplat de la barre. Posés avant, ils sont
        // peints de la même couleur — la respiration reste, la couture non.
        .padding(.top, MeeshySpacing.xsPlus)
        // Bandeau INDIGO PLEIN, à angles droits, pleine largeur. La capsule glass d'avant flottait au-dessus du contenu
        // et empruntait sa couleur au fond : à ce point de montage — le bloc
        // vit DANS le VStack de compression de `RootView`, il pousse l'écran
        // vers le bas au lieu de le recouvrir — une pastille flottante ment
        // sur ce qu'elle est. Un aplat de marque, bord à bord, se lit comme la
        // bande d'état qu'il est réellement.
        .frame(maxWidth: .infinity)
        // Petit espace vertical (le `.padding(.top, 6)` ci-dessus) : que ce bloc
        // soit le tout premier élément du VStack de compression (pas d'appel
        // actif — respire depuis la bande du haut) ou qu'il suive
        // `FloatingCallPillView` (appel actif — respire depuis la bannière
        // pleine largeur), il ne doit jamais coller au bord. Vit DANS
        // `content(for:)`, jamais sur le composant entier au point de montage,
        // pour ne créer aucune empreinte quand `displayedContext == nil`
        // (cf. doc du VStack dans CallPresentationLayer.swift).
        // `ignoresSafeAreaEdges: []` — EXPLICITE, parce que le défaut de
        // `.background(_:)` est `.all` (#6579). Une barre adjacente à l'encart
        // système y étend donc son fond SANS que rien ne le dise, ce qui redonne
        // à CHAQUE barre une seconde propriété de la bande — exactement le
        // défaut que ce lot ferme. Mesuré au pixel : avec le défaut implicite,
        // la bande neutralisée à `.opacity(0)` laissait l'encart peint quand
        // même, et le témoin de rendu restait vert. La barre ne peint QUE sa
        // propre hauteur ; l'encart appartient à `TopChromeBand`, et à lui seul.
        .background(MiniAudioPlayerBarStyle.background, ignoresSafeAreaEdges: [])
        .contentShape(Rectangle())
        .onTapGesture { openConversation(for: context) }
    }

    /// Opens the conversation driving the active audio. Wired to BOTH the
    /// whole-card tap gesture and the VoiceOver activation of the now-playing
    /// cluster, so the sighted and non-visual paths share one implementation.
    private func openConversation(for context: ActiveAudioContext) {
        if let router = routerForTesting {
            router(context.conversationId)
        } else {
            onTapBody()
        }
    }

    /// Ce que VoiceOver dit de la piste : ce que la barre MONTRE, le titre d'un fichier son compris (#21694).
    static func nowPlayingAccessibilityLabel(for context: ActiveAudioContext) -> String {
        guard let title = context.title else {
            return String(
                localized: "mini_player.a11y.now-playing",
                defaultValue: "Lecture audio de \(context.senderName), \(context.conversationName)",
                bundle: .main
            )
        }
        return String(
            localized: "mini_player.a11y.now-playing.file",
            defaultValue: "Lecture de \(title), envoyé par \(context.senderName), \(context.conversationName)",
            bundle: .main
        )
    }

    /// L'avancement que la barre MONTRE et DIT : la même projection quantifiée
    /// nourrit l'anneau et la valeur lue par VoiceOver, qui ne peuvent pas diverger.
    private var shownProgress: Double {
        MiniAudioPlayerProgressRule.quantized(coordinator.progress)
    }

    private var progressAccessibilityValue: String {
        MiniAudioPlayerProgressRule.spokenValue(shownProgress)
    }

    private var openConversationAccessibilityHint: String {
        String(
            localized: "mini_player.a11y.open-hint",
            defaultValue: "Ouvrir la conversation",
            bundle: .main
        )
    }

    // MARK: - Test helpers
    func simulateTapPlayPauseForTesting() { coordinator.togglePlayPause() }
    func simulateTapNextForTesting() { coordinator.playNext() }
    func simulateTapCloseForTesting() { coordinator.close() }
    func simulateTapBodyForTesting() {
        guard let context = displayedContext else { return }
        openConversation(for: context)
    }
}

/// Les deux lignes du mini-lecteur (#21694) : un fichier son par son TITRE, tronqué au milieu pour garder son
/// extension, puis son expéditeur ; tout autre audio par son expéditeur, puis sa conversation.
private struct MiniAudioTrackLines: View {
    let lines: (primary: String, secondary: String)
    let isFileTitle: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text(lines.primary)
                .font(.subheadline.weight(.semibold))
                .foregroundColor(MiniAudioPlayerBarStyle.primaryForeground)
                .lineLimit(1)
                .truncationMode(isFileTitle ? .middle : .tail)
            Text(lines.secondary)
                .font(.caption2)
                .foregroundColor(MiniAudioPlayerBarStyle.secondaryForeground)
                .lineLimit(1)
        }
    }
}
