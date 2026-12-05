import XCTest
import CoreGraphics
@testable import MeeshyUI

final class StoryCanvasFramingTests: XCTestCase {

    private func viewport() -> CGSize { CGSize(width: 402, height: 874) }

    private func makeInput(
        viewport: CGSize? = nil,
        headerInset: CGFloat = 100,
        bottomInset: CGFloat = 320,
        sideInset: CGFloat = 0,
        state: StoryCanvasFraming.Presentation = .carded,
        cornerRadius: CGFloat = 22
    ) -> StoryCanvasFraming.Input {
        StoryCanvasFraming.Input(
            viewport: viewport ?? self.viewport(),
            headerInset: headerInset,
            bottomInset: bottomInset,
            sideInset: sideInset,
            state: state,
            cardedCornerRadius: cornerRadius
        )
    }

    func test_resolve_free_isIdentityNoCorners() {
        let r = StoryCanvasFraming.resolve(makeInput(state: .free))
        XCTAssertEqual(r.scale, 1, accuracy: 0.0001)
        XCTAssertEqual(r.offset, .zero)
        XCTAssertEqual(r.cornerRadius, 0, accuracy: 0.0001)
    }

    /// **`.immersive` est AJUSTÉ depuis le 2026-12-05** (#21966, directive
    /// porteur, `docs/product/meeshy-reader-modele.md` § « Les deux gestes du
    /// lecteur de stories » : « la scène n'est jamais agrandie en couverture :
    /// `immersive` et `free` rendent le même cadre ajusté, coins droits »).
    ///
    /// Ce témoin a exigé l'identité, puis — du 2026-09-16 (#6806) au
    /// 2026-12-05 — une COUVERTURE (`scale > 1`, la hauteur rendue égale à
    /// celle du viewport, la largeur débordant). Il est retourné plutôt que
    /// retiré, avec les deux dates : sans elles, le prochain qui lit « plus un
    /// point de sol au-dessus ni au-dessous » dans l'histoire du fichier
    /// remettra la couverture en croyant réparer. La scène rognée était le
    /// défaut ; les bandes sont habillées par le sol de l'hôte.
    func test_resolve_immersive_isFittedLikeFree_neverACover() {
        let immersive = StoryCanvasFraming.resolve(makeInput(state: .immersive))
        XCTAssertEqual(immersive.scale, 1, accuracy: 0.0001, "ajustée : jamais agrandie")
        XCTAssertEqual(immersive.offset, .zero)
        XCTAssertEqual(immersive.cornerRadius, 0, accuracy: 0.0001, "coins droits")
        XCTAssertEqual(immersive, StoryCanvasFraming.resolve(makeInput(state: .free)),
                       "`.immersive` et `.free` rendent le MÊME cadre")
    }

    /// **La scène tient ENTIÈRE** : largeur ET hauteur rendues ≤ viewport.
    ///
    /// Éprouvé sur les deux côtés du 9:16 (0,5625), parce qu'une couverture ne
    /// déborde que sur UN axe et que cet axe change avec le viewport : sur un
    /// écran plus ÉTROIT (iPhone 16 Pro, 0,460) c'est la largeur qui sortait,
    /// sur un écran plus LARGE (iPad, 0,75) c'est la hauteur. Un témoin posé sur
    /// un seul des deux laisserait revenir la couverture par l'autre.
    func test_resolve_immersive_theSceneFitsWhole_onNarrowerAndWiderViewports() {
        let viewports = [CGSize(width: 402, height: 874),    // plus étroit que 9:16
                         CGSize(width: 820, height: 1093),   // plus large que 9:16
                         CGSize(width: 1194, height: 834)]   // paysage, bien plus large
        for viewport in viewports {
            for state in [StoryCanvasFraming.Presentation.immersive, .free] {
                let r = StoryCanvasFraming.resolve(makeInput(viewport: viewport, state: state))
                let intrinsic = CanvasGeometry.aspectFitSize(in: viewport,
                                                             ratio: CanvasGeometry.portraitRatio)
                XCTAssertLessThanOrEqual(intrinsic.width * r.scale, viewport.width + 0.5,
                                         "\(state) dans \(viewport) : la largeur rendue déborde")
                XCTAssertLessThanOrEqual(intrinsic.height * r.scale, viewport.height + 0.5,
                                         "\(state) dans \(viewport) : la hauteur rendue déborde")
            }
        }
    }

