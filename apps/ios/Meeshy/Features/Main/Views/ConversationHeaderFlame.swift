import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - La mémoire de l'en-tête, par conversation (#9031)

/// Ce que l'en-tête d'une conversation retient d'une ouverture à l'autre, SUR
/// L'APPAREIL : l'en-tête déplié, et la flamme du jour que le lecteur a touchée
/// pour la faire disparaître. Deux ensembles d'identifiants de conversation —
/// seules les conversations dépliées ou à flamme masquée y figurent.
protocol ConversationHeaderMemoryProviding: AnyObject {
    func isExpanded(_ conversationId: String) -> Bool
    func setExpanded(_ expanded: Bool, for conversationId: String)
    func isFlameDismissed(_ conversationId: String) -> Bool
    func setFlameDismissed(_ dismissed: Bool, for conversationId: String)
}

final class ConversationHeaderMemory: ConversationHeaderMemoryProviding {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double libération au
    // démontage (abrt « pointer being freed was not allocated », #9046).
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = ConversationHeaderMemory()

    static let expandedKey = "meeshy.conversationHeader.expanded"
    static let flameDismissedKey = "meeshy.conversationHeader.flameDismissed"

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    func isExpanded(_ conversationId: String) -> Bool {
        ids(Self.expandedKey).contains(conversationId)
    }

    func setExpanded(_ expanded: Bool, for conversationId: String) {
        write(expanded, conversationId, Self.expandedKey)
    }

    func isFlameDismissed(_ conversationId: String) -> Bool {
        ids(Self.flameDismissedKey).contains(conversationId)
    }

    func setFlameDismissed(_ dismissed: Bool, for conversationId: String) {
        write(dismissed, conversationId, Self.flameDismissedKey)
    }

    private func ids(_ key: String) -> Set<String> {
        Set(defaults.stringArray(forKey: key) ?? [])
    }

    private func write(_ isMember: Bool, _ conversationId: String, _ key: String) {
        guard !conversationId.isEmpty else { return }
        let current = ids(key)
        let next = isMember ? current.union([conversationId]) : current.subtracting([conversationId])
        guard next != current else { return }
        defaults.set(next.sorted(), forKey: key)
    }
}

// MARK: - Ce que l'en-tête montre de la flamme (#9031)

/// Loi PURE : la flamme du jour vit sous l'avatar de l'en-tête REPLIÉ, tant
/// qu'une série court dans la conversation et que le lecteur ne l'a pas
/// touchée. Déplier l'en-tête la ramène : le masquage tombe dès le dépliement,
/// et la flamme reparaît au repli.
nonisolated enum HeaderFlameVisibility {
    static func isShown(headerExpanded: Bool, dismissed: Bool, hasEngagement: Bool) -> Bool {
        !headerExpanded && !dismissed && hasEngagement
    }

    static func dismissed(afterHeaderExpanded expanded: Bool, wasDismissed: Bool) -> Bool {
        expanded ? false : wasDismissed
    }

    /// Sans série EN COURS, la conversation ne montre ni flamme ni points (#9044).
    static func hasRunningStreak(_ snapshot: ConversationEngagementSnapshot?) -> Bool {
        (snapshot?.streakDays ?? 0) > 0
    }
}

// MARK: - Ce que la flamme occupe sous la bande (#25194)

/// **La flamme pend SOUS l'avatar replié, donc sous la bande mesurée** : la bande ne la compte pas, et le panneau
/// d'ajout, qui monte la zone jusqu'au bas déclaré de l'en-tête, la recouvrait. La flamme publie le bas qu'elle
/// atteint dans l'espace de la bande (`space`) ; l'en-tête déclare à la barre le plus bas des deux.
nonisolated enum HeaderFlameHanging {
    static let space = "conversation.header.band"
    static let gapUnderAvatar: CGFloat = 4

    /// Le bas atteint par la flamme, sous l'avatar de `gapUnderAvatar` ; 0 sans flamme.
    static func bottom(avatarBottom: CGFloat, flameHeight: CGFloat?) -> CGFloat {
        guard let flameHeight else { return 0 }
        return avatarBottom + gapUnderAvatar + flameHeight
    }

    /// Ce que la flamme peut dépasser du cercle, de chaque côté : le bord de l'écran est juste derrière.
    static let overhang: CGFloat = 16

    /// La marge posée du côté du bord : elle décale de sa moitié une flamme trop large, sous l'avatar qui la centre (#26174).
    static func trailingInset(flameWidth: CGFloat, avatarDiameter: CGFloat) -> CGFloat {
        max(0, flameWidth - avatarDiameter - 2 * overhang)
    }
}

