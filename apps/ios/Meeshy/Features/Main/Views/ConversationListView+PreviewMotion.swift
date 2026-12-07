import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le mouvement de l'aperçu (#11213, #18722)

/// Les deux mouvements de l'aperçu : l'entrée étend la carte depuis la ligne
/// pressée par le jeton de ressort `previewMorph`, le retrait la ramène sur la
/// ligne par `previewMorphReturn`. Sous Réduire les animations, un FONDU sur
/// place, sans déplacement. Les deux moitiés du réglage (système et app) se
/// lisent par `MeeshyMotion.shouldReduce`.
enum ConversationPreviewEntranceMotion {
    static let fadeDuration: Double = 0.18

    /// L'overlay se retire quand le retrait a rejoint la ligne : le ressort de
    /// retour l'atteint avant, et la rangée revient dans la même image que le
    /// retrait de la carte.
    static let exitSettle: Double = 0.26

    /// Lecture ponctuelle, hors d'une vue (réouverture rapide, fermeture) : le
    /// corps de l'overlay, lui, lit l'environnement (`ConversationPreviewMotionReader`).
    static var isReducedNow: Bool {
        MeeshyMotion.shouldReduce(
            system: UIAccessibility.isReduceMotionEnabled,
            userForced: MeeshyAccessibilityPreferences.shared.reduceMotion
        )
    }

    static func entrance(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: fadeDuration) : MeeshyAnimation.previewMorph
    }

    static func exit(reduceMotion: Bool) -> Animation {
        reduceMotion ? .easeOut(duration: fadeDuration) : MeeshyAnimation.previewMorphReturn
    }

    /// Le mouvement se lit dans la valeur visée : vers la carte, l'entrée ;
    /// vers la ligne, le retrait.
    static func animation(toward target: CGFloat, reduceMotion: Bool) -> Animation {
        target >= 1 ? entrance(reduceMotion: reduceMotion) : exit(reduceMotion: reduceMotion)
    }

    /// L'entrée et la sortie passent la variante réduite à la racine du
    /// mouvement, qui couperait sinon le fondu voulu (#18354).
    static func animateEntrance(reduceMotion: Bool, _ body: () -> Void) {
        meeshyWithAnimation(entrance(reduceMotion: false), reduced: entrance(reduceMotion: true),
                            reduceMotion: reduceMotion, body)
    }

    static func animateExit(reduceMotion: Bool, _ body: () -> Void) {
        meeshyWithAnimation(exit(reduceMotion: false), reduced: exit(reduceMotion: true),
                            reduceMotion: reduceMotion, body)
    }
}

/// L'overlay porte LUI-MÊME son mouvement : une animation explicite posée par
/// `withAnimation` n'atteint pas cette branche de la liste (mesuré au rendu :
/// aucune transaction animée, à chaque étage). Chaque valeur qui pilote la
/// carte anime donc sa propre transition — la progression et l'apparition
/// vers leur cible, et le retour d'une traction relâchée (carte, voile et menu
/// ensemble) ; les images du geste, elles, suivent le doigt sans ressort.
struct ConversationPreviewMorphMotion: ViewModifier {
    let progress: CGFloat
    let appeared: Bool
    let pulled: Bool
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        // Le modificateur le plus INTÉRIEUR a le dernier mot : le retrait et
        // l'entrée priment sur le retour d'une traction qu'ils emportent.
        content
            .animation(ConversationPreviewEntranceMotion.animation(toward: progress, reduceMotion: reduceMotion), value: progress)
            .animation(ConversationPreviewEntranceMotion.animation(toward: appeared ? 1 : 0, reduceMotion: reduceMotion), value: appeared)
            .animation(pulled ? nil : ConversationPeekDetachMotion.returnAnimation(reduceMotion: reduceMotion), value: pulled)
    }
}

// MARK: - La carte qui naît de la ligne (#18722)

/// La carte d'aperçu pendant son morphisme : un cadre interpolé de la rangée
/// pressée jusqu'à la place que l'aperçu lui donne, coins compris, qui porte
/// la face de la rangée puis l'aperçu complet. L'aperçu se met en page UNE
/// fois à sa taille de repos et le cadre ne fait que le découper : rien ne se
/// remet en page pendant l'animation. Toutes les valeurs rendues dérivent de
/// la seule `progress`, interpolée image par image par des modificateurs
/// animables — ni la liste ni l'aperçu ne sont ré-évalués. Tirée vers le bas,
/// la carte refait le chemin à l'envers vers une forme de ligne (`detach`).
struct ConversationPreviewMorphCard<RowFace: View, Preview: View>: View {
    let progress: CGFloat
    /// La compression vers la ligne pendant la traction (#18724) : 0 ⇒ la
    /// carte, 1 ⇒ une rangée — avatar à gauche, titre — prête à décrocher.
    var detach: CGFloat = 0
    /// Le point GLOBAL où le doigt a saisi la carte : la ligne s'y resserre.
    var grab: CGPoint? = nil
    /// Le cadre GLOBAL de la rangée pressée ; nil ⇒ la carte ne part que d'elle-même.
    let source: CGRect?
    let accent: Color
    /// La seconde teinte du contour (`palette.secondary`) ; nil ⇒ l'accent.
    var edge: Color? = nil
    let surface: Color
    let rowFace: RowFace
    let preview: Preview