    /// **Le COMPOSER n'est pas touché**, et c'est la moitié qui protège
    /// l'auteur : `.free` est aussi ce qu'il passe pendant le dessin et
    /// l'édition de texte. Y couvrir le viewport rognerait la scène qu'il est en
    /// train de composer — le contraire de « dessinable jusqu'aux angles ».
    func test_resolve_free_staysIdentity_soTheComposerIsNeverCropped() {
        let r = StoryCanvasFraming.resolve(makeInput(state: .free))
        XCTAssertEqual(r.scale, 1, accuracy: 0.0001)
    }

    func test_resolve_carded_shrinksAndRoundsCorners() {
        let r = StoryCanvasFraming.resolve(makeInput(state: .carded))
        XCTAssertLessThan(r.scale, 1)
        XCTAssertGreaterThan(r.scale, 0)
        XCTAssertEqual(r.cornerRadius, 22, accuracy: 0.0001)
    }

    func test_resolve_carded_symmetricInsets_sameCardSizeOwnVsOthers() {
        let own = StoryCanvasFraming.resolve(makeInput(headerInset: 100, bottomInset: 130))
        let others = StoryCanvasFraming.resolve(makeInput(headerInset: 100, bottomInset: 130))
        XCTAssertEqual(own.scale, others.scale, accuracy: 0.0001)
        XCTAssertEqual(own.offset.height, others.offset.height, accuracy: 0.0001)
        XCTAssertEqual(own.cornerRadius, others.cornerRadius, accuracy: 0.0001)
    }

    func test_resolve_carded_scaleMonotonicallyDecreasesWithBottomInset() {
        let small = StoryCanvasFraming.resolve(makeInput(bottomInset: 200)).scale
        let mid = StoryCanvasFraming.resolve(makeInput(bottomInset: 360)).scale
        let large = StoryCanvasFraming.resolve(makeInput(bottomInset: 520)).scale
        XCTAssertGreaterThan(small, mid)
        XCTAssertGreaterThan(mid, large)
    }

    func test_resolve_carded_collapsedSheet_scaleApproachesFull() {
        let r = StoryCanvasFraming.resolve(makeInput(headerInset: 0, bottomInset: 0))
        XCTAssertEqual(r.scale, 1, accuracy: 0.001)
    }

    func test_resolve_carded_sideInset_keepsHorizontalMargins() {
        // With a side inset the canvas card never spans the full viewport width — even with
        // a tiny bottom inset (drawer collapsed) — so it stays distinguished from the
        // viewport edges, and remains rounded (user spec 2026-06-02).
        let vp = viewport()
        let sideInset: CGFloat = 16
        let r = StoryCanvasFraming.resolve(
            makeInput(headerInset: 80, bottomInset: 40, sideInset: sideInset))
        let intrinsic = CanvasGeometry.aspectFitSize(in: vp)
        let cardWidth = intrinsic.width * r.scale
        XCTAssertLessThanOrEqual(cardWidth, vp.width - 2 * sideInset + 0.5,
                                 "card must keep horizontal margins (not full-bleed)")
        XCTAssertGreaterThan(r.cornerRadius, 0)
        XCTAssertLessThan(r.scale, 1)
    }

    func test_resolve_carded_fullSize_keepsRoundedCorners() {
        // "Rounded card, always" (user 2026-06-02): a carded canvas (any tool active) keeps
        // its rounded corners even when it fills the viewport — e.g. drawer collapsed to a
        // handle → scale≈1. Pre-fix the corner dropped to 0 once scale hit 1 → square
        // full-bleed canvas, which the user flagged ("ni les bordures arrondies").
        let r = StoryCanvasFraming.resolve(makeInput(headerInset: 0, bottomInset: 0))
        XCTAssertEqual(r.scale, 1, accuracy: 0.001)
        XCTAssertEqual(r.cornerRadius, 22, accuracy: 0.0001,
                       "a carded canvas stays rounded even at full size")
    }

