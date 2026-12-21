import SwiftUI
import MeeshySDK
import MeeshyUI

/// « Maintenir pour parler » sur la fiche d'un Proche ou d'un Sang (#16927, iso `user-profile-talkie.tsx`) : on
/// MAINTIENT, on parle, on relâche — la voix sort chez l'autre sans qu'il ait à décrocher (D-4). Sur la face Actions,
/// c'est le bloc « Talkie » de la planche `Autre-Actions` (#19433), épuré par #19732 : l'étiquette et son (i), le
/// bouton, UNE ligne. Il n'a ni fond ni enveloppe (#24075) : il se pose à même la face.
///
/// - Présent dès Proche (`ProfileCircleViewModel.offersTalkie`) : la décision se prend avant l'affichage. La passerelle
///   rejuge à chaque appui ; un refus ne fait plus disparaître la carte, il se dit sur sa ligne (`TalkieAftermath`).
/// - Pendant la parole, la voix vit en ORBE née du centre du bouton, là où le doigt appuie (#20531, `TalkieHoldOrb`),
///   bornée à la marge du bouton ; elle remplace l'anneau du décompte, et les secondes restantes s'affichent
///   par-dessus ; VoiceOver en dit quelques paliers. La voix d'un pair qui arrive y vit aussi. Et tant que JE parle,
///   le spectre de ma voix s'agrandit depuis le bouton jusqu'à tout le bloc (`TalkieSpectrumField`), au niveau réel du
///   micro ; sous « Réduire les animations », un niveau fixe.
/// - Au relâchement, « Envoyé » s'affiche un instant, avec la vibration et le son de `TalkieHoldModifier`.
/// - Un micro refusé propose « Ouvrir les réglages » ; tout autre refus laisse le bouton, qui réessaie.
struct ProfileTalkieRow: View {
    @StateObject private var sender: TalkieSender
    @StateObject private var voices: TalkieVoiceStageObserver
    let userId: String
    let displayName: String
    var tint: Color = MeeshyColors.brandPrimary
    @State private var holding = false
    @State private var shown: TalkieSettled?
    @State private var remainingSeconds: Int?
    /// Le téléphone de la personne est injoignable depuis plusieurs minutes (#20241) : le geste laisse un message vocal.
    @State private var unreachableLasting = false
    @Environment(\.openURL) private var openURL
    private var theme: ThemeManager { ThemeManager.shared }

    init(userId: String, displayName: String, tint: Color = MeeshyColors.brandPrimary) {
        _sender = StateObject(wrappedValue: TalkieSender())
        _voices = StateObject(wrappedValue: TalkieVoiceStageObserver(userId: userId))
        self.userId = userId
        self.displayName = displayName
        self.tint = tint
    }

    private var aftermath: TalkieAftermath? { shown.map { TalkieAftermath.of($0.outcome) } }

    private var delivery: TalkieDelivery { TalkieDelivery.of(lasting: unreachableLasting) }

    private var line: TalkieCardLine {
        TalkieCardLine.resolve(phase: sender.phase, waking: sender.waking, aftermath: aftermath, delivery: delivery)
    }

    var body: some View {
        card
            .padding(.bottom, MeeshySpacing.xxl)
            .adaptiveOnChange(of: sender.lastSettled) { _, settled in
                guard let settled else { return }
                shown = settled
                let said = ProfileTalkieWording.text(for: .aftermath(TalkieAftermath.of(settled.outcome)), name: displayName)
                UIAccessibility.post(notification: .announcement, argument: said)
            }
            .adaptiveOnChange(of: holding) { _, pressed in
                guard pressed else { return }
                shown = nil
            }
            .task(id: shown) { await fade(shown) }
            .task(id: sender.talkWindow) { await countDown(sender.talkWindow) }
            .modifier(PhoneUnreachableLastingReader(userId: userId, lasting: $unreachableLasting))
    }