    var body: some View {
        GeometryReader { geometry in
            let rest = CGRect(origin: .zero, size: geometry.size)
            let slot = geometry.frame(in: .global)
            let from = ConversationPreviewMorph.sourceInSlot(source, slot: slot) ?? rest
            let grabY = ConversationPeekPullDown.grabY(grab, slot: slot, shift: geometry.frame(in: .named(ConversationPeekCardDrag.restSpace)).origin)
            let row = ConversationPeekPullDown.rowFrame(size: ConversationPeekPullDown.rowSize(source: source, cardWidth: rest.width), in: rest, grabY: grabY)
            // Calé en tête et à gauche : la face garde son avatar et son titre
            // pendant que le cadre se resserre, et l'aperçu tombe pile à sa place.
            ZStack(alignment: .topLeading) {
                rowFace
                    .frame(width: from.width, height: from.height)
                    .modifier(ConversationPreviewMorphFade(progress: progress, detach: detach, layer: .rowFace))
                preview
                    .frame(width: rest.width, height: rest.height, alignment: .top)
                    .modifier(ConversationPreviewMorphFade(progress: progress, detach: detach, layer: .preview))
                    .modifier(ConversationPreviewMorphCentering(progress: progress, detach: detach, from: from, to: rest, row: row))
            }
            .modifier(ConversationPreviewMorphFrame(progress: progress, detach: detach, from: from, to: rest, row: row,
                                                    accent: accent, edge: edge ?? accent, surface: surface))
        }
    }
}

/// Le cadre, le rayon, le fond et l'ombre de la carte, interpolés par SwiftUI
/// à chaque image du ressort : le contenu reste opaque à ce modificateur. La
/// traction (`detach`) comprime le cadre vers la ligne et rouvre ses coins de
/// rangée ; le fond et l'ombre restent, la ligne flotte au-dessus de la liste.
struct ConversationPreviewMorphFrame: ViewModifier, Animatable {
    var progress: CGFloat
    var detach: CGFloat
    let from: CGRect
    let to: CGRect
    let row: CGRect
    let accent: Color
    let edge: Color
    let surface: Color

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(progress, detach) }
        set { progress = newValue.first; detach = newValue.second }
    }

    func body(content: Content) -> some View {
        let frame = ConversationPeekPullDown.cardFrame(morph: progress, detach: detach, from: from, to: to, row: row)
        let faces = ConversationPeekPullDown.faceProgress(morph: progress, detach: detach)
        let radius = ConversationPreviewMorph.cornerRadius(progress: faces, from: MeeshyRadius.md, to: MeeshyRadius.xl)
        // La carte est UNE : l'aperçu qu'elle porte ne dessine ni découpe, ni
        // contour, ni ombre (`ConversationPreviewCardChrome`) ; posée, elle a
        // exactement les siens.
        let shape = RoundedRectangle(cornerRadius: radius, style: .circular)
        content
            .frame(width: frame.width, height: frame.height, alignment: .topLeading)
            .clipShape(shape)
            .overlay(
                ConversationPreviewMorphEdge(cornerRadius: radius, accent: accent, secondary: edge)
                    .opacity(ConversationPreviewMorph.opacity(of: .surface, progress: progress))
            )
            // Le fond et l'ombre de la carte au repos (celle de
            // `ConversationPreviewView`, que le découpage retient) naissent
            // avec elle. L'ombre suit la FORME, jamais le contenu : aucun rendu
            // hors écran des messages à chaque image du ressort.
            .background(
                shape.fill(surface)
                    .shadow(color: accent.opacity(MeeshyOpacity.medium), radius: 20, y: 10)
                    .opacity(ConversationPreviewMorph.opacity(of: .surface, progress: progress))
            )
            .position(x: frame.midX, y: frame.midY)
    }
}

/// L'aperçu, mis en page UNE fois à sa largeur de repos, se centre dans le
/// cadre du moment, interpolé image par image : la rangée est plus large que
/// la carte, et un aperçu calé à gauche se lisait décentré toute la naissance.
struct ConversationPreviewMorphCentering: ViewModifier, Animatable {
    var progress: CGFloat
    var detach: CGFloat
    let from: CGRect
    let to: CGRect
    let row: CGRect

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(progress, detach) }
        set { progress = newValue.first; detach = newValue.second }
    }

    func body(content: Content) -> some View {
        let frame = ConversationPeekPullDown.cardFrame(morph: progress, detach: detach, from: from, to: to, row: row)
        return content.offset(x: ConversationPeekPullDown.previewInset(frameWidth: frame.width, restWidth: to.width))
    }
}