/// Le bas le plus bas qu'une décoration de l'en-tête atteint dans l'espace de la bande.
struct HeaderHangingBottomKey: PreferenceKey {
    static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

// MARK: - La lueur qui allume la flamme (#9031, #9044)

/// Loi PURE de l'effet, phase `0 → 1` :
/// 1. la flamme s'assombrit pendant qu'une lueur part de sous l'avatar, en fait
///    le tour et revient s'éteindre dans la flamme ;
/// 2. à son arrivée la flamme S'ALLUME : elle grossit en vacillant et des
///    mèches montent d'elle ;
/// 3. une fois la flamme prise (`valueRelease`), le compte du jour monte.
/// La flamme ne quitte jamais sa place.
///
/// Tout se rend en TRANSFORMATIONS et en OPACITÉ (aucune mise en page) : le
/// rejeu à chaque envoi ne coûte que la composition.
nonisolated enum HeaderFlameOrbit {
    /// Fin du tour de la lueur : la flamme s'allume.
    static let orbitShare: CGFloat = 0.45
    /// Fin de l'embrasement.
    static let ignitionEnd: CGFloat = 0.8
    /// L'instant où le compte du jour prend sa nouvelle valeur.
    static let valueRelease: CGFloat = 0.82
    static let peakScale: CGFloat = 1.6
    /// Longueur maximale de la traîne, en fraction du cercle.
    static let maxGlowLength: CGFloat = 0.32
    static let duration: Double = 2.0
    static let tongueCount = 3

    /// Le vacillement d'une flamme qui brûle : étirement vertical et inclinaison.
    struct Burn: Equatable {
        let scaleY: CGFloat
        let degrees: Double

        static let still = Burn(scaleY: 1, degrees: 0)
    }

    /// Une mèche : sa montée (`0 → 1`) et son opacité.
    struct Tongue: Equatable {
        let rise: CGFloat
        let opacity: Double
    }

    /// La tête de la lueur : sous l'avatar (90°) au départ, un tour complet, et
    /// de retour sous l'avatar — sur la flamme — à l'arrivée.
    static func glowHead(at progress: CGFloat) -> Angle {
        let turn = min(clamped(progress) / orbitShare, 1)
        let eased = turn * turn * (3 - 2 * turn)
        return .degrees(90 + Double(eased) * 360)
    }

    /// La traîne naît de rien, s'étire à mi-tour, et rentre dans la flamme.
    static func glowLength(at progress: CGFloat) -> CGFloat {
        let phase = clamped(progress)
        guard phase < orbitShare else { return 0 }
        return maxGlowLength * sin(phase / orbitShare * .pi)
    }

    static func glowOpacity(at progress: CGFloat) -> Double {
        let phase = clamped(progress)
        guard phase < orbitShare else { return 0 }
        return min(1, Double(sin(phase / orbitShare * .pi)) * 3)
    }

    /// La flamme baisse dès que la lueur part, et se rallume à son arrivée.
    static func flameOpacity(at progress: CGFloat) -> Double {
        let phase = clamped(progress)
        guard phase < orbitShare else { return 1 }
        let dim = min(phase / orbitShare / 0.3, 1)
        return 1 - 0.65 * Double(dim * dim * (3 - 2 * dim))
    }

    static func flameScale(at progress: CGFloat) -> CGFloat {
        guard let burning = ignition(at: progress) else { return 1 }
        return 1 + (peakScale - 1) * sin(burning * .pi)
    }

    static func burn(at progress: CGFloat) -> Burn {
        guard let burning = ignition(at: progress) else { return .still }
        let envelope = sin(burning * .pi)
        return Burn(scaleY: 1 + 0.18 * sin(burning * 7 * .pi) * envelope,
                    degrees: Double(6 * sin(burning * 9 * .pi) * envelope))
    }

    static func tongue(_ index: Int, at progress: CGFloat) -> Tongue {
        let start = orbitShare + CGFloat(index) * 0.07
        let local = (clamped(progress) - start) / 0.22
        guard local > 0, local < 1 else { return Tongue(rise: 0, opacity: 0) }
        return Tongue(rise: local, opacity: Double(sin(local * .pi)))
    }

    /// La part de l'embrasement écoulée (`0 → 1`), `nil` hors de l'embrasement.
    private static func ignition(at progress: CGFloat) -> CGFloat? {
        let phase = clamped(progress)
        guard phase > orbitShare, phase < ignitionEnd else { return nil }
        return (phase - orbitShare) / (ignitionEnd - orbitShare)
    }

    private static func clamped(_ value: CGFloat) -> CGFloat {
        min(max(value, 0), 1)
    }
}

// MARK: - Le rejeu à chaque envoi (#9031)

/// Le signal d'un message qui PART, posé au seul point de passage de tous les
/// envois (`ConversationViewModel.sendMessage`, après la garde d'éligibilité) :
/// texte, médias, autocollants, lieux. La flamme de la conversation concernée
/// rejoue son effet.
enum HeaderFlameReplay {
    static let sent = PassthroughSubject<String, Never>()