    func test_resolve_carded_canvasBottomNeverBelowSheetTop() {
        let vp = viewport()
        let headerInset: CGFloat = 100
        let bottomInset: CGFloat = 360
        let r = StoryCanvasFraming.resolve(makeInput(headerInset: headerInset, bottomInset: bottomInset))
        let intrinsic = CanvasGeometry.aspectFitSize(in: vp)
        let presentedHeight = intrinsic.height * r.scale
        let centerY = vp.height / 2 + r.offset.height
        let canvasBottom = centerY + presentedHeight / 2
        let sheetTop = vp.height - bottomInset
        XCTAssertLessThanOrEqual(canvasBottom, sheetTop + 0.5)
    }

    func test_resolve_carded_canvasTopNeverAboveHeaderBottom() {
        let vp = viewport()
        let headerInset: CGFloat = 120
        let r = StoryCanvasFraming.resolve(makeInput(headerInset: headerInset, bottomInset: 360))
        let intrinsic = CanvasGeometry.aspectFitSize(in: vp)
        let presentedHeight = intrinsic.height * r.scale
        let centerY = vp.height / 2 + r.offset.height
        let canvasTop = centerY - presentedHeight / 2
        XCTAssertGreaterThanOrEqual(canvasTop, headerInset - 0.5)
    }

    func test_resolve_zeroViewport_returnsSafeIdentity() {
        let r = StoryCanvasFraming.resolve(makeInput(viewport: .zero, state: .carded))
        XCTAssertEqual(r.scale, 1, accuracy: 0.0001)
        XCTAssertEqual(r.offset, .zero)
        XCTAssertEqual(r.cornerRadius, 0, accuracy: 0.0001)
    }