    private var card: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyBadge(.label(ProfileTalkieWording.tag), leading: .systemImage("dot.radiowaves.left.and.right"),
                        kind: .accent, tint: tint, size: .s28)
                .frame(maxWidth: .infinity)
                .overlay(alignment: .trailing) { TalkieInfoButton(tint: tint) }
            if aftermath?.keepsHoldButton != false {
                holdButton
                    .padding(.vertical, Self.orbRoom)
            }
            Text(ProfileTalkieWording.text(for: line, name: displayName))
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .foregroundStyle(lineColor)
                .multilineTextAlignment(.center)
                .lineLimit(2)
                .fixedSize(horizontal: false, vertical: true)
                .contentTransition(.opacity)
                .accessibilityIdentifier("talkie.line")
            if aftermath?.unblock == .openSettings {
                MeeshyButton(ProfileTalkieWording.openSettings, kind: .tinted, size: .s44, tint: tint) {
                    guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                    openURL(url)
                }
                .accessibilityIdentifier("talkie.openSettings")
            }
        }
        .padding(.vertical, MeeshySpacing.sm)
        .frame(maxWidth: .infinity)
        .meeshyAnimation(.easeOut(duration: 0.2), reduced: nil, value: line)
        .background {
            TalkieSpectrumField(userId: userId, tint: tint)
                .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xxl))
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("talkie.card")
    }

    private var lineColor: Color {
        switch line {
        case .aftermath(.sent), .aftermath(.sentAtLimit), .aftermath(.sentAsVoice): tint
        case .aftermath(.refused): theme.textSecondary
        default: theme.textPrimary
        }
    }

    /// Le bouton de la planche `Autre-Actions` (`.ptt`), fait du kit : le médaillon K45 plein de 96 pt à l'accent, deux
    /// ondes qui s'échappent de son bord en continu au repos, un reflet en haut et le halo coloré qui le porte. Le micro
    /// au repos, les secondes restantes pendant la parole — l'anneau du décompte se vide autour —, la coche une fois la
    /// voix partie. Il s'enfonce sous le doigt.
    private var holdButton: some View {
        let live = holding || sender.isActive
        return MeeshyMedallion(tint: tint, fill: .solid, decor: live ? .none : .waves(count: 2), size: .s96,
                               label: ProfileTalkieWording.holdA11y(name: displayName, delivery: delivery))
            .overlay { TalkieHoldOrb(userId: userId, shows: orbShows, geometry: Self.orb, direction: orbDirection) }
            .overlay { glyph(live: live).foregroundStyle(MeeshyColors.plateauNoir) }
            .overlay {
                Circle()
                    .strokeBorder(LinearGradient(colors: [.white.opacity(MeeshyOpacity.heavy), .clear],
                                                 startPoint: .top, endPoint: .center),
                                  lineWidth: MeeshyBorder.strong)
                    .opacity(ringsVisible ? 1 : 0)
                    .allowsHitTesting(false)
            }
            .shadow(color: tint.opacity(MeeshyOpacity.strong), radius: MeeshySpacing.lg, y: MeeshySpacing.md)
            .scaleEffect(live ? Self.pressedScale : 1)
            .background { countdown(live: live) }
            .contentShape(Circle())
            .modifier(TalkieHoldModifier(sender: sender, userId: userId, pressed: $holding, delivery: delivery))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ProfileTalkieWording.holdA11y(name: displayName, delivery: delivery))
            .accessibilityValue(live ? spokenValue : "")
            .accessibilityHint(ProfileTalkieWording.holdHint)
            .accessibilityAddTraits([.isButton, .updatesFrequently])
            .accessibilityIdentifier("talkie.send")
    }

    /// Le diamètre du bouton (K45 `.s96`) et l'anneau du décompte, juste autour.
    static let diameter = CGFloat(MeeshyMedallionSize.s96.rawValue)
    static let countdownScale: CGFloat = 1.18
    /// Le bouton s'enfonce sous le doigt.
    static let pressedScale: CGFloat = 0.94
    /// La marge libre autour du bouton (`padding(.vertical, orbRoom)`) : l'orbe de la voix ne la dépasse pas, et elle
    /// suffit pour que l'orbe aille aux deux tiers du rayon (#20531).
    static let orbRoom: CGFloat = MeeshySpacing.xxxl
    static let orb = TalkieVoiceHostLaw.holdOrb(buttonSize: diameter, room: orbRoom)

    /// Une voix vers la personne ou venant d'elle : l'orbe se montre.
    private var orbShows: Bool { TalkieVoiceHostLaw.shows(userId: userId, voices: voices.voices) }

    /// Ma voix tant qu'elle part, sinon la sienne (#20579).
    private var orbDirection: TalkieVoiceDirection? { TalkieVoiceHostLaw.orbDirection(userId: userId, voices: voices.voices) }

    /// Le symbole du bouton, le même que sur l'en-tête et le bandeau (#20579).
    private var holdGlyph: TalkieHoldGlyph {
        TalkieHoldGlyph.resolve(phase: sender.phase, waking: sender.waking, aftermath: aftermath, delivery: delivery)
    }

    /// Les secondes restantes tant que la voix part ; sinon le symbole commun — « connexion » avant l'accusé, jamais
    /// l'onde du direct.
    @ViewBuilder
    private func glyph(live: Bool) -> some View {
        if live, let remainingSeconds {
            Text(remainingSeconds, format: .number)
                .font(MeeshyFont.relative(MeeshyFont.title3Size, weight: .bold))
                .monospacedDigit()
                .contentTransition(.numericText(countsDown: true))
        } else {
            Image(systemName: holdGlyph.symbol(rest: "mic.fill"))
                .font(MeeshyFont.relative(MeeshyIconSize.xl, weight: .bold))
                .contentTransition(.opacity)
        }
    }

    /// L'orbe remplace le reflet et l'anneau du décompte tant qu'elle vit.
    private var ringsVisible: Bool { TalkieVoiceHostLaw.holdRingsVisible(orbShows: orbShows) }

    @ViewBuilder
    private func countdown(live: Bool) -> some View {
        if live, ringsVisible, let window = sender.talkWindow {
            TalkieCountdownRing(window: window, diameter: Self.diameter * Self.countdownScale, tint: tint)
        }
    }

    private var spokenValue: String {
        let text = ProfileTalkieWording.text(for: line, name: displayName)
        guard let remainingSeconds else { return text }
        return "\(text), \(ProfileTalkieWording.remaining(seconds: remainingSeconds))"
    }

    /// « Envoyé » s'efface de lui-même ; un refus attend le prochain appui.
    private func fade(_ settled: TalkieSettled?) async {
        guard let settled, let delay = TalkieAftermath.of(settled.outcome).fadesAfter else { return }
        do {
            try await Task.sleep(for: .seconds(delay))
        } catch {
            return
        }
        guard shown == settled else { return }
        shown = nil
    }

    /// Les secondes restantes, relues quatre fois par seconde ; quelques paliers sont dits à VoiceOver.
    private func countDown(_ window: TalkieTalkWindow?) async {
        guard let window else {
            remainingSeconds = nil
            return
        }
        while !Task.isCancelled {
            let seconds = TalkieCountdown.seconds(window, at: Date())
            if seconds != remainingSeconds {
                remainingSeconds = seconds
                if TalkieCountdown.announces(seconds) {
                    UIAccessibility.post(notification: .announcement, argument: ProfileTalkieWording.remaining(seconds: seconds))
                }
            }
            guard seconds > 0 else { return }
            do {
                try await Task.sleep(for: .milliseconds(250))
            } catch {
                return
            }
        }
    }
}

