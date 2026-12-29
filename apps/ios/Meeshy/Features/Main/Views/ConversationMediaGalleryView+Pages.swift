import SwiftUI
import Combine
import AVKit
import MeeshySDK
import MeeshyUI

// MARK: - Les PAGES du plein écran
//
// Extraites de `ConversationMediaGalleryView.swift` (#4014). Elles étaient
// `private` — donc invisibles hors du fichier — et le deviennent `internal`
// par la seule mécanique de la découpe, exactement comme les 98 membres du
// meuble du composer au #4102. Ce n'est pas un relâchement choisi : c'est le
// prix, et il se paie une fois.
//
// Chaque page est PROPRIÉTAIRE de sa transformation (zoom, déplacement) et
// `Equatable` : c'est le cœur du budget de rendu de la galerie. La page image
// vit ici, la page vidéo dans `ConversationMediaGalleryView+PagesVideo.swift`
// (#22831), qui la suit dans l'unité.

// MARK: - Gallery Image Page (pinch-to-zoom, pan, vertical drag-to-dismiss)

/// Une page image de la galerie, PROPRIÉTAIRE de sa transformation.
///
/// C'est le point clé du correctif de fluidité : zoom et déplacement sont un
/// état LOCAL. Un pincement ne peut donc plus invalider la racine — et par elle
/// toutes les autres pages réalisées — à la fréquence d'affichage.
struct GalleryImagePage: View, Equatable {
    let attachment: MessageAttachment
    @Environment(\.captureShieldScope) private var captureScope
    /// **Le cadre de CETTE page**, résolu par `MediaStageFraming` (#6141). La
    /// page ne calcule aucune cote : elle reçoit celles du plateau, les mêmes
    /// que l'overlay pose une couche plus haut — c'est ce qui garantit que le
    /// texte se pose exactement sur l'image et non à côté.
    let stage: MediaStageFraming.Result
    /// **L'état d'immersion, pour les GESTES** (#6142). Le cadre en porte déjà
    /// les cotes, mais la règle du glissement a besoin de l'état lui-même : vers
    /// le haut, un doigt OUVRE le plein cadre depuis la carte et n'ouvre plus
    /// rien une fois dedans.
    let presentation: StagePresentation
    /// La page visible. Seule l'active répond aux gestes et rend l'image plein
    /// format en priorité ; les autres se contentent d'être prêtes.
    let isActive: Bool
    /// Dans la fenêtre de rendu : rend le média plein format. Hors fenêtre, la
    /// page ne rend qu'un aperçu léger — le décodage plein format est LIBÉRÉ.
    let rendersFullPixels: Bool
    let accessibilityLabel: String
    /// La page dit par quelle PORTE le doigt est passé ; l'hôte décide ce que
    /// la porte produit (`onEnterStage`, `+Presentation.swift`). Une page qui
    /// composerait elle-même l'état ferait une seconde écriture, et la
    /// distinction des portes deviendrait indécidable.
    let onEnterStage: (StageEntry) -> Void
    let onDismiss: () -> Void

    /// Les fermetures ne participent pas : elles n'encapsulent que des actions
    /// stables (franchir une porte, fermer). Comparer l'identité + les drapeaux
    /// de position suffit à décider d'un re-rendu.
    static func == (lhs: GalleryImagePage, rhs: GalleryImagePage) -> Bool {
        lhs.attachment.id == rhs.attachment.id
            && lhs.stage == rhs.stage
            && lhs.presentation == rhs.presentation
            && lhs.isActive == rhs.isActive
            && lhs.rendersFullPixels == rhs.rendersFullPixels
            && lhs.accessibilityLabel == rhs.accessibilityLabel
    }

    /// Échelle et panoramique, cumulés d'un geste à l'autre : la loi est au
    /// SDK (`MediaZoomState`), partagée avec l'image plein écran du profil.
    @State private var zoom = MediaZoomState()
    /// Le décalage du glissement de FERMETURE, distinct du panoramique : il ne
    /// vit que sur un média au repos.
    @State private var dragOffset: CGSize = .zero
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// Un fichier introuvable (404/410/refus) sort de l'état « chargement »
    /// vers un état dessiné avec « Réessayer » (#8141).
    @State private var loadPhase = GalleryImageLoadPhase()

