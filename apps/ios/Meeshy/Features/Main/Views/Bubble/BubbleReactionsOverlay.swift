import SwiftUI
import MeeshySDK
import MeeshyUI

/// Bande de reactions affichee sous la bulle. Stateless cote rendu — les
/// callbacks ne participent PAS a Equatable.
///
/// Was: ThemedMessageBubble.reactionsOverlay + helpers
/// (`addReactionButton`, `overflowPill`, `reactionPill`,
/// `reactionPillAccessibilityLabel`) — anciennes lignes 1183-1325.
///
/// `MeeshyReactionSummary` n'est pas Equatable cote SDK, donc on projette
/// chaque resume en tuple (emoji, count, includesMe) pour comparer manuellement.
struct BubbleReactionsOverlay: View, Equatable {
    static let maxVisible = 4

    /// Le strip est monté s'il a des réactions à montrer OU si le bouton (+)
    /// d'ajout rapide doit l'être — sur le DERNIER message reçu, jamais sur
    /// les miens. Règle UNIQUE, lue par la bulle (`BubbleStandardLayout`) et
    /// par la rangée plate Script/Focal (`FocalRow`, 2026-08-21 : le (+) y
    /// arrive enfin — `FocalRowInput.isLastReceivedMessage`).
    nonisolated static func isMounted(hasReactions: Bool, isMe: Bool, isLastReceivedMessage: Bool) -> Bool {
        hasReactions || (!isMe && isLastReceivedMessage)
    }

    // MARK: - Pose sous la bulle (#7620)

    /// Hauteur de mise en page du strip (pills et bouton d'ajout).
    nonisolated static let stripHeight: CGFloat = 22
    /// Diamètre visible du bouton d'ajout ; sa cible de toucher fait 40 pt.
    nonisolated static let chipDiameter: CGFloat = 28
    nonisolated static let hitDiameter: CGFloat = 40
    /// Marge basse du pied de bulle : la ligne heure + coche finit là.
    nonisolated static let footerBottomInset: CGFloat = 8
    /// Descente du strip, aligné sur le BAS de la bulle. À 8 pt, le disque du
    /// bouton d'ajout montait de 15 pt dans la bulle et couvrait l'heure ;
    /// à 18 pt il commence sous la ligne de méta et chevauche encore le bord.
    nonisolated static let restingOffset: CGFloat = 18

    /// Haut du disque visible, relatif au bord bas de la bulle (négatif =
    /// dans la bulle).
    nonisolated static func chipTop(offset: CGFloat) -> CGFloat {
        offset - stripHeight / 2 - chipDiameter / 2
    }

    /// Bas de la cible de toucher, relatif au bord bas de la bulle.
    nonisolated static func hitBottom(offset: CGFloat) -> CGFloat {
        offset - stripHeight / 2 + hitDiameter / 2
    }

    let messageId: String
    let summaries: [ReactionSummary]
    let isMe: Bool
    let isDark: Bool
    let isLastReceivedMessage: Bool
    let accentHex: String