/// L'anneau du décompte : plein à l'ouverture, vide à la limite. Sous « Réduire les animations », il avance par
/// secondes au lieu de glisser.
struct TalkieCountdownRing: View {
    let window: TalkieTalkWindow
    let diameter: CGFloat
    let tint: Color

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    var body: some View {
        let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
        TimelineView(.periodic(from: window.startedAt, by: reduce ? 1 : 1.0 / 30)) { context in
            ZStack {
                Circle()
                    .stroke(tint.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.strong)
                Circle()
                    .trim(from: 0, to: TalkieCountdown.fraction(window, at: context.date))
                    .stroke(tint, style: StrokeStyle(lineWidth: MeeshyBorder.strong, lineCap: .round))
                    .rotationEffect(.degrees(-90))
            }
            .frame(width: diameter, height: diameter)
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Les phrases du talkie émis, une clé par sens, au tutoiement du profil (sept langues dans `Localizable.xcstrings`).
/// L'explication vit derrière le (i) (`TalkieInfoWording`) ; la carte n'a qu'une ligne.
enum ProfileTalkieWording {
    static var hold: String { String(localized: "talkie.send.hold", defaultValue: "Maintenir pour parler", bundle: .main) }

    static var tag: String { String(localized: "talkie.card.tag", defaultValue: "Talkie", bundle: .main) }

    static var sent: String { String(localized: "talkie.card.sent", defaultValue: "Envoyé", bundle: .main) }

    static var sentAsVoice: String {
        String(localized: "talkie.card.sentAsVoice", defaultValue: "Parti en message vocal", bundle: .main)
    }

    static var openSettings: String {
        String(localized: "talkie.card.openSettings", defaultValue: "Ouvrir les réglages", bundle: .main)
    }

    /// « Encore 10 secondes » : la durée se dit dans la langue de l'appareil, accord compris.
    static func remaining(seconds: Int) -> String {
        let duration = MediaFormat.duration(seconds, style: .spoken)
        return String(format: String(localized: "talkie.card.remaining", defaultValue: "Encore %@", bundle: .main), duration)
    }

    /// La ligne unique de la carte.
    static func text(for line: TalkieCardLine, name: String) -> String {
        switch line {
        case .hold: hold
        case .leaveVoice: leaveVoice
        case .connecting: connecting
        case .talking: talking(name: name)
        case .waking: waking(name: name)
        case .recordingCopy: recordingCopy
        case .aftermath(.sent): sent
        case .aftermath(.sentAtLimit): notice(.limit)
        case .aftermath(.sentAsVoice): sentAsVoice
        case .aftermath(.refused(let outcome)): notice(outcome)
        }
    }

    static func holdA11y(name: String) -> String {
        String(format: String(localized: "talkie.send.hold.a11y", defaultValue: "Maintenir pour parler à %@", bundle: .main), name)
    }

    static var holdHint: String {
        String(localized: "talkie.send.hold.hint", defaultValue: "Touche deux fois et maintiens, parle, puis relâche.", bundle: .main)
    }

    /// « Laisser un message vocal » : le téléphone du destinataire est injoignable depuis plusieurs minutes (#20241).
    static var leaveVoice: String {
        String(localized: "talkie.send.leaveVoice", defaultValue: "Laisser un message vocal", bundle: .main)
    }

    static func holdA11y(name: String, delivery: TalkieDelivery) -> String {
        guard delivery == .voiceMessage else { return holdA11y(name: name) }
        return String(format: String(localized: "talkie.send.leaveVoice.a11y", defaultValue: "Laisser un message vocal à %@", bundle: .main), name)
    }

    /// Ce qu'un simple toucher rappelle : le geste, dans le mode où il est.
    static func holdReminder(_ delivery: TalkieDelivery) -> String {
        delivery == .voiceMessage ? leaveVoice : hold
    }

    static var connecting: String { String(localized: "talkie.send.connecting", defaultValue: "Connexion…", bundle: .main) }

    static func talking(name: String) -> String {
        String(format: String(localized: "talkie.send.talking", defaultValue: "Tu parles à %@…", bundle: .main), name)
    }

    static func waking(name: String) -> String {
        String(format: String(localized: "talkie.send.waking", defaultValue: "Réveil de %@…", bundle: .main), name)
    }

    static var recordingCopy: String {
        String(localized: "talkie.send.recordingCopy", defaultValue: "Enregistrement du message vocal…", bundle: .main)
    }

    /// Une issue qui n'est pas une erreur : le repli fait partir la voix en message vocal (#17141), et la limite arrête
    /// une voix qui est PARTIE (#20579).
    static func isInformation(_ outcome: TalkieSendOutcome) -> Bool {
        outcome == .voice || outcome == .limit
    }

    /// Ce que dit le bandeau de l'en-tête et du bandeau reçu une fois la voix close — la même phrase que la ligne de la
    /// carte (#20579) : le repli s'est annoncé quand il a COMMENCÉ (`TalkieLiveNotice`), sa fin dit « Parti en message
    /// vocal », comme un message vocal choisi.
    static func settledText(_ outcome: TalkieSendOutcome) -> String {
        outcome == .voice ? sentAsVoice : notice(outcome)
    }

    /// Dit l'issue : une information neutre pour le repli et la limite, une erreur pour le reste.
    @MainActor
    static func present(_ outcome: TalkieSendOutcome, toasts: FeedbackToastManager = .shared) {
        guard isInformation(outcome) else {
            toasts.showError(settledText(outcome))
            return
        }
        toasts.show(settledText(outcome), type: .info)
    }

    static func notice(_ outcome: TalkieSendOutcome) -> String {
        switch outcome {
        case .voice:
            String(localized: "talkie.header.announce.recorded", defaultValue: "Le talkie ne passe pas : ta voix part en message vocal", bundle: .main)
        case .notAllowed:
            String(localized: "talkie.send.notClose", defaultValue: "Le talkie ne s’ouvre qu’entre proches.", bundle: .main)
        case .e2ee:
            String(localized: "talkie.send.e2ee", defaultValue: "Pas de talkie dans une conversation chiffrée : il ne l’est pas de bout en bout.", bundle: .main)
        case .rateLimited:
            String(localized: "talkie.send.rateLimited", defaultValue: "Trop de prises de parole : réessaie dans un instant.", bundle: .main)
        case .offline:
            String(localized: "talkie.send.offline", defaultValue: "Hors ligne : le talkie n’a pas pu partir.", bundle: .main)
        case .failed:
            String(localized: "talkie.send.failed", defaultValue: "Le talkie n’a pas pu partir.", bundle: .main)
        case .micDenied:
            String(localized: "talkie.send.micDenied", defaultValue: "Autorise le micro pour parler en talkie.", bundle: .main)
        case .limit:
            String(format: String(localized: "talkie.send.limit", defaultValue: "%lld secondes au plus : ta voix est partie.", bundle: .main),
                   Int(TalkieContract.maxDuration))
        }
    }
}
