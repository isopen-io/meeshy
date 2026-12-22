import SwiftUI
import MeeshySDK
import MeeshyUI

/// LE HÉRO DE PROGRESSION (#5841) — pleine largeur, en deuxième position (conception, partie
/// XII.1). Il répond à deux questions, dans l'ordre : OÙ J'EN SUIS (l'anneau de niveau, le
/// niveau en grand, le blason et la division), COMMENT JE GAGNE (une puce par famille, DÉRIVÉE
/// du barème — `GameHero.earnItems`). Court (#9537) : un titre, un chiffre, une ligne — aucun
/// paragraphe ; « Comment je frappe » n'est PLUS ici, c'est le héro de frappe, le seul de l'écran
/// (`GameMintPreviewView`). Mee se pose en haut et dit la ligne courte du guide du moment ; un toucher
/// ouvre la version complète. Miroir de `apps/web/src/routes/progression-hero.tsx`.
///
/// Le fond est teinté par la couleur du palier (12 %) et porte la Signature en filigrane.
/// **Cache-first** : la vue ne lit que le bloc `game` que `ProgressionViewModel` sert depuis le
/// cache d'abord — jamais de squelette sur un cache non vide.
///
/// Ce qui jouait sur les tuiles « Niveau » et « Rang » joue ici, à l'identique : l'anneau se remplit
/// et le chiffre roule (0,6 s), il se vide calmement à la frappe (0,8 s), la tape légère ne
/// couronne qu'une montée CONFIRMÉE, l'écu monte quand la marche est GAGNÉE. **Rien ne se joue au
/// premier rendu** : un écran qu'on ouvre ne rejoue pas ce qui est déjà arrivé.
struct GameHeroView: View {
    let game: GameBlock
    /// Le film de Mee dans le coin, et la ligne courte qu'il dit ; `nil` ⇒ pas de coin.
    var cornerFigure: String?
    var cornerLine: String?
    var haptics: GameHapticsProviding = GameHaptics.shared
    /// Aucun geste du jeu n'est en vol : seule une montée lue ALORS est « gagnée ».
    var settled = true
    /// L'élan servi : les puces « Comment gagner » disent quelles familles sont actives ; `nil` devant un ancien serveur.
    var elan: EngagementElanProgress?
    let onOpenGuide: () -> Void

    @State private var shownLevel: Int
    @State private var shownProgress: Double
    @State private var confirmation: GameLevelConfirmation
    @State private var playRank = 0
    @State private var seenOrder: Int
    /// L'anneau grossit un instant quand un niveau est gagné, puis se repose.
    @State private var ringCelebrating = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    init(game: GameBlock, cornerFigure: String? = nil, cornerLine: String? = nil,
         haptics: GameHapticsProviding = GameHaptics.shared, settled: Bool = true,
         elan: EngagementElanProgress? = nil, onOpenGuide: @escaping () -> Void) {
        self.game = game
        self.cornerFigure = cornerFigure
        self.cornerLine = cornerLine
        self.haptics = haptics
        self.settled = settled
        self.elan = elan
        self.onOpenGuide = onOpenGuide
        _shownLevel = State(initialValue: game.level.shown.level)
        _shownProgress = State(initialValue: game.level.shown.progress)
        _confirmation = State(initialValue: GameLevelConfirmation(confirmed: game.level.shown.level))
        _seenOrder = State(initialValue: GameGuideEvents.standingOrder(game))
    }