    static func messageSent(in conversationId: String) {
        sent.send(conversationId)
    }
}

// MARK: - La flamme et sa lueur, posées sur l'avatar replié (#9031, #9044)

private struct HeaderFlameGlow: View, Animatable {
    var phase: CGFloat
    let diameter: CGFloat
    let reduceMotion: Bool

    var animatableData: CGFloat {
        get { phase }
        set { phase = newValue }
    }

    var body: some View {
        let length = reduceMotion ? 1 : HeaderFlameOrbit.glowLength(at: phase)
        let span = Angle.degrees(Double(length) * 360)
        Circle()
            .trim(from: 0, to: length)
            .stroke(
                AngularGradient(colors: [.clear, MeeshyColors.warning, MeeshyColors.error, .yellow],
                                center: .center, startAngle: .zero, endAngle: span),
                style: StrokeStyle(lineWidth: 3, lineCap: .round)
            )
            .frame(width: diameter, height: diameter)
            .shadow(color: MeeshyColors.error.opacity(0.6), radius: 4)
            .rotationEffect(reduceMotion ? .zero : HeaderFlameOrbit.glowHead(at: phase) - span)
            .opacity(reduceMotion ? Double(sin(min(max(phase, 0), 1) * .pi)) : HeaderFlameOrbit.glowOpacity(at: phase))
            .allowsHitTesting(false)
            .accessibilityHidden(true)
    }
}

/// La flamme seule, sans capsule : elle baisse pendant le tour de la lueur,
/// puis s'allume — grossit en vacillant, des mèches montent d'elle.
private struct HeaderFlameBurner: View, Animatable {
    var phase: CGFloat
    let animates: Bool

    var animatableData: CGFloat {
        get { phase }
        set { phase = newValue }
    }

    private static let tongueOffsets: [CGFloat] = [-3, 3, 0]

    var body: some View {
        let progress = animates ? phase : 1
        let burn = HeaderFlameOrbit.burn(at: progress)
        let scale = HeaderFlameOrbit.flameScale(at: progress)
        flame(size: MeeshyIconSize.xs)
            .overlay(alignment: .top) {
                ZStack {
                    ForEach(0..<HeaderFlameOrbit.tongueCount, id: \.self) { index in
                        let tongue = HeaderFlameOrbit.tongue(index, at: progress)
                        flame(size: MeeshyIconSize.xs)
                            .scaleEffect(0.38 * (1 - 0.4 * tongue.rise), anchor: .bottom)
                            .offset(x: Self.tongueOffsets[index % Self.tongueOffsets.count],
                                    y: -6 - tongue.rise * 10)
                            .opacity(tongue.opacity)
                    }
                }
            }
            .scaleEffect(x: scale, y: scale * burn.scaleY, anchor: .bottom)
            .rotationEffect(.degrees(burn.degrees), anchor: .bottom)
            .opacity(animates ? HeaderFlameOrbit.flameOpacity(at: progress) : 1)
            .shadow(color: MeeshyColors.error.opacity(scale > 1 ? 0.7 : 0), radius: 4)
            .accessibilityHidden(true)
    }