    /// Excluded from Equatable: les callbacks ne changent pas le rendu.
    /// Le `String` passe a `onToggleReaction` est l'emoji (pas le messageId).
    var onAddReaction: ((String) -> Void)? = nil
    var onToggleReaction: ((String) -> Void)? = nil
    var onOpenReactPicker: ((String) -> Void)? = nil
    var onShowReactions: ((String) -> Void)? = nil

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.messageId == rhs.messageId &&
        lhs.isMe == rhs.isMe &&
        lhs.isDark == rhs.isDark &&
        lhs.isLastReceivedMessage == rhs.isLastReceivedMessage &&
        lhs.accentHex == rhs.accentHex &&
        lhs.summaries.map(Self.summarySlice) == rhs.summaries.map(Self.summarySlice)
    }

    private static func summarySlice(_ summary: ReactionSummary) -> SummarySlice {
        SummarySlice(emoji: summary.emoji, count: summary.count, includesMe: summary.includesMe)
    }

    private struct SummarySlice: Equatable {
        let emoji: String
        let count: Int
        let includesMe: Bool
    }

    @ViewBuilder
    var body: some View {
        let accent = Color(hex: accentHex)
        let visible = Array(summaries.prefix(Self.maxVisible))
        let overflowCount = summaries.count - visible.count
        let showsAddButton = !isMe && isLastReceivedMessage
        let hasContent = !visible.isEmpty || showsAddButton

        Group {
            if hasContent {
                // Layout unifie : pills en ordre chronologique stable (gauche
                // -> droite), puis overflow pill (+N), puis le bouton "+"
                // d'ajout de reaction (uniquement sur le dernier message
                // recu). Le HStack lit toujours gauche -> droite ; c'est
                // l'alignement de l'overlay externe (BubbleStandardLayout)
                // qui decide de quel cote le strip flotte par rapport a
                // la bulle.
                HStack(spacing: MeeshySpacing.xxs) {
                    ForEach(visible, id: \.emoji) { reaction in
                        pill(reaction: reaction, accent: accent)
                    }
                    if overflowCount > 0 {
                        overflowPill(count: overflowCount, accent: accent)
                    }
                    if showsAddButton {
                        addButton(accent: accent)
                    }
                }
            }
        }
    }

    // MARK: - Add reaction button (was: addReactionButton)

    private func addButton(accent: Color) -> some View {
        // Disque de verre du kit (#21691), teinté et interactif, dimensionné
        // par `chipDiameter` ; la cible de toucher fait 40 pt (`hitDiameter`).
        Image(systemName: "face.smiling")
            .font(.caption2.weight(.semibold))
            .foregroundColor(isDark ? accent.opacity(MeeshyOpacity.intense) : accent.opacity(MeeshyOpacity.heavy))
            .frame(width: Self.chipDiameter, height: Self.chipDiameter)
            .meeshyGlass(in: Circle(), tone: .theme, tint: accent.opacity(isDark ? MeeshyOpacity.light : 0.14), isInteractive: true)
            // Extended hit area so the smiley is easy to tap even when
            // it sits flush against the bubble's bottom edge. The Circle
            // here is purely a hit-testing surface — only the chip above
            // is rendered, so visually nothing changes.
            .frame(width: Self.hitDiameter, height: Self.hitDiameter)
            .contentShape(Circle())
            .meeshyTapTarget()
            .padding(-MeeshyTapTarget.inset(forVisualSide: Self.hitDiameter))
            .onTapGesture {
                onAddReaction?(messageId)
            }
            .onLongPressGesture(minimumDuration: 0.4) {
                HapticFeedback.medium()
                onOpenReactPicker?(messageId)
            }
            // Layout height pinned to 22pt — la meme que les pills de
            // reaction — pour que le cadre de hit-area 40pt ci-dessus ne
            // gonfle PAS la HStack des reactions. La bande est ancree en
            // bas en overlay sur la bulle ; une bande plus haute remonte
            // et pousse le smiley DANS la bulle sur le dernier message
            // recu. Le cercle de hit 40pt deborde toujours de +/-9pt et
            // reste entierement tappable (l'overlay de bulle n'est pas clippe).
            .frame(height: 22)
            .accessibilityLabel(String(localized: "bubble.reactions.add", defaultValue: "Ajouter une réaction", bundle: .main))
            .accessibilityHint(String(localized: "bubble.reactions.add.hint", defaultValue: "Appuyer pour réagir rapidement, maintenir pour choisir un emoji", bundle: .main))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onAddReaction?(messageId) }
    }

    // MARK: - Overflow pill (was: overflowPill)

    private func overflowPill(count: Int, accent: Color) -> some View {
        Button {
            onShowReactions?(messageId)
        } label: {
            Text("+\(count)")
                .font(.caption2.weight(.bold).monospaced())
                .foregroundColor(accent)
        }
        .frame(height: 22)
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .background(
            Capsule()
                .fill(isDark ? accent.opacity(MeeshyOpacity.light) : accent.opacity(MeeshyOpacity.subtle))
                .overlay(
                    Capsule()
                        .stroke(accent.opacity(isDark ? 0.25 : 0.15), lineWidth: MeeshyBorder.hairline)
                )
        )
        .accessibilityLabel(String(format: String(localized: "bubble.reactions.moreCount", defaultValue: "%d réactions de plus", bundle: .main), count))
        .accessibilityHint(String(localized: "bubble.reactions.viewAll.hint", defaultValue: "Voir toutes les réactions", bundle: .main))
    }

    // MARK: - Reaction pill (was: reactionPill)

    private func pill(reaction: ReactionSummary, accent: Color) -> some View {
        let pillContent = HStack(spacing: MeeshySpacing.xxs) {
            Text(reaction.emoji)
                .font(.caption2)
            if reaction.count > 1 {
                Text("\(reaction.count)")
                    .font(.caption2.weight(.bold))
                    .foregroundColor(
                        reaction.includesMe
                            ? (isDark ? .white : .white)
                            : (isDark ? .white.opacity(MeeshyOpacity.heavy) : accent)
                    )
            }
        }
        .padding(.horizontal, reaction.count > 1 ? 6 : 5)
        .frame(height: 22)

        // Une pill ne joue son animation d'entree (comete) QUE si elle vient
        // d'etre ajoutee — toggle local ou broadcast socket `reaction:added`,
        // les deux marquent `ReactionAnimationGate`. Le simple recyclage d'une
        // cellule au scroll (qui recreerait un `@State`) ne declenche RIEN : la
        // "nouveaute" est un evenement modele, pas un evenement de vue.
        let isNew = ReactionAnimationGate.shouldAnimate(messageId: messageId, emoji: reaction.emoji)

        return pillContent
            .background {
                if reaction.includesMe {
                    Self.minePillBackground(accent: accent, isDark: isDark)
                } else {
                    Self.othersPillBackground(accent: accent, isDark: isDark)
                }
            }
            .modifier(CometPillModifier(isNew: isNew))
            .onTapGesture {
                onToggleReaction?(reaction.emoji)
            }
            .onLongPressGesture(minimumDuration: 0.4) {
                HapticFeedback.medium()
                onShowReactions?(messageId)
            }
            .accessibilityLabel(Self.pillAccessibilityLabel(reaction))
            .accessibilityHint(String(localized: "bubble.reactions.toggle.hint", defaultValue: "Appuyer pour basculer la réaction, maintenir pour voir toutes les réactions", bundle: .main))
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { onToggleReaction?(reaction.emoji) }
    }

    /// **Ma réaction se lit à la SEULE teinte de la couleur du message**
    /// (#24943, directive porteur) : un fond plein à l'accent de la
    /// conversation, sans cercle ni ombre autour.
    private static func minePillBackground(accent: Color, isDark: Bool) -> some View {
        Capsule().fill(isDark ? accent.opacity(MeeshyOpacity.heavy) : accent.opacity(MeeshyOpacity.strong))
    }

    /// Celle des autres reste neutre : la surface du fil, et le filet qui lui
    /// donne sa forme sur un fond presque transparent.
    private static func othersPillBackground(accent: Color, isDark: Bool) -> some View {
        Capsule()
            .fill(MeeshyColors.surfaceFill(isDark: isDark))
            .overlay(Capsule().stroke(accent.opacity(isDark ? 0.15 : 0.10), lineWidth: MeeshyBorder.hairline))
    }

    // MARK: - Accessibility helper (was: reactionPillAccessibilityLabel)

    nonisolated static func pillAccessibilityLabel(_ reaction: ReactionSummary) -> String {
        let count = String.localizedStringWithFormat(String(localized: "bubble.reactions.pill.count", bundle: .main), reaction.count)
        return mineAccessibilityLabel("\(reaction.emoji) \(count)", isMine: reaction.includesMe)
    }

    /// **Ce que la teinte dit à l'œil, le libellé le dit à VoiceOver** (#24943).
    /// Une réaction qui est la mienne ne porte plus de cercle : seule la couleur
    /// du message la distingue, donc « vous avez réagi » s'ajoute au nom sur
    /// CHAQUE surface — bulle, Focal, commentaire.
    nonisolated static func mineAccessibilityLabel(_ base: String, isMine: Bool) -> String {
        guard isMine else { return base }
        return String(format: String(localized: "bubble.reactions.pill.includes_me", defaultValue: "%@, vous avez réagi", bundle: .main), base)
    }
}