    private var theme: ThemeManager { ThemeManager.shared }
    /// La VÉRITÉ du niveau (#9688) : la lecture ouverte par le rang, ou les champs d'hier devant un serveur antérieur.
    private var level: GameBlock.Level.Ladder { game.level.shown }
    private var glory: GameBlock.Glory { game.glory }
    private var tint: Color { LevelTierPalette.color(for: level.tier) }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            if let cornerLine { corner(cornerLine) }
            levelRow
            // Les deux paires des étincelles (#10846), TOUJOURS : poche / record d’étincelles, niveau / record de niveau.
            GameSparkPairsRow(pairs: GameSparkPairs(game.level))
            rankRow
            GameHeroEarn(elan: elan)
        }
        .padding(MeeshySpacing.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(background)
        // Un conteneur QUI PORTE un identifiant doit se déclarer conteneur : sans cela, SwiftUI recopie
        // « game.hero » sur chaque descendant et efface les identifiants des puces, de la frappe et du « ? ».
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("game.hero")
        .adaptiveOnChange(of: level.level) { old, new in
            animateLevel(from: old, to: new)
            playTapIfConfirmedGain()
        }
        .adaptiveOnChange(of: settled) { _, _ in playTapIfConfirmedGain() }
        .adaptiveOnChange(of: level.progress) { _, new in
            if level.level == shownLevel { settle(progress: new) }
        }
        .adaptiveOnChange(of: GameGuideEvents.standingOrder(game)) { _, now in
            // Seule une marche GAGNÉE joue l'écu : la division retrouvée quand un geste
            // refusé restaure la Gloire d'avant n'est pas une promotion.
            let climbed = now > seenOrder
            seenOrder = now
            guard climbed else { return }
            playRank += 1
            haptics.play(GameHapticPattern.rank)
        }
    }

    // MARK: - Le fond

    /// La teinte du palier à 12 %, un trait à 28 %, et la Signature en grand filigrane à droite.
    private var background: some View {
        let shape = RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
        return ZStack(alignment: .topTrailing) {
            shape.fill(theme.backgroundSecondary)
            shape.fill(tint.opacity(0.12))
            SignatureMark(style: .flat, color: theme.textPrimary.opacity(0.07), strokeWidth: 92)
                .frame(width: 240, height: 240)
                .offset(x: 70, y: -60)
            shape.stroke(tint.opacity(0.28), lineWidth: 1)
        }
        .clipShape(shape)
        .accessibilityHidden(true)
    }

    // MARK: - Mee, dans le coin

    private func corner(_ line: String) -> some View {
        Button {
            onOpenGuide()
        } label: {
            HStack(alignment: .center, spacing: MeeshySpacing.sm) {
                Spacer(minLength: 0)
                Text(line)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .multilineTextAlignment(.trailing)
                    .fixedSize(horizontal: false, vertical: true)
                if let cornerFigure {
                    GameCornerFigure(filmID: cornerFigure)
                }
            }
            .frame(minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(line)
        .accessibilityHint(String(localized: "game.hero.guide.opens", defaultValue: "Voir l’explication complète", bundle: .main))
        .accessibilityIdentifier("game.hero.guide")
    }

    // MARK: - Où j'en suis

    private var levelRow: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.lg) {
            LevelRingView(
                level: shownLevel, progress: shownProgress, tier: level.tier, prestige: game.level.prestige,
                // Redescendu : le repère du record reste au bout de la barre.
                recordMarker: level.record > level.level ? 1 : nil,
                trackColor: theme.textMuted.opacity(0.22),
                inkColor: theme.textPrimary,
                mutedColor: theme.textMuted,
                discColor: theme.backgroundPrimary,
                accessibilityLabel: GameCopy.levelRingAccessibility(level: shownLevel, tier: level.tier)
            )
            .frame(width: 88, height: 88)
            // Le chiffre de l'anneau est LE niveau du héros (la paire NIVEAU dit le record) : c'est lui qui roule, et
            // l'anneau entier rebondit franchement quand un niveau est gagné.
            .modifier(HeroNumericRoll())
            .scaleEffect(GameTimeline.levelRingScale(celebrating: ringCelebrating, reduceMotion: reduceMotion))
            // L'anneau SE TOUCHE (#9564) : il rebondit et ouvre les précisions du niveau.
            .gameElement(GameElementDetails.levelRing(game.level), identifier: "game.hero.level")
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                Text(GameCopy.tierName(level.tier))
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .textCase(.uppercase)
                .foregroundStyle(theme.textMuted)
                Text(toNextText)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(theme.textMuted)
                    .fixedSize(horizontal: false, vertical: true)
                bar
                // La prochaine étape des niveaux (#9706) : rien au-delà de 100, ni devant un serveur d'avant les étapes.
                if let step = level.step {
                    GameLevelStepRow(step: step, facts: game.levelStepFacts)
                }
            }
        }
        .id(GameAnchor.level)
        .accessibilityElement(children: .contain)
    }

    /// La barre du niveau, et — quand on a redescendu — le repère FANTÔME du record à son bout.
    private var bar: some View {
        ProgressionBar(
            progress: shownProgress, tint: tint,
            label: String(localized: "progression.a11y.bar.level", defaultValue: "Progression vers le niveau suivant", bundle: .main)
        )
        .overlay(alignment: .trailing) {
            if level.record > level.level {
                Capsule()
                    .stroke(theme.textPrimary.opacity(0.55), style: StrokeStyle(lineWidth: 1.5, dash: [2, 2]))
                    .frame(width: 8, height: 12)
                    .accessibilityHidden(true)
            }
        }
    }

    /// Retenu par une étape (#9706), la ligne dit POURQUOI le niveau attend, au lieu de « encore 0 point ».
    private var toNextText: String {
        if level.held, let step = level.step { return GameCopy.levelHeld(step) }
        return level.nextThreshold == nil
            ? GameCopy.levelTop(cap: level.cap)
            : GameCopy.levelToNext(remaining: level.pointsToNext, nextLevel: level.level + 1)
    }

    // MARK: - Le blason et la division

    private var rankRow: some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            RankBlasonStage(
                rank: glory.rank, division: glory.shownDivision, level: level.level, mythic: glory.mythicSeat,
                title: GameCopy.rankName(glory.rank), play: playRank, accessibilityLabel: nil
            )
            .frame(width: 64, height: 59)
            VStack(alignment: .leading, spacing: 2) {
                Text(GameCopy.rankLabel(glory))
                    .font(MeeshyFont.relative(MeeshyFont.subtitleSize, weight: .bold, design: .rounded))
                    .foregroundStyle(theme.textPrimary)
                Text(String(localized: "game.rank.glory", defaultValue: "\(GameCopy.formatCount(glory.glory)) de gloire", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                    .foregroundStyle(theme.textMuted)
            }
        }
        .id(GameAnchor.rank)
        .accessibilityElement(children: .combine)
        // Le blason SE TOUCHE : il rebondit et ouvre les précisions du rang.
        .gameElement(GameElementDetails.rank(glory), identifier: "game.hero.rank")
    }

    // MARK: - Les animations

    private func playTapIfConfirmedGain() {
        if confirmation.observe(level: level.level, settled: settled) {
            haptics.play(GameHapticPattern.levelGain)
        }
    }

    private func settle(progress: Double) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { shownProgress = progress }
    }

    /// Gagné : l'anneau se remplit, le chiffre roule, puis l'anneau REBONDIT franchement (la célébration du kit,
    /// posée sur son ÉCHELLE — jamais sur l'arc, qui dépasserait 1). Perdu à la frappe : il se vide calmement
    /// (`rise`), sans rebond, le repère du record reste. La tape légère n'est PAS jouée ici : un niveau qui remonte
    /// parce qu'une frappe refusée l'a rendu n'est pas gagné.
    private func animateLevel(from old: Int, to new: Int) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            shownLevel = new
            shownProgress = level.progress
        }
        if new > old { celebrateRing() }
    }

    private func celebrateRing() {
        guard !reduceMotion else { return }
        let bounce = MeeshyMotion.animation(named: .celebrate, reduce: false)
        withAnimation(bounce) { ringCelebrating = true }
        Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(GameTimeline.levelRingCelebrationHoldMilliseconds)) else { return }
            withAnimation(bounce) { ringCelebrating = false }
        }
    }
}

/// Mee dans le coin : le film du pack de stickers, jamais recopié, en image fixe sous « réduire
/// les animations ».
private struct GameCornerFigure: View {
    let filmID: String
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    var body: some View {
        MeeStickerFilmView(filmID: filmID, animated: true, side: 48, animates: !reduceMotion, pixelCap: 240)
            .frame(width: 48, height: 48)
            .accessibilityHidden(true)
    }
}

/// Le chiffre « roule » quand le niveau change (iOS 17+) ; sur iOS 16 il change net.
private struct HeroNumericRoll: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.contentTransition(.numericText())
        } else {
            content
        }
    }
}