    private func flame(size: CGFloat) -> some View {
        Image(systemName: "flame.fill")
            .font(MeeshyFont.relative(size, weight: .bold))
            .foregroundStyle(
                LinearGradient(colors: [.yellow, MeeshyColors.warning, MeeshyColors.error],
                               startPoint: .top, endPoint: .bottom)
            )
    }
}

/// La flamme du jour, immobile : le même dégradé que celle qui brûle sous
/// l'avatar, pour la pastille de l'en-tête déplié (#9044).
struct HeaderFlameGlyph: View, Equatable {
    var size: CGFloat = MeeshyIconSize.xs

    var body: some View {
        Image(systemName: "flame.fill")
            .font(MeeshyFont.relative(size, weight: .bold))
            .foregroundStyle(
                LinearGradient(colors: [.yellow, MeeshyColors.warning, MeeshyColors.error],
                               startPoint: .top, endPoint: .bottom)
            )
            .accessibilityHidden(true)
    }
}

/// Le compte du jour, sans fond : chiffres ROUGES cerclés de 1 pt blanc, en
/// clair comme en sombre.
/// Feuille `Equatable` ; le chiffre défile vers sa nouvelle valeur.
struct HeaderFlameCount: View, Equatable {
    let text: String

    private static let outline: [CGSize] = stride(from: 0, to: 360, by: 30).map { degrees in
        let radians = Double(degrees) * .pi / 180
        return CGSize(width: cos(radians), height: sin(radians))
    }

    var body: some View {
        ZStack {
            ForEach(Self.outline.indices, id: \.self) { index in
                digits.foregroundStyle(Color.white).offset(Self.outline[index])
            }
            digits.foregroundStyle(MeeshyColors.error)
        }
        .padding(1)
        .meeshyMotion(.morph, value: text)
        .accessibilityHidden(true)
    }

    private var digits: some View {
        Text(verbatim: text)
            .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .heavy, design: .rounded).monospacedDigit())
            .contentTransition(.numericText())
            .lineLimit(1)
            .fixedSize()
    }
}

/// Pose la flamme du jour JUSTE SOUS le cercle de l'avatar, sans le toucher,
/// et la lueur autour. L'hôte décide QUAND elle se montre
/// (`HeaderFlameVisibility`) ; ce modificateur porte le rendu, l'effet et son
/// rejeu.
struct HeaderFlameDecoration: ViewModifier {
    let conversationId: String
    let seed: ConversationEngagementSnapshot?
    let headerExpanded: Bool
    let dismissed: Bool
    let avatarDiameter: CGFloat
    let onDismiss: () -> Void
    let onOpenGame: () -> Void

    @ObservedObject private var store: ConversationEngagementStore
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @State private var phase: CGFloat = 1
    @State private var isPlaying = false
    /// Les points du jour d'AVANT l'envoi, tenus jusqu'à ce que la flamme se soit allumée.
    @State private var heldPoints: Int?
    /// Le rejeu en cours : un envoi qui en relance un autre reprend la main.
    @State private var replayCount = 0
    /// La carte de la série, ouverte par le toucher sur la flamme (#17770).
    @State private var isCardOpen = false
    /// La mise en page de la flamme, sans les transformations de son apparition (#25194).
    @State private var flameSize: CGSize = .zero

    init(conversationId: String, seed: ConversationEngagementSnapshot?, headerExpanded: Bool, dismissed: Bool,
         avatarDiameter: CGFloat, onDismiss: @escaping () -> Void, onOpenGame: @escaping () -> Void,
         store: ConversationEngagementStore = .shared) {
        self.conversationId = conversationId
        self.seed = seed
        self.headerExpanded = headerExpanded
        self.dismissed = dismissed
        self.avatarDiameter = avatarDiameter
        self.onDismiss = onDismiss
        self.onOpenGame = onOpenGame
        self.store = store
    }