    private static let dismissThreshold: CGFloat = 150
    /// Aperçu hors fenêtre : la VIGNETTE, décodée à une taille d'affichage
    /// modeste. Une page à ±2 n'est pas atteignable sans être traversée — elle
    /// n'a donc aucun pixel à fournir au zoom.
    private static let previewSize = CGSize(width: 320, height: 320)

    /// Le zoom **COMMIS** : ce que la page garde une fois le pincement fini.
    /// C'est lui qui décide du déplacement — le pan est un
    /// `highPriorityGesture` à 1 pt, et l'armer au milieu d'un pincement le
    /// ferait arbitrer contre la magnification à chaque image.
    private var isZoomed: Bool { zoom.isZoomed }

    /// **Le média est-il transformé MAINTENANT ?**
    ///
    /// `committedScale` ne s'écrit qu'en FIN de geste (`zoomGesture.onEnded`).
    /// Pendant le PREMIER pincement, `scale` bouge déjà pendant qu'il vaut
    /// encore 1 : l'appui long restait donc armé, et un pincement lent — doigts
    /// posés ≥ 0,4 s, moins de 10 pt de dérive sur le toucher suivi — franchissait
    /// la porte du plein cadre au milieu d'un zoom, pause comprise.
    ///
    /// La règle partagée dit « un média déjà TRANSFORMÉ a pris le doigt », pas
    /// « déjà commis » (`MediaStageGestures.longPressArmed`, SDK). Le prédicat
    /// qu'on lui remet lit donc l'état VIVANT, et le glissement du cadre se
    /// désarme avec lui : un pincement qui dérive de 30 pt vers le bas n'est pas
    /// une demande de fermeture.
    private var isTransformed: Bool { zoom.scale > 1 || zoom.isZoomed }

    private var motionReduced: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// Le panoramique du zoom plus la traîne de fermeture.
    private var displayedOffset: CGSize {
        CGSize(width: zoom.offset.width + dragOffset.width, height: zoom.offset.height + dragOffset.height)
    }

    private var thumbnailURL: String? {
        attachment.thumbnailUrl?.isEmpty == false ? attachment.thumbnailUrl : nil
    }

    private var hasRenderableSource: Bool {
        !attachment.fileUrl.isEmpty || thumbnailURL != nil || attachment.thumbHash != nil
    }

    /// Le plein format n'arrivera pas, et rien sur l'appareil ne peut le remplacer (#26656).
    private var isUnavailable: Bool {
        loadPhase.isFailed && GalleryImageSource.sharpestOnDevice(for: attachment) == nil
    }

    /// Glyphe d'état-vide décoratif ≥40pt figé (doctrine 74i/86i). Partagé par
    /// les deux cas « rien à afficher » : aucune source exploitable du tout
    /// (`hasRenderableSource == false`), et — dans la fenêtre de rendu —
    /// `FullscreenImageSource.resolve` qui rend `nil` (aucune URL plein
    /// format malgré une source partielle, ex. thumbHash seul).
    private var emptyStateGlyph: some View {
        Image(systemName: "photo")
            .meeshyScaledFont(MeeshyIconSize.hero)
            .foregroundStyle(Color.white.opacity(MeeshyOpacity.medium))
            .accessibilityHidden(true)
    }

    /// #9574 — la page d'une pièce protégée se rend dans la couche sécurisée ;
    /// la portée est posée par l'hôte de la galerie.
    var body: some View {
        // Agrandie, l'image garde le doigt : glisser la déplace dans la page,
        // jamais vers la voisine (#21750).
        pageBody.captureShield(captureScope.shields(attachment.id))
            .pagerSwipeLocked(isActive && isTransformed)
    }