/// L'opacité d'une face de la carte, interpolée image par image : la face de
/// la rangée revient quand la traction refait de la carte une ligne.
struct ConversationPreviewMorphFade: ViewModifier, Animatable {
    var progress: CGFloat
    var detach: CGFloat
    let layer: ConversationPreviewMorph.Layer

    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(progress, detach) }
        set { progress = newValue.first; detach = newValue.second }
    }

    func body(content: Content) -> some View {
        let faces = ConversationPeekPullDown.faceProgress(morph: progress, detach: detach)
        return content.opacity(ConversationPreviewMorph.opacity(of: layer, progress: faces))
    }
}

// MARK: - Le décrochage en ligne déplaçable (#18724)

/// La carte sous le doigt pendant la traction : elle résiste tant qu'elle
/// tient (`ConversationPeekPullDown.cardOffset`), puis, décrochée, suit le
/// doigt d'un ressort court — le saut vers le doigt au décrochage en est le
/// premier pas. Seules les images du geste reçoivent ce ressort : un retour
/// ou un retrait animés gardent le leur.
struct ConversationPeekCardDrag: ViewModifier {
    /// La carte AU REPOS, hors du décalage : la carte y lit ce que le geste
    /// l'a déplacée, pour garder la ligne sous le point saisi.
    nonisolated static let restSpace = "conversation.peek.card.rest"

    let offset: CGSize
    let isLatched: Bool
    let reduceMotion: Bool

    func body(content: Content) -> some View {
        content
            .offset(x: offset.width, y: ConversationPeekPullDown.cardOffset(translation: offset.height, isLatched: isLatched))
            .transaction(follow)
            .coordinateSpace(name: ConversationPeekCardDrag.restSpace)
    }

    private var follow: (inout Transaction) -> Void {
        let follow = ConversationPeekDetachMotion.follow(isLatched: isLatched, reduceMotion: reduceMotion)
        return { transaction in
            guard transaction.animation == nil, !transaction.disablesAnimations else { return }
            transaction.animation = follow
        }
    }
}

/// Les mouvements du décrochage : le ressort qui porte la ligne décrochée, et
/// le retour en aperçu d'une carte relâchée avant de décrocher. Sous Réduire
/// les animations, la ligne suit le doigt à l'image et le retour est un fondu.
nonisolated enum ConversationPeekDetachMotion {
    static func follow(isLatched: Bool, reduceMotion: Bool) -> Animation? {
        isLatched && !reduceMotion ? MeeshyAnimation.peekDetach : nil
    }

    static func returnAnimation(reduceMotion: Bool) -> Animation {
        reduceMotion ? MeeshyMotion.reducedFade : MeeshyAnimation.peekDetachReturn
    }

    /// Le retour reste annulable : un nouveau glissement le reprend où il en est.
    @MainActor
    static func animateReturn(_ body: () -> Void) {
        meeshyWithAnimation(MeeshyAnimation.peekDetachReturn, reduced: MeeshyMotion.reducedFade,
                            reduceMotion: ConversationPreviewEntranceMotion.isReducedNow, body)
    }
}

extension DragGesture.Value {
    /// La vitesse verticale du doigt, en points par seconde : servie dès
    /// iOS 17, retrouvée dans la fin prédite avant.
    var peekPullVelocity: CGFloat {
        guard #available(iOS 17.0, *) else {
            return ConversationPeekPullDown.velocity(translation: translation.height,
                                                     predictedEndTranslation: predictedEndTranslation.height)
        }
        return velocity.height
    }
}

/// Le menu n'apparaît qu'au seuil du morphisme, depuis le bas de la carte, sur
/// la fin du ressort ; avant, il ne prend aucun toucher.
struct ConversationPreviewMenuReveal: ViewModifier, Animatable {
    var progress: CGFloat
    let reduceMotion: Bool

    var animatableData: CGFloat {
        get { progress }
        set { progress = newValue }
    }

    func body(content: Content) -> some View {
        content
            .offset(y: ConversationPreviewMorph.menuRise(progress: progress, reduceMotion: reduceMotion))
            .opacity(Double(ConversationPreviewMorph.menuReveal(progress: progress)))
            .allowsHitTesting(ConversationPreviewMorph.showsMenu(progress: progress))
    }
}

/// Lit Réduire les animations dans l'environnement — ses deux moitiés — pour
/// l'overlay de `ConversationListView`, une extension qui ne peut pas déclarer
/// de propriété `@Environment`.
struct ConversationPreviewMotionReader<Content: View>: View {
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    @ViewBuilder let content: (Bool) -> Content

    var body: some View {
        content(MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion))
    }
}