// MARK: - Comet-landing modifier

/// Anime l'entree d'une pill de reaction comme une comete qui s'ecrase :
/// 1. Phase ZOOM : la pill demarre fortement zoomee (~2.6x) et legerement
///    decalee en haut, comme un emoji qui fonce vers la bulle.
/// 2. Phase DEZOOM : un ressort rapide ramene l'echelle a 1.0 et l'offset
///    a zero — l'impact.
/// 3. Phase SHAKE : 2-3 oscillations decroissantes de rotation/translation
///    simulent le tremblement post-impact, puis stabilisation.
///
/// Une pill deja presente (`isNew == false`) est rendue a son etat final
/// sans aucune animation : pas de re-jeu sur un simple re-render de liste.
private struct CometPillModifier: ViewModifier {
    @State private var delayed = DelayedActions()
    let isNew: Bool

    /// `progress` pilote zoom + offset (0 = comete lointaine, 1 = posee).
    @State private var progress: CGFloat
    /// `shake` pilote l'amplitude des oscillations post-impact (1 -> 0).
    @State private var shake: CGFloat = 0
    /// Phase angulaire des oscillations — avance pendant le tremblement.
    @State private var wobblePhase: CGFloat = 0
    @State private var didStart = false

    /// Reduce Motion a deux interrupteurs — systeme ET override in-app — et
    /// se composent par un OU (`MeeshyMotion.shouldReduce`, la regle du SDK).
    /// Voir l'idiome documente dans `ReduceMotion.swift`.
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    init(isNew: Bool) {
        self.isNew = isNew
        // Pills deja vues : etat final immediat. Pills neuves : etat
        // "comete" initial, l'animation est declenchee dans onAppear.
        _progress = State(initialValue: isNew ? 0 : 1)
    }