    func body(content: Content) -> some View {
        let snapshot = store.displayed(for: conversationId, seed: seed, at: Date())
        let isShown = HeaderFlameVisibility.isShown(headerExpanded: headerExpanded, dismissed: dismissed,
                                                    hasEngagement: HeaderFlameVisibility.hasRunningStreak(snapshot))
        let shown = isShown ? snapshot : nil
        return content
            .overlay {
                if shown != nil && isPlaying {
                    HeaderFlameGlow(phase: phase, diameter: avatarDiameter + 8, reduceMotion: reduceMotion)
                }
            }
            .overlay(alignment: .bottom) {
                // Une ancre de hauteur nulle au BAS de l'avatar : la flamme y
                // pend par le haut, donc toujours sous le cercle, sans le
                // toucher. Un `alignmentGuide` posé sur le bouton était ignoré
                // par l'overlay — la flamme recouvrait le bas du cercle.
                if let shown {
                    Color.clear
                        .frame(width: 0, height: 0)
                        .overlay(alignment: .top) {
                            flameButton(shown)
                                .fixedSize()
                                .onGeometryChange(for: CGSize.self) { $0.size } action: { flameSize = $0 }
                                .padding(.top, HeaderFlameHanging.gapUnderAvatar)
                                .padding(.trailing, HeaderFlameHanging.trailingInset(flameWidth: flameSize.width, avatarDiameter: avatarDiameter))
                        }
                        .meeshyPopTransition(scale: 0.4)
                }
            }
            .background {
                GeometryReader { proxy in
                    Color.clear.preference(key: HeaderHangingBottomKey.self, value: HeaderFlameHanging.bottom(
                        avatarBottom: proxy.frame(in: .named(HeaderFlameHanging.space)).maxY,
                        flameHeight: shown == nil || flameSize.height == 0 ? nil : flameSize.height))
                }
            }
            .meeshyMotion(.rise, value: shown != nil)
            .task(id: seed) { store.seed(seed) }
            .onReceive(HeaderFlameReplay.sent.receive(on: DispatchQueue.main)) { sentIn in
                guard sentIn == conversationId, let shown else { return }
                replay(holding: shown.todayPoints)
            }
    }

    private func flameButton(_ shown: ConversationEngagementSnapshot) -> some View {
        Button {
            isCardOpen.toggle()
        } label: {
            HStack(alignment: .center, spacing: 2) {
                HeaderFlameBurner(phase: phase, animates: isPlaying && !reduceMotion)
                HeaderFlameCount(text: "\(shown.streakDays) ·")
                HeaderFlameCount(text: CompactCountLabel.text(heldPoints ?? shown.todayPoints))
                    .equatable()
            }
            // Elle pend dans un coin de l'en-tête ; la carte qu'elle ouvre, elle, suit le texte entier.
            .modifier(DiscGlyphScale())
            .contentShape(Rectangle())
        }
        .accessibilityLabel(ConversationEngagementPill.accessibilityText(for: shown))
        .accessibilityHint(String(
            localized: "conversation.header.flame.card.hint",
            defaultValue: "Ouvre la série de la conversation",
            bundle: .main
        ))
        .accessibilityIdentifier("conversation.header.flame")
        .anchoredBubble(isPresented: $isCardOpen, compactHeight: 240) {
            if let model = HeaderFlameCardModel.make(shown) {
                HeaderFlameCard(
                    model: model,
                    onOpenGame: {
                        isCardOpen = false
                        onOpenGame()
                    },
                    onHide: {
                        isCardOpen = false
                        onDismiss()
                    }
                )
            }
        }
    }

    private func replay(holding current: Int) {
        heldPoints = heldPoints ?? current
        replayCount += 1
        let replay = replayCount
        phase = 0
        isPlaying = true
        let duration = HeaderFlameReplayMotion.duration(reduceMotion: reduceMotion)
        let release = duration * Double(HeaderFlameOrbit.valueRelease)
        Task { @MainActor in
            _ = await cancellableSleep(for: .milliseconds(16))
            HeaderFlameReplayMotion.animate(reduceMotion: reduceMotion) { phase = 1 }
            _ = await cancellableSleep(for: .seconds(release))
            guard replay == replayCount else { return }
            heldPoints = nil
            _ = await cancellableSleep(for: .seconds(duration - release))
            guard replay == replayCount else { return }
            isPlaying = false
        }
    }
}