    @ViewBuilder
    private var pageBody: some View {
        // **Le cadre arrondi** (#6141), et son hors-champ HABILLÉ (#6143) : le
        // fond est celui du CADRE, pas de l'écran — au-delà de lui c'est le
        // plateau qui se voit. Il porte le ThumbHash flouté du média quand
        // celui-ci en a un, le noir sinon.
        // #10352 — le cadre se plie au conteneur que la page reçoit RÉELLEMENT.
        FittedMediaStage(stage: stage) { stage in
            ZStack {
                MediaStageBackdrop(
                    source: MediaGalleryStage.backdrop(stage: stage,
                                                       thumbHash: attachment.thumbHash)
                )

                if hasRenderableSource, rendersFullPixels, isUnavailable {
                    GalleryMediaUnavailableView(onRetry: { loadPhase.retry() })
                } else if hasRenderableSource {
                    imageLayer
                        /*
                         **LA TAILLE VIENT DU SOLVEUR, PAS D'UN `.aspectRatio`**
                         (retour porteur 2026-09-13 : « ça zoom trop au point où on
                         ne voit plus tout le contenu »).

                         `MediaStageFraming.Result` rend DEUX tailles : `frame`, le
                         cadre, et `media`, le média ajusté par un `aspectFit` dont
                         le doc-comment promet « jamais de rognage, jamais
                         d'étirement ». **`media` n'était lu par AUCUNE vue** —
                         mesuré : zéro occurrence dans tout le dépôt. La loi
                         calculait juste, et personne ne l'écoutait.

                         Ce qui tenait lieu de contrainte était le
                         `.aspectRatio(contentMode: .fit)` posé ici. Il ne portait
                         pas sur l'image : `imageLayer` rend un
                         `ProgressiveCachedImage`, dont le corps est un `ZStack` de
                         quatre branches (plein format / vignette / thumbHash /
                         `Color.clear`). Un `.aspectRatio` sans ratio explicite
                         déduit celui de la vue qu'il enveloppe — et un `ZStack`
                         dont une branche est un `Color.clear` n'a pas le ratio de
                         l'image qu'il montre. Le média se posait donc au cadre, et
                         en plein cadre — où le cadre EST l'écran — une image très
                         haute débordait par le haut et par le bas.

                         Reproduit au simulateur avec un témoin 600×2400 portant
                         trois repères : en mode CADRÉ les trois se voyaient ; en
                         PLEIN CADRE, « HAUT » et « BAS » disparaissaient et seul
                         « MILIEU » subsistait.
                         > Une loi qui calcule une valeur que personne ne lit ne
                         > protège de rien — et elle est PIRE qu'absente, parce que
                         > son existence et ses tests donnent l'illusion que la
                         > question est réglée. `MediaGalleryStageGeometryTests`
                         > éprouvait `aspectFit` et passait ; le pixel, lui, était
                         > rogné.
                         La taille est désormais posée en dur depuis `stage.media`.
                         Le non-rognage devient une propriété de CONSTRUCTION : le
                         cadre proposé a exactement le ratio de l'image, donc
                         `.resizable()` le remplit sans déborder ni déformer. Le
                         `.aspectRatio` est retiré — le garder ferait deux sources
                         pour une même décision, dont une inopérante.
                        */
                        .frame(width: stage.media.width, height: stage.media.height)
                        .scaleEffect(zoom.scale)
                        .offset(displayedOffset)
                        .gesture(zoomGesture, including: isActive ? .all : .none)
                        .highPriorityGesture(panGesture, including: isActive && isZoomed ? .all : .none)
                        // Sans label, l'image plein écran est un élément VoiceOver muet quand
                        // on balaie la galerie. Caption si fournie, sinon libellé générique.
                        .accessibilityLabel(accessibilityLabel)
                        .accessibilityAddTraits(.isImage)
                } else {
                    emptyStateGlyph
                }
            }
            .frame(width: stage.frame.width, height: stage.frame.height)
            .clipShape(RoundedRectangle(cornerRadius: stage.cornerRadius, style: .continuous))
        }
        .contentShape(Rectangle())
        // **Le glissement appartient au CADRE, pas au média ajusté.** Il était
        // monté sur `imageLayer`, c'est-à-dire sur la vue déjà `.fit` : il ne
        // couvrait donc que le média, jamais le hors-champ — alors que le cadre
        // letterboxe par CONSTRUCTION dès que le plancher de 330 pt mord (une
        // 16:9 rend ~206 pt de média dans 330 pt de cadre, soit ~124 pt de
        // bandes). Le haut n'y ouvrait rien et le bas n'y fermait rien, pendant
        // que l'appui long et les deux taps, montés ici, y répondaient ; et une
        // page SANS source exploitable ne se fermait plus du tout au doigt.
        // La page vidéo le monte sur son conteneur depuis #6142 — « la vidéo et
        // l'image ne peuvent pas répondre différemment au même geste » est une
        // phrase de son doc-comment, pas une intention.
        .gesture(stageDragGesture, including: isActive && !isTransformed ? .all : .none)
        .gesture(longPressGesture, including: longPressArmed ? .all : .none)
        // **Les deux taps vivent sur la MÊME vue, le double déclaré en
        // premier** (#6142). Le tap ne bascule plus seulement du chrome : il
        // emporte le CADRAGE. Laissés sur deux vues distinctes — le double sur
        // l'image, le simple sur le conteneur — un double tap de zoom aurait
        // aussi franchi la porte, et le média aurait sauté deux fois. Réunis et
        // dans cet ordre, SwiftUI diffère le simple le temps de la fenêtre du
        // double : la latence est le prix, et elle coûte moins cher qu'un
        // cadrage qui change quand on voulait agrandir.
        .onTapGesture(count: 2) { toggleZoom() }
        .onTapGesture { onEnterStage(.tap) }
        .accessibilityAction(named: Text(String(localized: "a11y.post.media.open.hint", bundle: .main))) { onEnterStage(.tap) }
        .accessibilityAction(named: Text(String(localized: "a11y.main.gallery.zoomToggle", bundle: .main))) { toggleZoom() }
        .adaptiveOnChange(of: isActive) { _, active in
            guard !active else { return }
            resetTransform()
        }
    }