    // Echelle : 2.6x au depart, 1.0 a l'arrivee.
    private var scale: CGFloat {
        let cometScale: CGFloat = 2.6
        return cometScale - (cometScale - 1.0) * progress
    }

    // Offset : la comete tombe depuis le haut (-18pt) vers sa place.
    private var dropOffset: CGFloat {
        -18 * (1 - progress)
    }

    // Tremblement : 3 oscillations sinusoidales dont l'amplitude decroit
    // avec `shake`. Rotation legere + micro-translation horizontale.
    private var wobbleAngle: Angle {
        .degrees(Double(sin(wobblePhase * .pi * 6) * shake * 9))
    }

    private var wobbleX: CGFloat {
        cos(wobblePhase * .pi * 6) * shake * 3
    }

    func body(content: Content) -> some View {
        content
            .scaleEffect(scale)
            .rotationEffect(wobbleAngle)
            .offset(x: wobbleX, y: dropOffset)
            .onAppear {
                guard isNew, !didStart else { return }
                didStart = true
                // Regle 6 des effets (apps/ios/CLAUDE.md) : sous Reduce
                // Motion l'INTENTION reste (la reaction est bien la, avec
                // son haptique), mais le MOUVEMENT part — pas de comete, pas
                // de tremblement. La pill se pose directement a son etat
                // final.
                guard !reduceMotion else {
                    progress = 1
                    return
                }
                startCometLanding()
            }
    }

    private func startCometLanding() {
        // Phase 1+2 — dezoom : ressort rapide et un peu rebondissant qui
        // ramene la comete a sa place finale.
        withAnimation(MeeshyMotion.animation(named: .celebrate, reduce: reduceMotion)) {
            progress = 1
        }

        // Phase 3 — shake : declenche a l'impact (~0.18s apres le lancement).
        // On amorce `shake` a 1, on fait avancer `wobblePhase` lineairement
        // pour generer les oscillations, puis on amortit `shake` vers 0.
        delayed.run(after: .milliseconds(180)) {
            shake = 1
            wobblePhase = 0
            withAnimation(.linear(duration: 0.42)) {
                wobblePhase = 1
            }
            withAnimation(MeeshyMotion.animation(.rise, reduce: reduceMotion)) {
                shake = 0
            }
        }
    }
}

// MARK: - Reaction entrance-animation gate

/// Marque les reactions qui doivent jouer l'animation d'entree (comete) a leur
/// prochain rendu. Alimentee UNIQUEMENT par de vrais evenements "reaction
/// ajoutee" — le toggle optimiste de l'utilisateur local ET le broadcast temps
/// reel `reaction:added` — JAMAIS par un chargement de liste ou la recreation
/// d'une cellule au scroll.
///
/// Pourquoi une table laterale plutot qu'un `@State` par cellule : SwiftUI
/// detruit le `@State` d'une cellule hors-ecran et le recree au scroll-in
/// (la liste est un `MessageListViewController` UIKit qui recycle ses cellules),
/// ce qui faisait rejouer l'animation d'entree a CHAQUE reaction existante. Le
/// signal "nouvellement ajoutee" doit vivre HORS de la cellule recyclee — c'est
/// un evenement modele, pas un evenement de vue. Une cle expire apres `window`
/// secondes (la duree de l'animation comete) pour qu'un scroll-in ulterieur la
/// rende de maniere statique.
@MainActor
enum ReactionAnimationGate {
    /// Source de temps injectable (tests).
    static var now: () -> Date = { Date() }
    /// Fenetre d'animabilite — doit couvrir la duree du `CometPillModifier`.
    static let window: TimeInterval = 1.3
    private static var expiries: [String: Date] = [:]

    private static func key(_ messageId: String, _ emoji: String) -> String {
        "\(messageId)\u{1F}\(emoji)"
    }

    /// Enregistre une reaction reellement nouvelle pour que son prochain rendu
    /// l'anime. Purge au passage les entrees expirees (table bornee).
    static func markAdded(messageId: String, emoji: String) {
        let current = now()
        expiries = expiries.filter { $0.value > current }
        expiries[key(messageId, emoji)] = current.addingTimeInterval(window)
    }

    /// Vrai seulement dans la fenetre d'animation suivant un `markAdded`.
    static func shouldAnimate(messageId: String, emoji: String) -> Bool {
        guard let expiry = expiries[key(messageId, emoji)] else { return false }
        return expiry > now()
    }

    #if DEBUG
    /// Remet l'etat a zero entre les tests.
    static func resetForTesting() {
        expiries = [:]
        now = { Date() }
    }
    #endif
}