/// Le tour de la lueur à chaque envoi : sous « Réduire les animations », un
/// fondu de la lueur en 0,6 s, sans tour (`HeaderFlameGlow`), qui traverse la
/// racine du mouvement (#18354).
enum HeaderFlameReplayMotion {
    static let reducedDuration: Double = 0.6

    static func duration(reduceMotion: Bool) -> Double {
        reduceMotion ? reducedDuration : HeaderFlameOrbit.duration
    }

    static func animate(reduceMotion: Bool, _ body: () -> Void) {
        meeshyWithAnimation(.linear(duration: HeaderFlameOrbit.duration),
                            reduced: .linear(duration: reducedDuration),
                            reduceMotion: reduceMotion, body)
    }
}

// MARK: - La carte de la série (#17770)

/// Ce que montre le toucher sur la flamme : la série, les étincelles du jour
/// et le total gagné dans la conversation. L'instantané reçu est déjà relu au
/// jour du lecteur (`ConversationEngagementStore.displayed`) ; sans série en
/// cours, aucune carte, puisqu'aucune flamme.
struct HeaderFlameCardModel: Equatable {
    let streakDays: Int
    let todayPoints: Int
    let totalPoints: Int

    static func make(_ snapshot: ConversationEngagementSnapshot?) -> HeaderFlameCardModel? {
        guard let snapshot, snapshot.streakDays > 0 else { return nil }
        return HeaderFlameCardModel(streakDays: snapshot.streakDays,
                                    todayPoints: snapshot.todayPoints,
                                    totalPoints: snapshot.totalPoints)
    }
}

/// Ce que fait le toucher sur la pastille de l'en-tête DÉPLIÉ (#17987) : une
/// série en cours ouvre LA MÊME carte que la flamme repliée ; le cumul seul,
/// sans flamme donc sans carte, mène à « Ma Légende » ; sans point, rien. Le
/// miroir de `EngagementPill interactive` (web) et de `EngagementPillTap`
/// (Android).
enum ConversationEngagementPillTap: Equatable {
    case flameCard(HeaderFlameCardModel)
    case legend

    static func of(_ snapshot: ConversationEngagementSnapshot?) -> ConversationEngagementPillTap? {
        guard ConversationPointsForm.of(snapshot) != nil else { return nil }
        guard let card = HeaderFlameCardModel.make(snapshot) else { return .legend }
        return .flameCard(card)
    }
}

/// La carte : la série en grand, « Aujourd'hui +N », « Ici depuis le début N »,
/// puis « Voir le jeu » (la Progression, comme depuis le Profil) et « Masquer
/// la flamme » — le masquage qu'assurait le premier toucher jusqu'ici.
struct HeaderFlameCard: View {
    let model: HeaderFlameCardModel
    let onOpenGame: () -> Void
    let onHide: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text("\(model.streakDays)")
                    .font(.title.bold())
                    .monospacedDigit()
                Text(streakText)
                    .font(.subheadline.weight(.semibold))
            }
            .accessibilityElement(children: .combine)
            row(String(localized: "conversation.header.flame.card.today", defaultValue: "Aujourd'hui", bundle: .main),
                value: "+\(CompactCountLabel.text(model.todayPoints))",
                tint: MeeshyColors.warning)
            row(String(localized: "conversation.header.flame.card.total", defaultValue: "Ici depuis le début", bundle: .main),
                value: CompactCountLabel.text(model.totalPoints),
                tint: nil)
            HStack(spacing: 8) {
                Button(action: onOpenGame) {
                    Text(String(localized: "conversation.header.flame.card.open", defaultValue: "Voir le jeu", bundle: .main))
                        .font(.footnote.bold())
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                .buttonStyle(.borderedProminent)
                .accessibilityIdentifier("conversation.header.flame.card.open")
                Button(action: onHide) {
                    Text(String(localized: "conversation.header.flame.card.hide", defaultValue: "Masquer la flamme", bundle: .main))
                        .font(.footnote.weight(.semibold))
                        .frame(minHeight: 44)
                }
                .buttonStyle(.bordered)
                .accessibilityIdentifier("conversation.header.flame.card.hide")
            }
        }
        .padding(16)
        .frame(width: 260)
    }

    private var streakText: String {
        model.streakDays == 1
            ? String(localized: "conversation.header.flame.card.streak.one", defaultValue: "jour de suite ici", bundle: .main)
            : String(localized: "conversation.header.flame.card.streak.other", defaultValue: "jours de suite ici", bundle: .main)
    }

    private func row(_ label: String, value: String, tint: Color?) -> some View {
        HStack {
            Text(label)
            Spacer(minLength: 16)
            Text(value)
                .bold()
                .monospacedDigit()
                .foregroundStyle(tint ?? .primary)
        }
        .font(.footnote)
        .accessibilityElement(children: .combine)
    }
}