    /// L'URL servie DANS la fenêtre : la variante élue, avec repli sur
    /// l'original puis sur la vignette. Écrit en retours anticipés — un
    /// ternaire imbriqué mêlant `String` et `String?` se lit mal.
    private var fullPixelURL: String? {
        let selected = GalleryImageSource.fullscreenURL(for: attachment)
        if !selected.isEmpty { return selected }
        if !attachment.fileUrl.isEmpty { return attachment.fileUrl }
        return thumbnailURL
    }

    /// Hors fenêtre de rendu on ne monte JAMAIS l'URL plein format : c'est ce
    /// qui borne le nombre d'images décodées vivantes, quel que soit le nombre
    /// de médias traversés. La bascule se produit à ±2 pages — jamais à
    /// l'écran, donc jamais visible.
    ///
    /// Corrigé (#3895) : `mount == nil` — aucune URL plein format exploitable
    /// — est géré EXPLICITEMENT (glyphe d'état vide), jamais laissé fuiter en
    /// `ProgressiveCachedImage(fullUrl: nil)` via l'optional-chaining : sans
    /// `fullUrl`, le `.task` de chargement n'a jamais rien à charger et le
    /// placeholder (`ProgressView`) tourne pour toujours. Et tant que le plein
    /// format n'est pas résident, la vignette SERVEUR (centaines de px) reste
    /// un étage de CHARGEMENT — jamais l'étage final, `fullUrl` reste le plein
    /// format forcé — pour ne pas régresser vers un thumbHash ~32px étiré
    /// plein écran pendant le téléchargement sur lien lent. Une variante déjà
    /// sur l'appareil passe avant elle : c'est l'image que la carte montrait.
    @ViewBuilder
    private var imageLayer: some View {
        if rendersFullPixels {
            // Feature 3 : plein format NET — résident ⇒ tel quel ; sinon chargé
            // (forcé, geste manuel), la vignette serveur en fond le temps du
            // téléchargement, jamais comme étage final.
            let mount = FullscreenImageSource.resolve(
                fullURL: fullPixelURL,
                thumbHash: attachment.thumbHash,
                isFullResident: fullPixelURL.map(FullscreenImageSource.isResident) ?? false
            )
            if let mount {
                let attempt = loadPhase.attempt
                let thumbnailURL = mount.isResident ? nil : GalleryImageSource.sharpestOnDevice(for: attachment) ?? self.thumbnailURL
                AnimatedAttachmentImage(mimeType: isActive ? attachment.mimeType : "",
                                        fileUrl: attachment.fileUrl,
                                        pointSize: max(stage.media.width, stage.media.height),
                                        explicitOpen: true, contentMode: .fit) {
                    ProgressiveCachedImage(
                        thumbHash: mount.backdropThumbHash,
                        thumbnailUrl: mount.isResident ? nil : thumbnailURL,
                        fullUrl: mount.fullURL,
                        autoLoad: true,
                        onFullImageFailure: { loadPhase.fail(attempt: attempt) },
                        thumbnailStage: .elected
                    ) {
                        ProgressView().tint(.white)
                    }
                }
                .id(attempt)
            } else {
                emptyStateGlyph
            }
        } else {
            ProgressiveCachedImage(
                thumbHash: attachment.thumbHash,
                thumbnailUrl: thumbnailURL,
                fullUrl: thumbnailURL,
                targetSize: Self.previewSize
            ) {
                Color.black
            }
        }
    }