    func test_isCarded_truthTable() {
        // **#8370 — la scène prend TOUT le viewport** (directive porteur
        // 2026-09-27, maquette `docs/product/composer-plein-ecran/`). Elle
        // supplante #4124 (2026-08-28), qui cardait le repos : « la scène est en
        // plein écran et le reste des contrôleurs sont par-dessus ». Au repos,
        // l'atelier n'est donc plus une carte ; les contrôles flottent dessus.
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: false, drawingActive: false, textActive: false, timelineActive: false),
                       "Au repos, la scène occupe le viewport — #8370 supplante #4124.")
        // Un PANNEAU qui réduit la zone visible carde toujours : la scène se
        // rétracte au-dessus de lui plutôt que de se faire recouvrir. C'est la
        // règle d'avant #4124, et `bandPresent` en redevient la raison.
        XCTAssertTrue(StoryCanvasFraming.isCarded(bandPresent: true, drawingActive: false, textActive: false, timelineActive: false),
                      "Une band déployée carde la scène au-dessus d'elle.")
        // Mode dessin IMMERSIF (user 2026-07-11) : plein écran, dessinable
        // jusqu'aux angles — et il l'emporte même band déployée.
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: false, drawingActive: true, textActive: false, timelineActive: false))
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: true, drawingActive: true, textActive: false, timelineActive: false),
                       "Le dessin est immersif même band déployée : il l'emporte sur le cardage.")
        // Édition texte (user 2026-07-28) : sortie anticipée, jamais un terme de
        // la disjonction — la band n'est pas `.hidden` quand l'éditeur s'ouvre
        // depuis la tuile Texte.
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: false, drawingActive: false, textActive: true, timelineActive: false))
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: true, drawingActive: true, textActive: true, timelineActive: false))
        XCTAssertFalse(StoryCanvasFraming.isCarded(bandPresent: true, drawingActive: true, textActive: true, timelineActive: true),
                       "l'édition texte l'emporte sur toutes les autres raisons")
        // Timeline (2026-07-14) : présentée par l'override de
        // ComposerControlsLayer pendant que la band reste `.hidden` — elle
        // carde par son propre terme.
        XCTAssertTrue(StoryCanvasFraming.isCarded(bandPresent: false, drawingActive: false, textActive: false, timelineActive: true))
    }

    // MARK: - readerPresentation (reader expand-on-hide truth-table)

    func test_readerPresentation_normalMode_chromeVisible_isCarded() {
        // Au repos en mode normal (chrome visible) → carte arrondie marginée.
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: false, chromeVisible: true),
            .carded)
    }

    func test_readerPresentation_normalMode_chromeHidden_isFree() {
        // Long-press masque le chrome → le canvas 9:16 est ajusté au viewport, entier.
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: false, chromeVisible: false),
            .free)
    }

    // MARK: - Alignement vertical (directive user 2026-07-04 : carte flush sous le header)

    func test_resolve_topAlignment_cardStartsAtRegionTop() {
        // sideInset large → contrainte LARGEUR active → mou vertical présent :
        // c'est le cas discriminant entre .center (mou réparti) et .top (flush).
        let viewport = CGSize(width: 402, height: 874)
        func cardTop(_ alignment: StoryCanvasFraming.VerticalAlignment) -> CGFloat {
            let input = StoryCanvasFraming.Input(
                viewport: viewport, headerInset: 131, bottomInset: 64,
                sideInset: 60, state: .carded, cardedCornerRadius: 22,
                verticalAlignment: alignment)
            let r = StoryCanvasFraming.resolve(input)
            let scaledH = CanvasGeometry.aspectFitSize(in: viewport).height * r.scale
            return viewport.height / 2 + r.offset.height - scaledH / 2
        }
        XCTAssertEqual(cardTop(.top), 131, accuracy: 0.5,
                       "flush sous le header — plus de vide au-dessus de la carte")
        XCTAssertGreaterThan(cardTop(.center), 131 + 20,
                             "le mode historique répartissait le mou en haut ET en bas")
    }

    func test_resolve_defaultAlignment_staysCenter() {
        let input = StoryCanvasFraming.Input(
            viewport: CGSize(width: 402, height: 874), headerInset: 131,
            bottomInset: 64, sideInset: 60, state: .carded, cardedCornerRadius: 22)
        XCTAssertEqual(input.verticalAlignment, .center,
                       "compat : les call sites existants (composer) gardent le centrage")
    }

    func test_resolve_landscapeTopAlignment_flushesUnderHeader() {
        // A landscape 16:9 canvas is width-constrained → short, leaving vertical
        // slack in the reduced region (sheet/keyboard up). `.top` must flush it
        // under the header (« canvas horizontal bouge entièrement vers le haut »),
        // not centre it with a gap above.
        let viewport = CGSize(width: 402, height: 874)
        let headerInset: CGFloat = 100
        func cardTop(_ alignment: StoryCanvasFraming.VerticalAlignment) -> CGFloat {
            let input = StoryCanvasFraming.Input(
                viewport: viewport, headerInset: headerInset, bottomInset: 300,
                state: .carded, cardedCornerRadius: 22,
                verticalAlignment: alignment,
                canvasRatio: CanvasGeometry.landscapeRatio)
            let r = StoryCanvasFraming.resolve(input)
            let scaledH = CanvasGeometry.aspectFitSize(in: viewport, ratio: CanvasGeometry.landscapeRatio).height * r.scale
            return viewport.height / 2 + r.offset.height - scaledH / 2
        }
        XCTAssertEqual(cardTop(.top), headerInset, accuracy: 0.5,
                       "landscape card must flush under the header with .top")
        XCTAssertGreaterThan(cardTop(.center), headerInset + 10,
                             "sanity: .center leaves a gap above the short landscape card")
    }

    // MARK: - Canvas paysage (fond 16:9 impose la forme horizontale)

    func test_resolve_landscapeRatio_cardIsSixteenNine() {
        let vp = viewport()
        let r = StoryCanvasFraming.resolve(StoryCanvasFraming.Input(
            viewport: vp, headerInset: 100, bottomInset: 320,
            state: .carded, cardedCornerRadius: 22,
            canvasRatio: CanvasGeometry.landscapeRatio))
        let intrinsic = CanvasGeometry.aspectFitSize(in: vp, ratio: CanvasGeometry.landscapeRatio)
        // La carte est le canvas 16:9 intrinsèque réduit par framing.scale : son
        // ratio présenté reste 16:9, et elle tient dans la région libre.
        XCTAssertEqual(intrinsic.width / intrinsic.height, 16.0 / 9.0, accuracy: 0.0001)
        XCTAssertGreaterThan(r.scale, 0)
        XCTAssertLessThanOrEqual(r.scale, 1)
    }

    func test_resolve_defaultRatio_isPortrait() {
        // Un `Input` sans `canvasRatio` explicite reste 9:16 — le comportement
        // par défaut « vertical » attendu pour toutes les stories existantes.
        let input = StoryCanvasFraming.Input(
            viewport: viewport(), headerInset: 100, bottomInset: 320,
            state: .carded, cardedCornerRadius: 22)
        XCTAssertEqual(input.canvasRatio, CanvasGeometry.portraitRatio, accuracy: 0.0001)
    }

    /// **La session plein écran rend `.immersive`** (#6806, nom gardé par #21966).
    ///
    /// Ce que le témoin gardait reste vrai et reste gardé : le canvas ne se
    /// RE-CARDE pas en session plein écran, quel que soit le chrome. Depuis
    /// #21966 `.immersive` ne se distingue plus de `.free` par le cadre (les
    /// deux sont ajustés) ; il nomme la session de LECTURE plein écran, que
    /// `.free` ne peut pas nommer puisque le composer le passe aussi.
    func test_readerPresentation_fullscreenSession_alwaysImmersive() {
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: true, chromeVisible: true),
            .immersive)
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: true, chromeVisible: false),
            .immersive)
    }

    /// **Hors session plein écran** : cardé au repos, ajusté plein bord sous
    /// l'appui long (chrome masqué, `.free`).
    func test_readerPresentation_outsideFullscreen_isUnchanged() {
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: false, chromeVisible: true),
            .carded)
        XCTAssertEqual(
            StoryCanvasFraming.readerPresentation(isFullscreenSession: false, chromeVisible: false),
            .free)
    }

    // MARK: - Alignement .bottom (carte paysage collée au sheet, user 2026-07-20)

    private func landscapeInput(_ align: StoryCanvasFraming.VerticalAlignment,
                                bottomInset: CGFloat = 320) -> StoryCanvasFraming.Input {
        StoryCanvasFraming.Input(
            viewport: CGSize(width: 402, height: 874),
            headerInset: 74, bottomInset: bottomInset, sideInset: 14,
            state: .carded, cardedCornerRadius: 22,
            verticalAlignment: align, canvasRatio: 16.0 / 9.0)
    }

    func test_resolve_bottomAlignment_landscape_cardBottomSitsAtRegionBottom() {
        // Une carte PAYSAGE `.bottom` colle son bord BAS à `regionBottom`
        // (= viewport.height − bottomInset), juste au-dessus du sheet.
        let bottomInset: CGFloat = 320
        let r = StoryCanvasFraming.resolve(landscapeInput(.bottom, bottomInset: bottomInset))
        let intrinsicH = 402.0 / (16.0 / 9.0)          // fit-par-largeur (16:9)
        let scaledH = intrinsicH * r.scale
        let cardBottom = 874.0 / 2 + r.offset.height + scaledH / 2
        XCTAssertEqual(cardBottom, 874.0 - bottomInset, accuracy: 0.5,
            "Carte paysage .bottom : bord bas au ras du sheet (regionBottom).")
    }

    func test_resolve_bottomVsCenter_landscape_bottomIsLower() {
        // `.bottom` place la carte PLUS BAS (offset y plus grand) que `.center`.
        let bottom = StoryCanvasFraming.resolve(landscapeInput(.bottom)).offset.height
        let center = StoryCanvasFraming.resolve(landscapeInput(.center)).offset.height
        XCTAssertGreaterThan(bottom, center,
            ".bottom colle la carte au sheet ; .center la remonte au milieu de la région.")
    }
}