// MARK: - L'acte du Rêve qui avance, vu à l'envoi (#17367, tranche iOS #19716)

/// MIROIR de `watchActAdvance` (web, `apps/web/src/lib/view/act-advance.ts`). L'envoi ARME le guet quinze secondes
/// (`HeaderFlameReplay`, le même signal que la flamme rejoue) ; pendant ce temps, chaque nouvelle lecture du bloc
/// `game` se compare à la précédente par la loi du SDK (`GameActAdvance`) : `game:updated` porte le bloc,
/// `game:missions-updated` le fait relire une fois, une écriture du cache se relit sans requête. Rien hors du guet,
/// rien sous « Jeu masqué », et aucune notification n'en découle (#17368).
@MainActor
final class ConversationActAdvanceWatch: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466), cf. `ConversationHeaderMemory`.
    nonisolated deinit {}

    /// Le temps, après un envoi, pendant lequel une avancée d'acte lui est attribuée.
    static let armedSeconds: TimeInterval = 15
    /// Le temps pendant lequel la pastille reste lisible avant de s'effacer.
    static let shownSeconds: Double = 2.6

    @Published private(set) var shown: GameActAdvance?

    private let source: PlayerBannerSourcing
    private let isHidden: @MainActor () -> Bool
    private let now: () -> Date
    private let announce: @MainActor (GameActAdvance) -> Void
    private var last: GameBlock.Missions?
    private var armedUntil: Date?
    private var fetching = false
    private var subscriptions = Set<AnyCancellable>()
    /// La dernière relecture lancée par un événement ; la suivante prend sa place, jamais un fil sans référence.
    private var pendingRead: Task<Void, Never>?
    private var fading: Task<Void, Never>?

    init(source: PlayerBannerSourcing = EngagementPlayerBannerSource(),
         isHidden: @escaping @MainActor () -> Bool = { GameDevicePrefsStore.current().prefs.hidden },
         now: @escaping () -> Date = Date.init,
         announce: @escaping @MainActor (GameActAdvance) -> Void = ConversationActAdvancePill.announce) {
        self.source = source
        self.isHidden = isHidden
        self.now = now
        self.announce = announce
    }

    var isArmed: Bool {
        guard let armedUntil else { return false }
        return now() < armedUntil
    }

    /// Un message est parti : le guet s'arme, et le bloc en cache sert d'« avant », comme le web le relit à chaque
    /// envoi ; un cache vide garde la dernière lecture reçue.
    func arm() async {
        guard !isHidden() else { return }
        armedUntil = now().addingTimeInterval(Self.armedSeconds)
        subscribeOnce()
        if let cached = await source.cached() { last = cached.missions }
    }

    /// Une nouvelle lecture du bloc : elle devient l'« avant » de la suivante, et parle si le guet est armé.
    func receive(_ game: GameBlock?) {
        guard let missions = game?.missions else { return }
        let before = last
        last = missions
        guard isArmed, let advance = GameActAdvance.between(before, missions, hidden: isHidden()) else { return }
        show(advance)
    }

    /// `game:missions-updated` : l'événement ne porte pas l'état, il se relit — le guet armé seulement, une fois.
    func missionsUpdated() async {
        guard isArmed, !fetching else { return }
        fetching = true
        defer { fetching = false }
        receive(await source.fetch())
    }

    /// `game:updated` porte le bloc ; un bloc illisible se relit comme `game:missions-updated`.
    func stateUpdated(_ event: GameUpdatedEvent) async {
        guard let game = event.game else { return await missionsUpdated() }
        receive(game)
    }

    /// Quelqu'un vient d'écrire le cache (Progression, le bandeau) : relu sans requête, le guet armé seulement.
    func cacheWritten() async {
        guard isArmed else { return }
        receive(await source.cached())
    }

    private func show(_ advance: GameActAdvance) {
        shown = advance
        announce(advance)
        fading?.cancel()
        fading = Task { [weak self] in
            guard await cancellableSleep(for: .seconds(Self.shownSeconds)) else { return }
            self?.shown = nil
        }
    }

    /// Ce qu'un événement demande de relire.
    private enum Reread: Sendable {
        case missions
        case state(GameUpdatedEvent)
        case cache
    }

    private func schedule(_ reread: Reread) {
        pendingRead = Task { [weak self] in
            switch reread {
            case .missions: await self?.missionsUpdated()
            case .state(let event): await self?.stateUpdated(event)
            case .cache: await self?.cacheWritten()
            }
        }
    }

    private func subscribeOnce() {
        guard subscriptions.isEmpty else { return }
        let center = NotificationCenter.default
        center.publisher(for: .gameMissionsUpdated)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.schedule(.missions) }
            .store(in: &subscriptions)
        center.publisher(for: .gameStateUpdated)
            .compactMap { $0.object as? GameUpdatedEvent }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] event in self?.schedule(.state(event)) }
            .store(in: &subscriptions)
        center.publisher(for: .engagementSnapshotPersisted)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.schedule(.cache) }
            .store(in: &subscriptions)
    }
}