    // MARK: Gestures

    private var zoomGesture: some Gesture {
        MagnificationGesture()
            .onChanged { value in
                zoom = zoom.pinching(value)
            }
            .onEnded { _ in
                meeshyWithMotion(.rise, reduceMotion: motionReduced) { zoom = zoom.pinchEnded() }
            }
    }

    /// Déplacement quand l'image est zoomée. En `highPriorityGesture` : sans
    /// cela le `ScrollView` de pagination gagne l'arbitrage horizontal et
    /// l'utilisateur ne peut pas atteindre les bords d'une image agrandie.
    private var panGesture: some Gesture {
        DragGesture(minimumDistance: 1)
            .onChanged { value in zoom = zoom.panning(value.translation) }
            .onEnded { _ in zoom = zoom.panEnded() }
    }

    /// **Le glissement vertical, DEUX sens et deux sens seulement** (#6142).
    ///
    /// `minimumDistance: 30` est délibéré et inchangé : il laisse la pagination
    /// horizontale gagner l'arbitrage. Ce qui change est la décision de fin de
    /// course, qui ne se prend plus sur `abs(height)` — cette valeur absolue
    /// rendait la fermeture identique dans les deux sens, et la loi donne
    /// maintenant le HAUT à l'entrée en plein cadre. La règle est au SDK, donc
    /// les quatre surfaces du lot la partageront sans la réécrire.
    private var stageDragGesture: some Gesture {
        DragGesture(minimumDistance: 30)
            .onChanged { value in
                guard resolveDrag(value.translation) != .ignored else { return }
                dragOffset = CGSize(width: 0, height: value.translation.height)
            }
            .onEnded { value in
                switch resolveDrag(value.translation) {
                case .dismisses:
                    onDismiss()
                case .entersFull:
                    meeshyWithMotion(.rise, reduceMotion: motionReduced) { dragOffset = .zero }
                    onEnterStage(.swipeUp)
                case .follows, .ignored:
                    meeshyWithMotion(.rise, reduceMotion: motionReduced) { dragOffset = .zero }
                }
            }
    }

    private func resolveDrag(_ translation: CGSize) -> MediaStageGestures.DragOutcome {
        MediaStageGestures.resolveDrag(translation: translation,
                                       presentation: presentation,
                                       threshold: Self.dismissThreshold)
    }

    /// **L'appui long cède au déplacement d'un média AGRANDI.** Ce dernier est
    /// monté en `highPriorityGesture` à 1 pt de distance minimale : les armer
    /// ensemble ferait décider la première dérive d'un point laquelle gagne.
    private var longPressArmed: Bool {
        MediaStageGestures.longPressArmed(isActive: isActive, isTransformed: isTransformed)
    }

    /// `maximumDistance` borne la dérive tolérée : au-delà, l'appui long échoue
    /// et le doigt appartient de nouveau au glissement — c'est ce qui laisse la
    /// porte du haut atteignable sans lâcher.
    private var longPressGesture: some Gesture {
        LongPressGesture(minimumDuration: 0.4, maximumDistance: 10)
            .onEnded { _ in onEnterStage(.longPress) }
    }

    private func toggleZoom() {
        meeshyWithMotion(.rise, reduceMotion: motionReduced) { zoom = zoom.doubleTapped() }
    }

    private func resetTransform() {
        guard zoom != MediaZoomState() || dragOffset != .zero else { return }
        zoom = MediaZoomState()
        dragOffset = .zero
    }
}

