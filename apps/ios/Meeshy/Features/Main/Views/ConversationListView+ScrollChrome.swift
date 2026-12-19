import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Ligne d'épinglage des stickers (LWS-6/I-063bis)

/// Le CHROME de défilement de la liste, posé sur le conteneur de défilement
/// et jamais dans son contenu : la ligne d'épinglage des stickers (inset
/// sous la barre repliée + sa position mesurée pour la pilule), la mesure de
/// la colonne, le clavier qui se retire au geste, et l'hôte d'élection de la
/// focus card. Les magasins arrivent PAR RÉFÉRENCE — rien ici ne lit le
/// défilement ni l'élu, donc rien ne ré-évalue le body de la liste.
struct ConversationListScrollChrome: ViewModifier {
    let sectionPositionRegistry: LentilleSectionPositionRegistry
    @Binding var listColumnSize: CGSize
    let scrollOffsetRelay: ScrollOffsetRelay
    let focusCandidateRegistry: LentilleFocusCandidateRegistry
    let focusElection: LentilleFocusElection
    let sceneActivity: LentilleSceneActivity

    /// Hauteur retirée à la région visible du défilement pour que les stickers
    /// épinglés se posent SOUS le chrome de tête au lieu de disparaître
    /// derrière lui. Vaut la hauteur du chrome ÉPINGLÉ une fois défilé : la
    /// barre repliée (44) et, sous elle, la bande compacte de stories (48) —
    /// `pinnedChromeHeight`, la métrique que le header et la bande consomment
    /// eux-mêmes, jamais un nombre recopié ici. À la seule hauteur de la barre,
    /// le sticker épinglé passait SOUS la bande (chevauchement
    /// « P[avatar]ANCIEN »). `0` sous drapeau OFF : ni inset, ni décalage.
    private static var stickyHeaderInset: CGFloat {
        LentilleFeatureFlag.isLentilleListEnabled ? CollapsibleHeaderMetrics.pinnedChromeHeight : 0
    }

    /// Padding de contenu RESTANT, pour que la position de repos de la liste ne
    /// bouge pas d'un point : ce que l'inset prend à la région visible, ce
    /// padding cesse de le prendre au contenu. Somme constante =
    /// `expandedHeight`, drapeau ON comme OFF.
    ///
    /// Sous drapeau ON il est NÉGATIF (64 − 92), et c'est voulu (#24573) : le
    /// titre et ses actions ne cèdent plus leur rangée à la bande, donc le
    /// chrome épinglé dépasse l'en-tête au repos. Le contenu remonte de la
    /// différence pour reposer au ras de l'en-tête déployé ;
    /// `MeeshyRefreshableScroll` rapporte ce repos à 0
    /// (`MeeshyScrollRestGeometry`).
    static var contentTopPadding: CGFloat {
        CollapsibleHeaderMetrics.expandedHeight - stickyHeaderInset
    }

    func body(content: Content) -> some View {
        content
            // LIGNE D'ÉPINGLAGE (LWS-6/I-063bis). Un `LazyVStack(pinnedViews:)`
            // épingle au bord haut de la RÉGION VISIBLE de son ScrollView. Ici
            // ce bord est couvert par `ConversationListHeaderOverlay` : sans
            // inset, le sticker épinglé se rangeait DERRIÈRE la barre — la
            // restructuration I-062 était juste et son effet invisible.
            // `safeAreaInset` réduit la région visible du ScrollView interne :
            // la ligne d'épinglage descend sous la barre repliée ET sa bande.
            // Drapeau OFF : R-a — le modificateur lui-même n'est PAS monté
            // (`LentilleStickyHeaderInsetModifier.isEnabled == false` ⇒
            // `content` renvoyé tel quel), zéro modificateur ajouté. La somme
            // inset + `contentTopPadding` reste `expandedHeight` dans les deux
            // cas.
            .modifier(LentilleStickyHeaderInsetModifier(
                isEnabled: LentilleFeatureFlag.isLentilleListEnabled,
                height: Self.stickyHeaderInset
            ))
            // Ligne d'épinglage des stickers, en coordonnées GLOBALES : bord
            // haut de la région visible du défilement (safe area comprise)
            // plus l'inset collant. Mesurée sur le CONTENEUR — qui ne bouge
            // pas au défilement, donc zéro écriture par tick — et lue par la
            // pilule pour nommer la section réellement épinglée.
            .onGeometryChange(for: CGFloat.self) { proxy in
                proxy.frame(in: .global).minY + proxy.safeAreaInsets.top
            } action: { visibleTop in
                sectionPositionRegistry.registerPinLine(visibleTop + Self.stickyHeaderInset)
            }
            .onGeometryChange(for: CGSize.self) { $0.size } action: { listColumnSize = $0 }
            .scrollDismissesKeyboard(.interactively)
            // ÉLECTION DE LA FOCUS CARD (LWS-8/I-070). Posé sur le conteneur,
            // APRÈS l'inset sticky : l'hôte mesure le bas de la région visible du
            // défilement, la seule ancre de la bande de focus (§4.2). Il ne rend
            // rien, n'intercepte rien, et n'ajoute AUCUN observateur — il s'abonne
            // au relais d'offset qui publiait déjà, comme le header et la pilule.
            .overlay { focusElectionOverlay }
    }

    /// Drapeau OFF ⇒ AUCUN hôte d'élection : ni mesure, ni carte (LWS-8/I-070).
    /// Sous ON, l'hôte est posé sur le CONTENEUR de défilement, jamais dans son
    /// contenu — c'est la seule position d'où le bas de la région visible se
    /// mesure, et il ne défile pas avec les rangs. `LentilleFocusElectionHost`
    /// reste purement observationnel : il ne rend rien de visible et
    /// n'intercepte aucun geste — c'est `LentilleFocusCardHost` (I-071,
    /// `Lens/Mode/LentilleFocusCard.swift`) qui peint la carte à la
    /// position qu'il publie, dans le MÊME overlay, sur le magasin
    /// `focusElection` passé par référence (ce body ne lit jamais l'élu
    /// lui-même — l'hôte de la carte le lit dans SON fichier à lui).
    @ViewBuilder
    private var focusElectionOverlay: some View {
        if LentilleFeatureFlag.isLentilleListEnabled {
            LentilleFocusElectionHost(
                relay: scrollOffsetRelay,
                registry: focusCandidateRegistry,
                election: focusElection
            )
            // `LentilleFocusCardHost` a vécu ICI jusqu'au 2026-08-23 : il
            // peignait la carte de magnification par-dessus la rangée élue.
            // Retiré — la magnification vit désormais DANS la rangée
            // (`LentilleMagnifiableRow` → `LentilleConversationRow
            // .magnification`), seule position d'où elle peut à la fois
            // porter des pastilles actionnables et laisser à la rangée son
            // swipe, son glisser-déposer et son appui long. Voir l'en-tête de
            // `Lens/Mode/LentilleFocusCard.swift`.
            // Scène (2026-08-21) : un consommateur de plus du MÊME relais —
            // niveau d'activité lu par les rangées et par la carte.
            LentilleSceneActivityHost(relay: scrollOffsetRelay, scene: sceneActivity)
        }
    }
}