/// L'acte du Rêve qui avance, dit par la PASTILLE DE SYNCHRONISATION (#25336) : « Acte II · 3 sur 5 » y passe en taille
/// compacte, famille « Acte du Jeu », et se règle muet comme les autres familles. Cette vue n'est plus qu'une ancre
/// invisible et insensible au toucher : elle tient le guet et son abonnement au signal d'envoi, rien ne s'y peint.
/// VoiceOver l'annonce une fois, par la pastille, sans voler le focus de la saisie. Miroir d'`ActAdvancePill` (web).
struct ConversationActAdvancePill: View {
    let conversationId: String

    @StateObject private var watch = ConversationActAdvanceWatch()

    var body: some View {
        Color.clear
            .frame(width: 1, height: 1)
            .allowsHitTesting(false)
            .accessibilityHidden(true)
            .onReceive(HeaderFlameReplay.sent.receive(on: DispatchQueue.main)) { sentIn in
                guard sentIn == conversationId else { return }
                Task { await watch.arm() }
            }
    }

    static func label(for advance: GameActAdvance) -> String {
        String(
            format: String(localized: "game.act.advance", defaultValue: "%1$@ · %2$lld sur %3$lld", bundle: .main),
            GameCopy.difficultyName(advance.difficulty), advance.progress, advance.target
        )
    }

    /// Une seule ligne d'acte à la fois : la suivante remplace la précédente.
    static func announcement(for advance: GameActAdvance) -> SyncPillAnnouncement {
        SyncPillAnnouncement(id: "game.actAdvance", category: .game, label: label(for: advance), iconName: "flame.fill")
    }

    static func announce(_ advance: GameActAdvance) {
        SyncPillAnnouncements.shared.post(announcement(for: advance), open: nil)
    }
}

/// Pose la pastille de l'acte qui avance sous la bande repliée de l'en-tête, jamais sur la zone de saisie (#19716).
/// `conversationId` nul (invité anonyme, aperçu sans conversation) : rien n'est posé.
struct ConversationActAdvanceAnchor: ViewModifier {
    let conversationId: String?
    let below: CGFloat

    func body(content: Content) -> some View {
        content.overlay(alignment: .top) {
            if let conversationId {
                ConversationActAdvancePill(conversationId: conversationId)
                    .padding(.top, below + MeeshySpacing.sm)
            }
        }
    }
}
