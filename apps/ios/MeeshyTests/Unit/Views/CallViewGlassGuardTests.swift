import XCTest
@testable import Meeshy

/// #8459 — la pilule est UN bloc de verre réel (iOS 26). #17327 — les actions du
/// `(…)` s'y déploient au-dessus de la rangée de base EN GROUPE ; à deux, elles
/// sortent en deux rails sur les bords et la pilule ne grandit pas.
/// #17323 — chaque bouton y est lui-même un Liquid Glass interactif (iOS 26) ou
/// le verre dessiné de `adaptiveLiquidGlass` (iOS 16 à 25) ; Fin reste rouge.
/// #8435 — le bouton PiP quitte le plein écran par le même chemin que le glissé.
@MainActor
final class CallViewGlassGuardTests: XCTestCase {

    private func callViewCode() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.callViewSource())
    }

    private func block(_ start: String, until end: String, in code: String) throws -> String {
        let from = try XCTUnwrap(code.range(of: start), "\(start) introuvable — la garde ne mesurerait rien")
        let to = try XCTUnwrap(code.range(of: end, range: from.upperBound ..< code.endIndex), "\(end) introuvable")
        return String(code[from.upperBound ..< to.lowerBound])
    }

    /// #17323 — un bouton de la pilule est un verre à lui : le traitement vient
    /// de la loi pure `CallButtonGlassRule`, jamais d'un disque dessiné.
    func test_pillGlyph_isAnInteractiveGlassDisc_chosenByThePureRule() throws {
        let glyph = try block("struct CallPillGlyph: View {", until: "struct CallPillButtonLabel", in: try callViewCode())
        XCTAssertTrue(glyph.contains(".modifier(CallButtonGlassModifier(kind: kind, diameter: diameter))"))
        XCTAssertFalse(glyph.contains("CallButtonFill.color"), "Plus de disque dessiné sous le glyphe")
        XCTAssertFalse(glyph.contains("Color.white.opacity(0.16)"))
        XCTAssertTrue(glyph.contains("CallButtonGlassRule.treatment("), "Le toucher dessiné ne reste que là où le verre ne réagit pas seul")
    }

    func test_buttonGlass_noFlatTranslucentDiscRemains_andEndStaysRed() throws {
        let glass = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallControlGlass.swift")
        )
        XCTAssertFalse(glass.contains("Color.white.opacity(0.16)"))
        XCTAssertFalse(glass.contains("static func color(for kind: CallPillButtonKind)"), "Le disque plat par état a quitté l'écran d'appel")
        let modifier = try block("struct CallButtonGlassModifier: ViewModifier {", until: "\n}\n", in: glass)
        XCTAssertTrue(modifier.contains(".callControlGlass(diameter: diameter"), "Le verre neutre est celui de l'en-tête : adaptiveLiquidGlass interactif")
        XCTAssertTrue(modifier.contains(".endCallGlass(diameter: diameter)"), "Fin reste rouge")
        let endGlass = try block("func endCallGlass(diameter: CGFloat) -> some View {", until: "\n    }\n", in: glass)
        XCTAssertTrue(endGlass.contains(".adaptiveGlassProminent(in: Circle(), tint: MeeshyColors.error)"))
        let anchor = try XCTUnwrap(AppSourceGuard.unitURLs("Meeshy/Features/Call/Views/CallModeCarousel.swift").first)
        let directory = anchor.deletingLastPathComponent()
        for url in try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        where url.pathExtension == "swift" {
            let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            XCTAssertFalse(code.contains("CallButtonFill.color("), "\(url.lastPathComponent) : un disque plat par état")
            XCTAssertFalse(code.contains("Color.white.opacity(0.16)"), "\(url.lastPathComponent) : plus aucun disque translucide dessiné dans la vue d'appel (#17323)")
        }
    }

    /// #8459 · #8550 — UN seul bloc de verre réel : la pilule ; en groupe, les
    /// familles OU le panneau ouvert s'y déploient, au-dessus de la rangée de
    /// base, sans second bloc. #8578 — le panneau REMPLACE les rangées : jamais
    /// les deux à la fois. #17327 — c'est la loi pure `CallControlsDisposition` qui
    /// dit si la pilule se déplie (groupe, ou option dessinée dedans), jamais une
    /// bascule locale.
    func test_groupActions_unfoldInsideTheSingleGlassBlock_aboveTheBaseRow() throws {
        let code = try callViewCode()
        let pill = try block("var callControlsPill: some View {", until: "var pillHairline: some View", in: code)
        XCTAssertEqual(pill.components(separatedBy: ".callControlsGlass(in:").count - 1, 1, "Un seul verre pour tout le bloc")
        let panel = try XCTUnwrap(pill.range(of: "panelRows(panel)"))
        let families = try XCTUnwrap(pill.range(of: "familyRows(disposition.pillRows(actions, layer: layer))"))
        let base = try XCTUnwrap(pill.range(of: "baseRow"))
        let glass = try XCTUnwrap(pill.range(of: ".callControlsGlass(in:"))
        XCTAssertTrue(pill.contains("let unfoldsAbove = text.hasBaseRow && disposition.unfoldsPill(for: layer)"), "La pilule se déplie par la loi, pas par l'état seul du (…)")
        XCTAssertTrue(pill.contains("if unfoldsAbove {"), "Le même prédicat dessine les rangées et donne la borne (#17935)")
        XCTAssertTrue(pill.contains("let disposition = controlsDisposition"))
        XCTAssertTrue(pill.contains("if let panel = layer.pillPanel {"), "Le panneau se lit dans CallScreenLayer")
        let alternative = String(pill[panel.upperBound ..< families.lowerBound])
        XCTAssertTrue(alternative.contains("} else {"), "Le panneau REMPLACE les familles, il ne s'empile pas (#8578)")
        XCTAssertLessThan(families.lowerBound, base.lowerBound)
        XCTAssertLessThan(base.lowerBound, glass.lowerBound, "Le verre enveloppe les rangées ET la rangée de base")
        XCTAssertFalse(pill.contains("isGroupStage ?"), "La disposition vient de la loi pure, jamais d'une bascule locale")
        XCTAssertFalse(pill.contains("railActionButton"), "Les boutons des rails sont ceux des rails, pas ceux de la pilule")
        XCTAssertFalse(code.contains("callLegibilityVeil"), "Plus de voile non vitré : le bloc est du verre")
        XCTAssertFalse(code.contains("CallReactionPalette"), "La palette flottante a rejoint la pilule")
    }

    /// #17327 — À DEUX, deux rails verticaux sur les bords : « mon image » à
    /// gauche, « l'appel » à droite, centrés verticalement, chacun UNE capsule de
    /// verre qui porte les mêmes boutons que les rangées. La garde d'avant
    /// interdisait tout rail (#8459) ; la directive porteur du 2026-11-09 a retiré
    /// cet interdit : à deux, les rails sont IMPOSÉS, à plusieurs ils sont bannis.
    func test_duoActions_comeOutAsTwoEdgeRails_chosenByThePureLaw() throws {
        let code = try callViewCode()
        let rails = try block("var callActionRails: some View {", until: "private func actionRail(", in: code)
        XCTAssertTrue(rails.contains("controlsDisposition.railRows(currentActionSet, layer: layer)"), "Les rails se lisent dans la loi : rien en groupe")
        XCTAssertTrue(rails.contains("CallRailsLayout.bottomClearance("), "Centrés sur toute la hauteur en paysage, au-dessus de la pilule en portrait")
        XCTAssertTrue(rails.contains("alignment: side == .leading ? .leading : .trailing"), "Mon image ouvre la marche, l'appel la ferme, retournés en droite à gauche")
        XCTAssertTrue(rails.contains("AsyncRenderRow(id: row.family"), "Construits sur le fil principal (#9456)")
        XCTAssertTrue(rails.contains(".callChromeVisibility(isChromeVisible)"), "Les rails se rangent avec l'en-tête et la pilule")
        XCTAssertTrue(rails.contains(".animation(disclosureAnimation, value: rows)"), "Un rail apparu ou parti suit le (…), jamais d'un coup")
        let rail = try block("private func actionRail(", until: "private struct CallRailSlide", in: code)
        XCTAssertEqual(rail.components(separatedBy: ".callControlsGlass(in: Capsule())").count - 1, 1, "UNE capsule de verre par rail, l'atome adaptatif")
        XCTAssertTrue(rail.contains("railActionButton(action)"), "Les boutons sont ceux des rangées : même verre, mêmes libellés VoiceOver")
        XCTAssertTrue(rail.contains("AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing)"), "Les disques voisins se composent ensemble")
        XCTAssertTrue(rail.contains("ViewThatFits(in: .vertical)"), "Trop haut, un rail défile au lieu de déborder")
        XCTAssertTrue(rail.contains("CallControlsCopy.familyTitle(row.family)"), "VoiceOver nomme le rail")
        XCTAssertFalse(rail.contains(".adaptiveGlass("), "Aucun verre dessiné à la main dans la vue")
        let slideStart = try XCTUnwrap(code.range(of: "private struct CallRailSlide: ViewModifier {"))
        let slide = String(code[slideStart.upperBound...])
        XCTAssertTrue(slide.contains("CallRailsLayout.slideOffset("), "Le rail entre et sort par SON bord de l'écran")
        XCTAssertTrue(slide.contains("layoutDirection == .rightToLeft"), "Retourné en écriture de droite à gauche")
        XCTAssertTrue(code.contains("guard !reduceMotion else { return .opacity }"), "Réduire les animations : un fondu")
        XCTAssertTrue(code.contains("callEdgeControls\n"), "Les rails sont montés dans l'appel établi")
    }

    /// #17327 — « Une seule forme par disposition » : plus aucune commande de ma
    /// caméra autour de ma vignette ni en haut au centre, ni aucune rangée du
    /// (…) qui doublerait le rail gauche.
    func test_noSecondFormOfMyImageControls_remains() throws {
        let code = try callViewCode()
        for removed in ["selfTileControlRows", "selfTileControlRow(", "CallSelfTileControlsPlacement", "CallSelfTileControlButton", "CallSelfTileControlGlyph", "menuRows(", "selfTileRows(", "selfTileControlsBounds"] {
            XCTAssertFalse(code.contains(removed), "\(removed) : une seconde forme des commandes de ma caméra")
        }
        let handler = try block(".adaptiveOnChange(of: isGroupStage) { _, isGroup in", until: ".adaptiveOnChange(of: isTapStage)", in: code)
        XCTAssertFalse(handler.contains("layer"), "De deux à trois, l'état du (…) ne bouge pas : seule la forme change")
    }

    /// Les boutons « Mon image » basculent la caméra et arrêtent le partage
    /// d'écran sans vibrer : le changement d'état se voit, et un toucher de
    /// bouton ne porte pas d'haptique (doctrine de `HapticFeedback`).
    func test_myImageButtons_toggleWithoutAHaptic() throws {
        let code = try callViewCode()
        let camera = try block("private func cameraActionButton(captioned: Bool, diameter: CGFloat) -> some View {", until: "private func cameraPickerActionButton", in: code)
        XCTAssertTrue(camera.contains("callManager.cameraActuator.toggleVideo()"), "Caméra : le bouton bascule la caméra")
        XCTAssertFalse(camera.contains("HapticFeedback."), "Caméra : aucun retour haptique au toucher")
        let screenShare = try block("case .screenShare:", until: "case .captions:", in: code)
        XCTAssertTrue(screenShare.contains("screenSharePicker.ask("), "Écran : le bouton passe par la plaque (#24193)")
        let launcher = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallScreenShareControls.swift"))
        XCTAssertTrue(launcher.contains("controller.stopSharing()"), "Écran : le bouton arrête le partage")
        XCTAssertFalse(launcher.contains("HapticFeedback."), "Écran : aucun retour haptique au toucher")
    }

    /// Le bloc de verre est un verre RÉEL sous iOS 26 (`adaptiveGlass`, qui
    /// porte le `glassEffect` et le repli matériau) ; les disques de verre
    /// voisins qu'il porte se composent dans un `AdaptiveGlassContainer`.
    func test_controlsGlass_isRealAdaptiveGlass_andItsButtonsShareAContainer() throws {
        let glass = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallControlGlass.swift")
        )
        let entry = try block("func callControlsGlass<S: Shape>(in shape: S) -> some View {", until: "\n    }\n", in: glass)
        XCTAssertTrue(entry.contains("modifier(CallControlsBlockSurface(shape: shape))"))
        let modifier = try block("struct CallControlsBlockSurface<S: Shape>: ViewModifier {", until: "\n}\n", in: glass)
        XCTAssertTrue(modifier.contains(".adaptiveGlass(in: shape)"))
        XCTAssertTrue(
            modifier.contains("if CallControlsBlockRule.carriesItsOwnGlass(isLiquidGlassAvailable: Platform.isIOS26OrLater) {"),
            "#19239 — sous iOS 26 le bloc ne pose pas un verre sous des boutons de verre"
        )
        XCTAssertEqual(modifier.components(separatedBy: ".adaptiveGlass(").count - 1, 1, "Le seul verre du bloc est celui d'avant iOS 26")
        let controlCircle = try block("func callControlGlass(diameter: CGFloat, isActive: Bool, tint: Color) -> some View {", until: "\n    }\n", in: glass)
        XCTAssertTrue(controlCircle.contains(".adaptiveLiquidGlass(in: Circle()"), "Le disque de l'en-tête est un verre dessiné avant iOS 26")
        XCTAssertTrue(controlCircle.contains("interactive: true"))
        let chip = try block("func callChipGlass(isActive: Bool, tint: Color) -> some View {", until: "\n    }\n", in: glass)
        XCTAssertTrue(chip.contains("adaptiveLiquidGlass(in: Capsule()"))
        let code = try callViewCode()
        let base = try block("private var baseRow: some View {", until: "private func moreButton(", in: code)
        XCTAssertTrue(base.contains("AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing)"))
    }

    /// #17323 — l'en-tête : Réduire, Image dans l'image et Conversation sont des
    /// verres voisins, composés ensemble, qui naissent tous du MÊME bouton de verre ;
    /// la capsule de droite est un verre interactif quand elle s'ouvre au toucher.
    func test_header_buttonsShareAGlassContainer_andTheChipIsInteractive() throws {
        let header = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Header.swift")
        )
        let chrome = try block("var headerButtonsRow: some View {", until: "private func headerButton(", in: header)
        XCTAssertTrue(chrome.contains("AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing)"))
        XCTAssertTrue(chrome.contains("ForEach(headerActions, id: \\.self)"), "Les boutons viennent de la loi CallHeaderRule")
        let topChrome = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallTopChrome.swift"))
        XCTAssertEqual((header + topChrome).components(separatedBy: ".callControlGlass(diameter: 40").count - 1, 1, "Un seul bouton de verre, trois usages")
        XCTAssertFalse(chrome.contains(".adaptiveGlass("))
        let glassButton = try block("struct CallHeaderGlassButton: View {", until: ".optionalAccessibilityHint(hint)", in: topChrome)
        XCTAssertTrue(glassButton.contains(".frame(width: 44, height: 44)"), "Cible tactile HIG 44 pt")
        let chip = try block("private func chipContent(", until: "private var chipSeparator", in: header)
        XCTAssertTrue(chip.contains(".modifier(CallInteractiveChromeCapsule())"))
    }

    /// #17329 — Image dans l'image quitte la liste « l'appel » pour l'en-tête, entre
    /// Réduire et Conversation ; son bouton garde le repli sur la pastille.
    func test_header_pictureInPictureButton_isBetweenMinimizeAndConversation_andLeavesThroughEnterSystemPiP() throws {
        let header = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Header.swift")
        )
        let button = try block("func pictureInPictureHeaderButton(", until: "private func headerGlassButton(", in: header)
        XCTAssertTrue(button.contains("enterSystemPiP()"))
        XCTAssertFalse(button.contains("callManager.startSystemPiP()"), "Le bouton passe par enterSystemPiP et son repli")
        let pill = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift")
        )
        XCTAssertFalse(pill.contains("pictureInPicture"), "La liste « l'appel » ne porte plus l'image dans l'image")
    }

    /// Les rangées d'actions ne portent plus aucun fond propre : elles sont
    /// DANS le bloc, et elles défilent à l'horizontale.
    func test_actionRows_carryNoBackgroundOfTheirOwn() throws {
        let code = try callViewCode()
        let rows = try block("private func familyRows(", until: "func actionButton(", in: code)
        XCTAssertFalse(rows.contains("callChromeGlass"))
        XCTAssertTrue(rows.contains("CallPillRow("))
        XCTAssertFalse(code.contains("glassEffectID"), "Plus de morphing : les actions naissent dans le bloc qui grandit")
        let row = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPillRow.swift")
        )
        XCTAssertTrue(row.contains("ScrollView(.horizontal, showsIndicators: false)"))
        XCTAssertTrue(row.contains("scrollTargetBehavior(.viewAligned(limitBehavior: .never))"), "Un lancer va aussi loin qu'il porte (#8736)")
        XCTAssertFalse(row.contains(".adaptiveGlass("), "Une rangée n'a pas de plaque de verre à elle : seuls ses boutons sont du verre")
        XCTAssertFalse(row.contains("callChromeGlass"))
        XCTAssertTrue(row.contains("AdaptiveGlassContainer(spacing: CallControlGlassMetrics.containerSpacing)"), "Les disques voisins d'une rangée se composent ensemble")
        XCTAssertFalse(row.contains("CallButtonFill.color"))
        let chip = try block("struct CallPillChip: View {", until: "private var artwork: some View {", in: row)
        XCTAssertTrue(chip.contains(".buttonStyle(CallPressButtonStyle(glassPressesItself: art.carriesGlass))"), "Une puce de verre ne rétrécit pas par-dessus son verre interactif")
    }

    /// Les fichiers de l'écran d'appel qui portent un défilement horizontal
    /// — balayés par GLOB, jamais par liste : un nouveau carrousel est gardé
    /// dès qu'il existe.
    private func horizontalScrollerSources() throws -> [String: String] {
        let anchor = try XCTUnwrap(AppSourceGuard.unitURLs("Meeshy/Features/Call/Views/CallModeCarousel.swift").first)
        let directory = anchor.deletingLastPathComponent()
        let horizontal = try NSRegularExpression(pattern: #"ScrollView\([^)]*\.horizontal"#)
        return try (FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil))
            .filter { url in
                let name = url.lastPathComponent
                return url.pathExtension == "swift"
                    && (name.hasPrefix("Call") || name.hasPrefix("GroupCall"))
            }
            .reduce(into: [String: String]()) { result, url in
                let code = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
                let range = NSRange(code.startIndex ..< code.endIndex, in: code)
                guard horizontal.firstMatch(in: code, range: range) != nil else { return }
                result[url.lastPathComponent] = code
            }
    }

    /// #8575 · #8736 — un geste de glissé posé sur les éléments d'un
    /// défilement horizontal capte le doigt avant le `ScrollView` : la rangée
    /// ne défile plus. L'enfoncement passe par un `ButtonStyle`, qui ne pose
    /// aucun geste — dans TOUT fichier d'appel qui défile à l'horizontale.
    func test_horizontalScrollers_carryNoDragGesture_soEveryRowScrolls() throws {
        let scrollers = try horizontalScrollerSources()
        let expected: Set<String> = ["CallModeCarousel.swift", "CallPillRow.swift", "GroupCallStageView.swift"]
        XCTAssertTrue(expected.isSubset(of: Set(scrollers.keys)), "La garde ne mesurerait rien : \(scrollers.keys.sorted())")
        for (file, code) in scrollers {
            XCTAssertFalse(code.contains(".pressable()"), "\(file) : pressable() pose un DragGesture(minimumDistance: 0) qui vole le défilement")
            XCTAssertFalse(code.contains("DragGesture(minimumDistance: 0)"), file)
        }
        let code = try callViewCode()
        XCTAssertFalse(code.contains(".pressable()"))
        XCTAssertFalse(code.contains("DragGesture(minimumDistance: 0)"))
        XCTAssertTrue(code.contains("struct CallPressButtonStyle: ButtonStyle"))
        for file in ["CallPillRow.swift", "CallModeCarousel.swift"] {
            XCTAssertTrue(scrollers[file]?.contains(".buttonStyle(CallPressButtonStyle(") == true, file)
        }
    }

    /// #8736 — le carrousel et les rangées laissent le lancer aller aussi
    /// loin qu'il porte ; le centre suit le doigt, et le choix ne part qu'au
    /// repos, jamais un défilement programmé contre le doigt.
    func test_carouselAndRows_followTheFingerWithoutBlocking() throws {
        let carousel = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeCarousel.swift")
        )
        let row = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPillRow.swift")
        )
        for (file, code) in [("CallModeCarousel", carousel), ("CallPillRow", row)] {
            XCTAssertTrue(code.contains(".viewAligned(limitBehavior: .never)"), "\(file) : l'accroche par défaut raccourcit le lancer")
            XCTAssertFalse(code.contains("scrollTargetBehavior(.viewAligned)"), "\(file) : accroche sans limitBehavior")
        }
        XCTAssertEqual(carousel.components(separatedBy: "LazyHStack(spacing: layout.spacing)").count - 1, 2, "Les deux pistes, iOS 17+ et iOS 16, sont paresseuses")
        XCTAssertTrue(carousel.contains("onScrollPhaseChange"), "iOS 18 : le choix part au repos du défilement")
        XCTAssertTrue(carousel.contains(".task(id: centred)"), "Avant iOS 18 : le repos se lit après un court délai")
        XCTAssertTrue(carousel.contains("CallModeCarouselRule.trackHeight(itemHeight:"), "La bande de glissé tient un pouce")
        XCTAssertTrue(carousel.contains("motion.rests(on:"), "Le choix se lit par la règle pure")
        XCTAssertTrue(carousel.contains("motion.follows("), "Le suivi programmé se lit par la règle pure")
    }

    /// #8578 — un mode libère l'écran : le chrome d'appel se masque par la
    /// MÊME règle que le toucher (`CallChromeVisibility`), et le mode ne pose
    /// qu'UN carrousel, centré en bas, et sa barre d'action.
    func test_mode_freesTheScreen_withASingleCarouselAndItsActionBar() throws {
        let code = try callViewCode()
        XCTAssertTrue(code.contains("isModeActive: layer.freesTheScreen"))
        XCTAssertTrue(code.contains("callModeLayer"))
        XCTAssertFalse(code.contains("CallEffectsPanel("), "Le panneau Effets empilé a laissé place au mode")
        XCTAssertFalse(code.contains("CallCapturePanel("), "Le panneau Capture empilé a laissé place au mode")
        let controls = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift")
        )
        let effects = try block("struct CallEffectsModeControls: View {", until: "struct CallMontageModeControls: View {", in: controls)
        XCTAssertTrue(effects.contains("case .settings:"), "Réglages REMPLACE la bande de looks (P8b)")
        XCTAssertTrue(effects.contains("settingsPanel"), "Le panneau prend la place de la bande, au-dessus de la barre")
        XCTAssertTrue(effects.contains("switch category {"), "Un seul carrousel, Visage OU Couleur")
        XCTAssertEqual(effects.components(separatedBy: "CallEffectsBar(").count - 1, 1, "Une seule barre de verre : ‹ · Réglages · (+)")
        XCTAssertFalse(effects.contains("CallModeActionBar("), "Effets ne porte ni Quitter ni Valider (loi 14, #17409)")
        XCTAssertFalse(effects.contains("validate"), "Le look touché s'applique tout de suite : aucun « Valider »")
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        XCTAssertEqual(montage.components(separatedBy: "CallModeCarousel(").count - 1, 1)
        XCTAssertEqual(montage.components(separatedBy: "CallEffectsBar(").count - 1, 1, "Le Montage prend la barre d'Effets : ‹ · Réglages · (+) (#16979, #17901)")
        XCTAssertFalse(montage.contains("CallModeActionBar("), "Le Montage ne porte plus Quitter · Cadre · Valider")
        XCTAssertFalse(montage.contains("CallModeCopy.quit"), "Aucun « Quitter » : ‹ revient à l'appel")
        XCTAssertFalse(montage.contains("validate"), "Ce qui est touché s'applique aussitôt : aucun « Valider »")
        let carousel = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeCarousel.swift")
        )
        XCTAssertTrue(carousel.contains(".scrollTargetBehavior(.viewAligned(limitBehavior: .never))"), "Le carrousel s'accroche")
        XCTAssertTrue(carousel.contains(".scrollPosition(id: $centred, anchor: .center)"), "L'élément choisi se pose au centre")
        XCTAssertTrue(carousel.contains(".accessibilityAdjustableAction"), "VoiceOver choisit d'un balayage vertical")
        XCTAssertFalse(carousel.contains("struct CallModeActionBar"), "La barre Quitter est sortie : sans appelant, elle ne reste pas (#17901)")
        XCTAssertFalse(carousel.contains("struct CallModeOption"), "Le cadre gardé est une puce, plus une option de la barre Quitter")
    }

    /// P8b.4 · P8b.6 · P8b.8 — la barre d'Effets est UN verre d'une pièce (l'atome partagé) :
    /// ‹ · Réglages · (+). Réglages ouvert, elle perd sa rangée de puces et se RESSERRE par
    /// morphisme ; le panneau Luminosité · Flou du fond est un VERRE SÉPARÉ posé au-dessus
    /// d'elle, à la place de la bande de looks, qui monte depuis la barre en fondu et y
    /// redescend. « Réduire les animations » en fait un fondu court, jamais un retrait net.
    func test_effectsBar_isOneGlassPiece_andSettingsRiseInTheirOwnGlassAboveIt() throws {
        let barFile = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEffectsBar.swift"))
        let bar = try block("struct CallEffectsBar<Looks: View>: View {", until: "struct CallEffectsAddButton", in: barFile)
        XCTAssertTrue(bar.contains(".callControlsGlass(in:"), "Le verre est l'atome partagé, d'une pièce")
        XCTAssertTrue(bar.contains("AdaptiveGlassContainer("))
        XCTAssertTrue(bar.contains("symbol: \"chevron.backward\""), "‹ Retour à l'appel")
        XCTAssertTrue(bar.contains("symbol: \"gearshape\""), "Réglages porte l'engrenage, pas le glyphe d'Effets")
        XCTAssertTrue(bar.contains("CallEffectsAddButton("), "(+) Ajouter un autre look, qui porte aussi l'appui long")
        XCTAssertTrue(bar.contains("mode == .settings ? .active : .normal"), "Réglages ouvert = disque blanc")
        XCTAssertTrue(bar.contains("if CallEffectsBarRule.showsLooks(mode) {"), "Réglages ouvert, la barre perd sa rangée de puces et se resserre")
        XCTAssertTrue(bar.contains(".transition(.opacity)"), "Les puces partent en fondu")
        XCTAssertFalse(bar.contains("settings()"), "Le panneau n'est plus DANS la barre : c'est un verre séparé")
        XCTAssertFalse(bar.contains("slider.horizontal.3"))
        XCTAssertTrue(barFile.contains("struct CallEffectsPanel<Content: View>: View {"), "Un seul verre séparé, pour les réglages et pour la liste")
        let panel = try block("struct CallEffectsPanel<Content: View>: View {", until: "struct CallEffectsAppliedPanel", in: barFile)
        XCTAssertTrue(panel.contains(".callChromeGlass(in:"), "Le panneau est son propre verre, l'atome partagé d'un groupe sans bouton de verre")
        let controls = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift")
        )
        let effects = try block("struct CallEffectsModeControls: View {", until: "struct CallMontageModeControls: View {", in: controls)
        XCTAssertFalse(effects.contains("settings: {"), "La barre ne reçoit plus le panneau")
        XCTAssertTrue(effects.contains("CallEffectsPanel(label: CallModeCopy.settingsPanel) {"), "Le panneau de réglages est le verre séparé partagé, nommé « Réglages de mon image » (P8b.1)")
        XCTAssertTrue(effects.contains(".combined(with: .offset(y: CallEffectsSettingsMotion.panelRise(reduceMotion: reduceMotion)))"), "Le panneau monte depuis la barre, en fondu")
        XCTAssertTrue(effects.contains("CallEffectsSettingsMotion.duration(reduceMotion: reduceMotion)"), "Réduire les animations = fondu court")
        XCTAssertFalse(effects.contains("reduceMotion ? nil"), "Réduire les animations ne supprime plus l'animation")
        XCTAssertTrue(effects.contains("Text(CallEffectsCopy.brightness)"), "« Luminosité » est un titre visible")
        XCTAssertTrue(effects.contains("Toggle(isOn: blurBinding)"), "« Flou du fond » est une ligne titrée à interrupteur")
    }

    /// #16979 · #17901 — (+) porte l'appui long qui liste les effets appliqués ; VoiceOver, qui ne
    /// voit pas l'appui long, a la même liste par une action nommée. Pile pleine, (+) le dit à son
    /// étiquette et garde l'appui long. Annuler un effet referme la liste et rend le menu de base.
    func test_plusButton_listsTheAppliedEffects_byLongPress_andByANamedAction() throws {
        let barFile = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEffectsBar.swift"))
        let add = try block("struct CallEffectsAddButton: View {", until: "struct CallEffectsPanel<Content: View>: View {", in: barFile)
        XCTAssertTrue(add.contains("LongPressGesture(minimumDuration: CallModeGestureRule.longPressDuration"), "L'appui long sur (+) liste les effets")
        XCTAssertTrue(add.contains("Button(action: add)") && add.contains(".buttonStyle(CallPressButtonStyle())"),
                      "#25705 — (+) est un vrai bouton : clavier, pointeur d'iPad, retour d'appui des voisins")
        XCTAssertFalse(add.contains(".onTapGesture("), "plus de toucher monté à la main")
        XCTAssertTrue(add.contains(".accessibilityActions {"), "VoiceOver : la liste par une action nommée")
        XCTAssertTrue(add.contains("Button(CallEffectsCopy.appliedTitle, action: onShowApplied)"), "L'action porte le titre de la liste")
        XCTAssertTrue(add.contains("CallModeCopy.addLookFull"), "Pile pleine : l'étiquette le dit")
        XCTAssertTrue(add.contains("MeeshyControlSize.tapTarget"), "Cible de 44 pt")
        let list = try block("struct CallEffectsAppliedPanel: View {", until: "private struct CallEffectsAppliedRow", in: barFile)
        XCTAssertTrue(list.contains("layers.listed"), "La liste va de la couche du dessus à celle du dessous")
        XCTAssertTrue(list.contains("CallEffectsPanel {"), "La liste est le verre séparé, comme les réglages")
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        for host in ["struct CallEffectsModeControls: View {", "struct CallMontageModeControls: View {"] {
            let end = host.contains("Effects") ? "struct CallMontageModeControls: View {" : "struct CallMontageStage: View {"
            let code = try block(host, until: end, in: controls)
            XCTAssertTrue(code.contains("CallEffectLayers"), "\(host) consomme la loi pure : une règle, pas deux")
            XCTAssertTrue(code.contains("CallEffectsAppliedPanel("), "\(host) montre la liste des effets appliqués")
            XCTAssertTrue(code.contains("CallEffectsBarRule.afterRemoval"), "\(host) : annuler referme la liste et rend le menu de base")
        }
    }

    /// #17901 — « Chaque visage » n'a pas de place dessinée sur C1 : il reste atteignable, dans ce
    /// que « Réglages » ouvre en Montage. Le cadre gardé reste une option, pressée en blanc.
    func test_montage_keepsEveryFace_underSettings_andTheFrameHoldAsAnOption() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        XCTAssertTrue(montage.contains("capture.captureFaces()"), "« Chaque visage » reste atteignable")
        XCTAssertTrue(montage.contains("CallCaptureCopy.faces"))
        XCTAssertTrue(montage.contains("CallFrameHoldChip("), "L'option « Cadre » reste, au-dessus des ambiances")
        XCTAssertTrue(montage.contains("hold.toggle("), "Retirer la couche cadre gardée passe par le même chemin que décocher « Cadre »")
        XCTAssertTrue(montage.contains("onCapturePhoto: shoot"), "La photo du Montage reste à deux tapes sur le cadre choisi")
        XCTAssertTrue(montage.contains("onStartRecording: film"), "Le film du Montage reste à l'appui long sur le cadre choisi")
        XCTAssertTrue(montage.contains("settingsHint: CallModeCopy.montageSettingsHint"), "En Montage, Réglages annonce « Chaque visage », pas la luminosité")
    }

    /// #16979 — « effets, filtres et cadres font partie d'une même famille d'outils » : UNE rangée de
    /// genres (Visage · Couleur · Cadres), tirée de la loi pure, la même en Effets et en Montage.
    /// Toucher le genre de l'autre mode y passe, sur ce genre ; l'hôte de la famille, posé au-dessus
    /// des deux modes, retient le genre demandé pendant que le mode change.
    func test_effectsAndMontage_shareOneGenreRow_andCrossToTheOtherModeOnItsGenre() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        let effects = try block("struct CallEffectsModeControls: View {", until: "struct CallMontageModeControls: View {", in: controls)
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        for (name, code) in [("Effets", effects), ("Montage", montage)] {
            XCTAssertEqual(code.components(separatedBy: "CallEffectsGenreChips(").count - 1, 1, "\(name) pose LA rangée de genres de la famille")
            XCTAssertTrue(code.contains("CallEffectsGenreRule.adding(from:"), "\(name) : (+) ouvre un genre absent de la même famille")
        }
        XCTAssertFalse(effects.contains("CallEffectsCategory.allCases"), "Effets ne refait plus sa rangée Visage · Couleur à part")
        XCTAssertFalse(montage.contains("Text(CallModeCopy.framesChip)"), "Le Montage ne pose plus une puce « Cadres » seule")
        XCTAssertTrue(effects.contains("onOpenFrames()"), "« Cadres » touché en Effets ouvre le Montage")
        XCTAssertTrue(montage.contains("onOpenEffects(look)"), "« Visage » ou « Couleur » touché en Montage ouvre Effets sur ce genre")
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEffectsBar.swift"))
        let host = try block("struct CallEffectsFamilyHost<Effects: View, Montage: View>: View {", until: "struct CallEffectsGenreChips: View {", in: bar)
        XCTAssertTrue(host.contains("@State private var entry"), "L'hôte retient le genre demandé d'un mode à l'autre")
        XCTAssertTrue(host.contains("CallEffectsGenreRule.row("), "La rangée se lit dans la loi pure")
        let chips = try block("struct CallEffectsGenreChips: View {", until: "struct CallEffectsBar<Looks: View>: View {", in: bar)
        XCTAssertTrue(chips.contains("MeeshyControlSize.tapTarget"), "Cible de 44 pt")
        XCTAssertTrue(chips.contains(".isSelected"), "VoiceOver dit quel genre est pressé")
        XCTAssertTrue(chips.contains("ViewThatFits(in: .horizontal)"), "Grand texte : la rangée défile plutôt que de se couper")
        XCTAssertTrue(chips.contains("ScrollEdgeFadeMask(axis: .horizontal, start: true, end: true)"), "Une rangée qui défile s'efface en fondu à ses deux bords")
        let route = try block("private func modeControls(_ mode: CallScreenMode) -> some View {", until: "func enterMode(", in: try callViewCode())
        XCTAssertTrue(route.contains("CallEffectsFamilyHost(mode: mode"), "Les deux modes passent par l'hôte de la famille")
        XCTAssertTrue(route.contains("offersFrames: currentActionSet.contains(.capture)"), "« Cadres » n'est offert que là où le Montage l'est")
        XCTAssertTrue(route.contains("offersEffects: currentActionSet.contains(.effects)"), "« Visage » et « Couleur » ne sont offerts que là où Effets l'est")
    }

    /// #8625 — aucun déclencheur : deux tapes sur le style choisi prennent la
    /// photo, un appui long filme, et l'arrêt se pose au centre du gabarit.
    func test_mode_shootsFromTheSelectedStyle_withoutAShutter() throws {
        let code = try callViewCode()
        let controls = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift")
        )
        let carousel = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeCarousel.swift")
        )
        XCTAssertFalse(controls.contains("CallModeShutter"), "Le déclencheur a quitté Effets et Montage")
        XCTAssertFalse(carousel.contains("struct CallModeShutter"))
        XCTAssertTrue(carousel.contains("CallModeGestureRule.outcome("), "Le geste se lit par la règle pure")
        XCTAssertTrue(code.contains("CallModeRecordingOverlay(capture: capture)"), "L'arrêt de l'enregistrement se pose sur la scène")
        XCTAssertTrue(controls.contains("CallModeRecordingStop(startedAt:"))
        XCTAssertTrue(code.contains("CallCaptureOutcomeAnnouncer(capture: capture)"), "Le résultat s'annonce même après la sortie du mode")
    }

    /// #8625 — une lenteur est un bug : l'écran d'appel TIENT la capture sans
    /// l'observer. Aperçu, chrono, flash et résultat se lisent dans des vues
    /// feuilles ; sinon un film redessinerait tout l'écran à chaque trame.
    func test_callView_holdsTheCaptureWithoutObservingIt() throws {
        let code = try callViewCode()
        XCTAssertTrue(code.contains("@StateObject var captureHost = CallCaptureHost()"))
        XCTAssertFalse(code.contains("@StateObject var capture "), "Observer le contrôleur redessine l'écran d'appel à chaque trame")
        XCTAssertFalse(code.contains("@ObservedObject var capture"))
        for published in ["preview", "previewFeed", "recordingStartedAt", "flashCount", "status", "style", "thumbnails", "isRecording"] {
            XCTAssertFalse(code.contains("capture.\(published)"), "capture.\(published) se lit dans une vue feuille, jamais dans CallView")
        }
        let service = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallCaptureController.swift")
        )
        let host = try block("final class CallCaptureHost: ObservableObject {", until: "final class CallCaptureController", in: service)
        XCTAssertFalse(host.contains("@Published"), "Le propriétaire ne publie rien")
        XCTAssertFalse(service.contains("@Published private(set) var preview"), "L'aperçu se publie sur son flux, pas sur le contrôleur")
    }

    /// #17327 — ma vignette ne porte plus aucune commande autour d'elle (#8747
    /// retiré) : elle garde son glissé, son pincement, son zoom, et la toucher
    /// permute les flux.
    func test_selfTile_carriesNoControlAroundIt_onlyTheZoom() throws {
        let code = try callViewCode()
        let pip = try block("var pipView: some View {", until: "var videoAutoPaused: Bool {", in: code)
        XCTAssertFalse(pip.contains("selfTileControlRows("), "Plus de rangées autour de la vignette")
        XCTAssertTrue(pip.contains("selfTileZoomSlot(tileSize: size)"), "Le zoom reste dans la vignette")
        XCTAssertFalse(pip.contains("tapCameraMenu"), "Plus de grille repliée dans la vignette")
        XCTAssertFalse(code.contains("foldedCameraButton"))
        XCTAssertFalse(code.contains("cameraControlsGrid"))
        XCTAssertTrue(pip.contains(".onTapGesture { tapPictureInPicture() }"), "Toucher la vignette permute (contrôles rendus d’abord, G1.9)")
        XCTAssertTrue(pip.contains("selfTilePinchGesture"))
        let center = try block("func pipCenter(", until: "func pipTileSize(", in: code)
        XCTAssertFalse(center.contains("restingCenter"), "La vignette ne réserve plus la place de rangées")
    }

    /// #24304 — la vignette du duo établi n'a aucun contour : l'ombre de sa bordure la détache.
    func test_pipTile_hasNoOutline_onlyTheShadowOfItsBorder() throws {
        let code = try callViewCode()
        let pip = try block("var pipView: some View {", until: "var videoAutoPaused: Bool {", in: code)
        XCTAssertTrue(pip.contains(".modifier(CallSelfTileClip(stowFactor: selfTileStowFactor))"))
        XCTAssertTrue(pip.contains(".modifier(CallFrameEdgeShadow())"))
        XCTAssertFalse(pip.contains("stroke"))
    }

    func test_cameraZoom_followsMyFullScreenImage_neverTheTile() throws {
        let code = try callViewCode()
        let pip = try block("var pipView: some View {", until: "var videoAutoPaused: Bool {", in: code)
        XCTAssertFalse(pip.contains("callCameraZoom"), "Pincer la vignette la redimensionne, il ne zoome pas")
        XCTAssertTrue(pip.contains("selfTileZoomSlot(tileSize: size)"), "Le zoom de la vignette est un bouton dans la vignette")
        XCTAssertTrue(code.contains(".callCameraZoom(isEnabled: effectiveSwapStreams)"))
        let lens = try block("var zoomLensRail: some View {", until: "\n    }\n", in: code)
        XCTAssertTrue(lens.contains("CallCameraRail.isShown("))
        XCTAssertTrue(lens.contains("CallZoomLensCapsule()"), "Mon image en plein écran : les pastilles de zoom, et rien d'autre")
        XCTAssertTrue(lens.contains("alignment: .top"), "Mon image en plein écran : le zoom en haut au centre")
        XCTAssertFalse(lens.contains("railActionButton"), "Les commandes de ma caméra sont dans leur rail (#17327)")
        let capsule = try block("struct CallZoomLensCapsule: View {", until: "\n}\n", in: code)
        XCTAssertTrue(capsule.contains("CallCameraZoomAccessibilityElement()"))
        let stage = AppSourceGuard.stripComments(
            try AppSourceGuard.unit("Meeshy/Features/Call/Views/GroupCallStageView.swift")
        )
        XCTAssertTrue(stage.contains(".callCameraZoom(isEnabled: tile.isLocal && tile.showsVideo)"))
        XCTAssertTrue(stage.contains("onFocusChange(newFocus)"), "la scène dit à la racine ce qui est à la une")
        let rail = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+CameraRail.swift"))
        XCTAssertTrue(rail.contains("GroupCallSpotlight.featuresLocal(groupStageFocus)"), "mon image à la une se lit de la une servie")
    }

    /// Le bouton PiP et le glissé quittent le plein écran par la même entrée.
    func test_pipSwipe_leavesFullScreenThroughTheSameEntry() throws {
        let code = try callViewCode()
        XCTAssertTrue(code.contains("case .reduce: collapseIntoPip()"))
        XCTAssertTrue(code.contains("CallPiPPolicy.shouldFallBackToPill("))
        XCTAssertTrue(code.contains("CallPiPPolicy.swipeDownOutcome("))
    }

    /// G3.2 — l'option Enregistrer : titre centré, phrase d'accord, deux puces larges
    /// Audio | Vidéo côte à côte qui lancent la demande ; aucune rangée défilante.
    func test_recordingPanel_isCenteredTitle_consentLine_andTwoWideChoices() throws {
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Recording.swift"))
        let launch = try block("var recordingPanelRows: some View {", until: "\n    }\n", in: recording)
        XCTAssertTrue(launch.contains("callManager.recording.request(kind: kind)"), "Un choix lance aussitôt la demande d'accord")
        XCTAssertTrue(launch.contains("closePanel()"))
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        let panel = try block("struct CallRecordingPanel: View {", until: "enum CallRecordingBannerStage", in: try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        XCTAssertFalse(panel.contains("CallPillRow"), "Deux puces larges côte à côte, pas une rangée défilante de 68 pt")
        XCTAssertFalse(panel.contains("CallPillChip"))
        XCTAssertTrue(panel.contains("CallRecordingCopy.consent"), "Tout le monde doit accepter : la phrase est écrite")
        XCTAssertTrue(panel.contains("CallRecordingChoiceChip("))
        XCTAssertTrue(controls.contains("callChipGlass("), "La puce est le verre adaptatif, jamais un verre dessiné")
        let row = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallPillRow.swift"))
        let header = try block("struct CallPanelHeader: View {", until: "struct CallPanelHeaderButton", in: row)
        XCTAssertFalse(header.contains("Spacer(minLength: 0)"), "Le titre est centré, il ne suit pas le Retour")
        XCTAssertTrue(header.contains(".frame(maxWidth: .infinity)"))
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        XCTAssertTrue(pill.contains("controlsDisposition.captionsBaseRow(for: layer)"), "La rangée de base n'est pas légendée sous une option")
    }

    // MARK: - U1.7 · U1.10 · U2.9 · U2.10 — la une et le plein écran de groupe

    private func stageSource() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/GroupCallStageView.swift"))
    }

    /// U1.7 — la plaque de nom est posée sur l'atome de verre adaptatif : sur un contenu clair
    /// elle s'assombrit comme le reste du chrome (loi 3), au lieu d'un matériau système.
    func test_tileNameplate_isOnTheAdaptiveGlass_notASystemMaterial() throws {
        let chrome = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallTileChrome.swift"))
        let plate = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallTileNameplate: View", in: chrome))
        XCTAssertTrue(plate.contains(".callChromeGlass(in: Capsule())"))
        XCTAssertFalse(chrome.contains("ultraThinMaterial"), "aucun matériau système posé à côté du verre")
    }

    /// U1.10 · #8550 — la capsule de la une se range avec les contrôles, par son bord, et ne prend
    /// plus de toucher une fois rangée.
    func test_featuredCapsule_isStowedWithTheControls_byItsTopEdge() throws {
        let stage = try stageSource()
        let featured = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func featuredTile(", in: stage))
        XCTAssertTrue(featured.contains(".callChromeVisibility(isCapsuleVisible)"))
        XCTAssertTrue(featured.contains("CallEdgeStow(edge: .top, margin: CallView.chromeTopInset + Self.capsuleStowReach"))
        XCTAssertTrue(featured.contains("isVisible: isCapsuleVisible, reduceMotion: reduceMotion"))
        let connected = AppSourceGuard.stripComments(try AppSourceGuard.callViewSource())
        let layout = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var groupStageLayout: some View", in: connected))
        XCTAssertTrue(layout.contains("chrome: chromeVisibility"), "la visibilité vient de la loi pure, remise telle quelle à la scène")
        XCTAssertTrue(stage.contains("private var isCapsuleVisible: Bool { chrome.isVisible(.featuredCapsule) }"))
    }

    /// U2.9 — en plein écran de groupe, les sous-titres allumés restent (verre sans rangée) ;
    /// c'est la loi pure qui dit si la pilule est sur la scène.
    func test_fullScreenGroupStage_keepsTheCaptionsPill() throws {
        let connected = AppSourceGuard.stripComments(try AppSourceGuard.callViewSource())
        let layout = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var groupStageLayout: some View", in: connected))
        XCTAssertTrue(layout.contains("if pillText.isOnStage(isStageFullScreen: isStageFullScreen) {"))
        XCTAssertFalse(layout.contains("if !isStageFullScreen {"), "le plein écran ne retire plus la pilule d'un bloc")
    }

    /// U2.10 — Réduire les animations remplace le mouvement par un fondu court, jamais une bascule
    /// sèche ; le bandeau des autres sort par SON bord (bas en portrait, côté en paysage).
    func test_fullScreen_underReduceMotion_isAShortFade_andTheStripLeavesByItsEdge() throws {
        let stage = try stageSource()
        XCTAssertFalse(stage.contains("reduceMotion ? nil"), "une bascule sèche n'est pas un fondu court")
        let controls = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var spotlightControls: some View", in: stage))
        XCTAssertTrue(controls.contains("press(button, from: level, isScreenShare: isScreenShare)"), "chaque bouton de la capsule passe par le même appui (loi 15, #17961)")
        let press = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func press(", in: stage))
        XCTAssertTrue(press.contains("withAnimation(CallChromeStow.animation(reduceMotion: reduceMotion)) {"))
        let spotlight = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func spotlight(", in: stage))
        XCTAssertTrue(spotlight.contains(".transition(stripExit(toward: .bottom, extent: Self.rowStripHeight, stage: stageFrame))"))
        XCTAssertTrue(spotlight.contains(".transition(stripExit(toward: .trailing, extent: Self.columnStripWidth, stage: stageFrame))"))
        XCTAssertFalse(spotlight.contains("if isFullScreen {"), "le bandeau quitte la scène par une transition, pas par un changement de branche")
        let body = try XCTUnwrap(DeclarationBodyScanner.body(containing: "var body: some View", in: stage))
        XCTAssertTrue(body.contains("stageFrame: proxy.frame(in: .global)"), "le bord se MESURE : le cadre de la scène dans la fenêtre")
        let exit = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func stripExit(", in: stage))
        XCTAssertTrue(exit.contains("GroupCallStageMotion.movesTiles(reduceMotion: reduceMotion)"))
        XCTAssertTrue(exit.contains("GroupCallStageMotion.stripTravel(toward: edge, stage: stage, window: DeviceLayout.windowSize"), "#17726 — jusqu'au bord de l'écran, pas de sa propre taille")
        XCTAssertTrue(exit.contains("isRightToLeft: layoutDirection == .rightToLeft"))
        XCTAssertTrue(exit.contains(".modifier(active: GroupCallStripSlide(travel: travel), identity: GroupCallStripSlide(travel: .zero))"))
        XCTAssertFalse(exit.contains(".move(edge:"), "`.move(edge:)` ne déplace que de la taille du bandeau : il s'arrêtait à la place de la pilule")
        XCTAssertTrue(exit.contains(".opacity"), "Réduire les animations : un fondu")

        let connected = AppSourceGuard.stripComments(try AppSourceGuard.callViewSource())
        let layout = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var groupStageLayout: some View", in: connected))
        XCTAssertTrue(layout.contains(".animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: isStageFullScreen)"))
        XCTAssertTrue(layout.contains(".transition(reduceMotion ? .opacity : .move(edge: .bottom).combined(with: .opacity))"))
        XCTAssertFalse(layout.contains("reduceMotion ? nil"))
    }

    /// #17726 — l'appel connecté n'a plus de bascule sèche sous « Réduire les animations » : les
    /// sous-titres du duo, le micro coupé du correspondant et le cadre en direct passent par un
    /// fondu court.
    func test_connectedCall_underReduceMotion_neverSnaps() throws {
        let connected = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Connected.swift", alsoIncluding: ["Meeshy/Features/Call/Views/CallView+AudioStage.swift"]))
        XCTAssertFalse(connected.contains("reduceMotion ? nil"), "une bascule sèche n'est pas un fondu court")
        XCTAssertTrue(connected.contains(".animation(CallChromeStow.shortFade(reduceMotion: reduceMotion), value: showTranscript)"))
        XCTAssertTrue(connected.contains(".animation(CallChromeStow.shortFade(reduceMotion: reduceMotion), value: showsPeerMutedBadge)"))
        XCTAssertTrue(connected.contains(".animation(CallChromeStow.animation(reduceMotion: reduceMotion), value: isLiveFrameShown)"))
    }

    // MARK: - #17790 R2.2 · R2.11 · R3.3 · R3.12 — la carte d'accord et la capsule d'enregistrement

    private func recordingControls() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
    }

    /// Le verre des bandeaux de la pile du haut : UNE recette, posée avec les autres verres de l'appel.
    private func bannerGlass() throws -> String {
        let glass = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallControlGlass.swift"))
        return try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallBannerGlass<S: Shape>: ViewModifier", in: glass))
    }

    /// Loi 18 : la carte, la capsule et l'avis sont le verre d'`adaptiveLiquidGlass` (Liquid Glass
    /// sur iOS 26, verre dessiné avant, plein sous « Réduire la transparence ») sous le voile
    /// d'appel qui l'assombrit sur un contenu clair (loi 3) ; jamais un matériau système.
    func test_recordingCardAndCapsules_areTheAdaptiveLiquidGlass_underTheCallVeil() throws {
        let controls = try recordingControls()
        XCTAssertFalse(controls.contains("ultraThinMaterial"), "aucun matériau système posé à côté du verre")
        XCTAssertFalse(controls.contains(".callChromeGlass(in:"), "callChromeGlass retombe sur un matériau avant iOS 26")
        let glass = try bannerGlass()
        XCTAssertTrue(glass.contains("CallGlassVeil(shape: shape"))
        XCTAssertTrue(glass.contains(".meeshyGlass(in: shape, tone: .theme)"), "la recette d'adaptiveLiquidGlass, par l'entrée du kit")
        let overlay = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallRecordingOverlay: View, Equatable", in: controls))
        XCTAssertEqual(overlay.components(separatedBy: ".modifier(CallBannerGlass(shape:").count - 1, 1, "la capsule ; la carte et l'avis vivent dans la plaque (#24194)")
    }

    /// R2.2 → #24194 — la question puis les deux réponses, sans phrase d'appoint : dans la plaque désormais.
    func test_consentQuestion_isTheQuestionThenRefuseAndAccept_withoutAnExtraLine() throws {
        let controls = try recordingControls()
        XCTAssertFalse(controls.contains("askDetail"), "aucun extra entre la question et les boutons")
        XCTAssertTrue(controls.contains("kind: .request(accept: CallRecordingCopy.accept, decline: CallRecordingCopy.refuse)"))
    }

    /// R3.3 — « Arrêter » est un bouton qui porte le mot : blanc plein, texte rouge.
    func test_stopButton_carriesTheWord_whiteFill_redText() throws {
        let controls = try recordingControls()
        XCTAssertFalse(controls.contains("\"stop.fill\""), "Plus d'icône seule")
        let stop = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func stopButton(", in: controls))
        XCTAssertTrue(stop.contains("CallStopButton("), "#25705 — le « Arrêter » de l'app, blanc plein et encre rouge")
        XCTAssertTrue(stop.contains("caption: word"))
        XCTAssertTrue(stop.contains("accessibilityLabel: label"), "le libellé accessible garde la phrase entière")
        XCTAssertTrue(controls.contains("call.recording.stop.word"))
    }

    func test_stopWord_isTranslatedInTheSevenLanguages() throws {
        let catalog = try AppSourceGuard.unit("Meeshy/Localizable.xcstrings")
        let entry = try XCTUnwrap(catalog.range(of: "\"call.recording.stop.word\": {"))
        let tail = String(catalog[entry.upperBound...])
        let body = String(tail[..<(tail.range(of: "\n    },")?.lowerBound ?? tail.endIndex)])
        for language in ["ar", "de", "en", "es", "fr", "it", "pt-BR"] {
            XCTAssertTrue(body.contains("\"\(language)\""), "\(language) manque pour « Arrêter »")
        }
        XCTAssertTrue(body.contains("\"value\": \"Arrêter\""))
    }

    // MARK: - #17815 C2.1 · C3.4 — la carte de proposition et la capsule de réponse du cadre en direct

    /// Loi 18 : la carte et la capsule sont le verre des bandeaux de la pile (celui de la carte
    /// d'accord), sous le voile d'appel ; jamais un matériau système forcé en sombre, et aucune
    /// recette recopiée dans la vue.
    func test_liveFrameCardAndNotice_areTheBannerGlass_notASystemMaterial() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallLiveFrameProposal.swift"))
        XCTAssertFalse(source.contains("ultraThinMaterial"), "aucun matériau système posé à côté du verre")
        let card = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallLiveFrameProposalCard: View", in: source))
        XCTAssertTrue(card.contains(".modifier(CallBannerGlass(shape:"))
        XCTAssertFalse(card.contains("brandGradient"), "#25705 — « Appliquer » est l'actif de la loi 1, blanc plein")
        XCTAssertTrue(card.contains("Capsule().fill(Color.white)") && card.contains("MeeshyColors.indigo950"))
        XCTAssertEqual(card.components(separatedBy: ".buttonStyle(CallPressButtonStyle())").count - 1, 2, "les deux réponses ont le retour d'appui")
        let notice = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallLiveFrameNotice: View", in: source))
        XCTAssertTrue(notice.contains(".modifier(CallBannerGlass(shape:"))
        _ = try bannerGlass()
        for unit in [source, try recordingControls()] {
            XCTAssertFalse(unit.contains("CallGlassVeil("), "le verre sous le voile se réutilise, il ne se recopie pas")
            XCTAssertFalse(unit.contains(".meeshyGlass("), "le verre sous le voile se réutilise, il ne se recopie pas")
        }
    }

    /// L1.3 — le bouton « Sortie » de la pilule demande son état à la loi pure,
    /// avec la nature de l'appel ; la vue ne recompose plus `isSpeaker ? .active`.
    func test_outputPillButton_takesItsKindFromThePureRule() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallDeviceControls.swift"))
        let button = try XCTUnwrap(DeclarationBodyScanner.body(containing: "struct CallOutputPillButton: View", in: controls))
        XCTAssertTrue(button.contains("CallOutputButtonRule.kind("))
        XCTAssertTrue(button.contains("isVideoCall"))
        XCTAssertFalse(button.contains("isSpeaker || route.routesExternally ? .active : .normal"))
        let pill = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        XCTAssertTrue(pill.contains("isVideoCall: callManager.isVideoUIActive"))
    }

    /// L2.7 — un rail trop long pour la hauteur défile ET s'efface en fondu à ses
    /// deux bords (le masque de l'appel, axe vertical), au lieu d'être coupé net.
    func test_actionRail_thatScrolls_fadesAtItsTwoEdges() throws {
        let rails = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Rails.swift"))
        let rail = try block("private func actionRail(", until: "private struct CallRailStow", in: rails)
        XCTAssertTrue(rail.contains("ScrollView(.vertical, showsIndicators: false)"))
        XCTAssertTrue(rail.contains(".mask { ScrollEdgeFadeMask(axis: .vertical, start: true, end: true) }"))
    }

    // MARK: - Décisions porteur de l'audit final (2026-11-13)

    /// #17946 — en mode Effets ou Montage, le verre des sous-titres n'a pas de « Journal » : la
    /// pilule n'y est pas, rien n'y ouvrirait le journal. Son pied garde « EN → FR · toucher =
    /// original » (`CallCaptionsFooter`, indépendant du bouton). iOS le tenait déjà : témoin.
    func test_modeCaptions_haveNoJournalButton_butKeepTheirFooter() throws {
        let mode = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Mode.swift"))
        XCTAssertTrue(mode.contains("captionsBand(hasOwnGlass: true, opensJournal: false)"))
        XCTAssertFalse(mode.contains("togglePanel(.journal)"), "aucun chemin vers le journal depuis un mode")
        let unit = try callViewCode()
        XCTAssertEqual(unit.components(separatedBy: "opensJournal: false").count - 1, 1, "seul le verre d'un mode retire « Journal »")
        let transcript = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Transcript.swift"))
        XCTAssertTrue(transcript.contains("onOpenJournal: opensJournal ? { togglePanel(.journal) } : nil"))
        let views = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallCaptionsViews.swift"))
        let footer = try block("private var footer: some View {", until: "private var fade: Animation? {", in: views)
        XCTAssertTrue(footer.contains("CallCaptionsFooter.resolve(lines: settledLines)"), "le pied se compose sans le bouton")
        XCTAssertTrue(footer.contains("if showsFooter, note != nil || onOpenJournal != nil {"), "#24255 — une plaque prend cette ligne")
        XCTAssertTrue(footer.contains("if let onOpenJournal {"), "« Journal » n'est posé que si un journal peut s'ouvrir")
    }

    /// #17947 — le panneau Luminosité · Flou du fond reste ouvert tant qu'on règle : ni le curseur,
    /// ni l'interrupteur, ni la pile qu'ils changent n'écrivent la barre. Il se referme par
    /// « Réglages » (`afterSettings`) ou par ‹ (`afterBack`), dans les deux modes de la famille ;
    /// ‹ dit alors qu'il ferme, et non qu'il revient à l'appel.
    func test_settingsPanel_staysOpenWhileAdjusting_andClosesByReglagesOrBack() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        let effects = try block("struct CallEffectsModeControls: View {", until: "struct CallMontageModeControls: View {", in: controls)
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        for binding in ["private var brightnessBinding: Binding<Double> {", "private var smoothingBinding: Binding<Double> {", "private var blurBinding: Binding<Bool> {"] {
            let body = try block(binding, until: "\n    }\n", in: effects)
            XCTAssertFalse(body.contains("barMode"), "\(binding) : un réglage continu ne referme pas le panneau")
        }
        let onConfig = try block(".adaptiveOnChange(of: config) { _, newConfig in", until: "\n        }\n", in: effects)
        XCTAssertFalse(onConfig.contains("barMode"), "la pile qui change pendant le réglage ne touche pas la barre")
        for host in [effects, montage] {
            XCTAssertTrue(host.contains("barMode = CallEffectsBarRule.afterSettings(from: barMode)"), "« Réglages » le referme")
            let back = try block("private func goBack() {", until: "\n    }\n", in: host)
            XCTAssertTrue(back.contains("guard let closed = CallEffectsBarRule.afterBack(from: barMode) else { return onExit() }"), "‹ le referme, sinon revient à l'appel")
            XCTAssertTrue(back.contains("withAnimation(settingsAnimation) { barMode = closed }"), "par le chemin inverse, fondu sous Réduire les animations")
        }
        let barFile = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEffectsBar.swift"))
        let bar = try block("struct CallEffectsBar<Looks: View>: View {", until: "struct CallEffectsAddButton", in: barFile)
        XCTAssertTrue(bar.contains("label: CallEffectsBarRule.afterBack(from: mode) == nil ? CallModeCopy.backToCall : CallControlsCopy.closePanel"), "VoiceOver : ‹ dit ce qu'il fait")
    }

    /// C1 généralisée (directive porteur du 2026-11-14, remplace #17962 point 2) — dans les deux modes
    /// de la famille, un mode s'ouvre sur son carrousel, et un look, une couleur, une déformation, un
    /// cadre ou une déclinaison choisis le referment : la barre revient à son menu de base, la rangée
    /// Visage · Couleur · Cadres et ‹ · Réglages · (+). Les ambiances et « Plus d'ambiances » ne sont
    /// pas des choix : on parcourt, le carrousel reste. L'option « Cadre » reste posée au menu de base.
    func test_aChoice_closesTheCarousel_andReturnsTheBarToItsBaseMenu_inBothModes() throws {
        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        let effects = try block("struct CallEffectsModeControls: View {", until: "struct CallMontageModeControls: View {", in: controls)
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        for (name, host) in [("Effets", effects), ("Montage", montage)] {
            XCTAssertTrue(host.contains("@State private var barMode: CallEffectsBarMode = CallEffectsBarRule.entering"), "\(name) s'ouvre sur son carrousel (P8, C1)")
            XCTAssertTrue(host.contains("case .looks:"), "\(name) : le carrousel n'est posé que quand un genre l'a ouvert")
            let close = try block("private func closeAfterChoice() {", until: "\n    }\n", in: host)
            XCTAssertTrue(close.contains("barMode = CallEffectsBarRule.afterChoice"), "\(name) : un choix rend le menu de base")
            XCTAssertTrue(close.contains("withAnimation(settingsAnimation)"), "\(name) : par le chemin inverse, fondu sous Réduire les animations")
            XCTAssertTrue(host.contains("CallEffectsBarRule.pressed("), "\(name) : seul le genre ouvert est pressé")
            XCTAssertTrue(host.contains("CallEffectsBarRule.afterGenre(from: barMode"), "\(name) : un genre ouvre son carrousel, le genre ouvert le referme")
        }
        for binding in ["private var faceBinding: Binding<CallFaceEffect> {", "private var colorBinding: Binding<VideoFilterPreset> {"] {
            let body = try block(binding, until: "\n    }\n", in: effects)
            XCTAssertTrue(body.contains("closeAfterChoice()"), "\(binding) : le look choisi referme le carrousel")
        }
        let choice = try block("private func choiceBinding(people: Int) -> Binding<CallMontageChoice> {", until: "\n    }\n", in: montage)
        XCTAssertTrue(choice.contains("closeAfterChoice()"), "Le cadre choisi referme le carrousel du Montage")
        let cell = try block("private func cell(_ item: CallMontageChoice, isSelected: Bool, people: Int) -> some View {", until: "\n    }\n", in: montage)
        XCTAssertTrue(cell.contains("onSelect: { chooseDeclination($0) }"), "Une déclinaison feuilletée passe par le choix d'un cadre")
        let declination = try block("private func chooseDeclination(_ id: String) {", until: "\n    }\n", in: montage)
        XCTAssertTrue(declination.contains("closeAfterChoice()"), "Une déclinaison choisie est un cadre choisi")
        XCTAssertFalse(montage.contains("stepDeclination("), "#18192 — à la voix, une déclinaison se PARCOURT dans le carrousel ; seule l'activation l'applique")
        let hold = try block("private func holdChip(for selection: CallMontageChoice) -> CallFrameHoldChip? {", until: "\n    }\n", in: montage)
        XCTAssertTrue(hold.contains("closeAfterChoice()"), "L'option « Cadre » choisie rend le menu de base")
        let moods = try block("{ tapped in", until: "}", in: montage)
        XCTAssertFalse(moods.contains("closeAfterChoice"), "Une ambiance se parcourt : le carrousel reste")
        let scope = try block("private func scopeToggle(scope: CallFrameScope, people: Int) -> CallFrameScopeToggle? {", until: "\n    }\n", in: montage)
        XCTAssertFalse(scope.contains("barMode"), "« Plus d'ambiances » se parcourt : le carrousel reste")
        let base = try block("case .base:", until: "case .settings:", in: montage)
        XCTAssertTrue(base.contains("holdChip(for:"), "L'option « Cadre » reste posée quand le carrousel se referme")
        XCTAssertTrue(montage.contains("onCapturePhoto: shoot"), "La photo à deux tapes reste sur le carrousel")
        XCTAssertTrue(montage.contains("onStartRecording: film"), "Le film à l'appui long reste sur le carrousel")
        let bar = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallEffectsBar.swift"))
        let chips = try block("struct CallEffectsGenreChips: View {", until: "struct CallEffectsBar<Looks: View>: View {", in: bar)
        XCTAssertTrue(chips.contains("let selected: CallEffectKind?"), "Au menu de base, aucun genre n'est pressé")
        XCTAssertFalse(chips.contains("guard !isSelected else { return }"), "Retoucher le genre ouvert le referme")
    }

    /// #18192 — sous VoiceOver, le carrousel est un élément ajustable : balayer haut/bas déplace la
    /// position ANNONCÉE (nom, « 3 sur 12 ») sans appliquer ni refermer ; l'activation applique ce qui
    /// est annoncé et rend le menu de base (C1 généralisée). Les déclinaisons du Montage se
    /// parcourent de même. Hors VoiceOver, le doigt choisit comme avant, au repos du défilement.
    func test_voiceOver_browsesTheCarousel_andOnlyActivationApplies() throws {
        let carousel = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeCarousel.swift"))
        let view = try block("struct CallModeCarousel<Item: Hashable, Cell: View>: View {", until: "private struct CallModeTrackLayout {", in: carousel)
        XCTAssertTrue(view.contains("@State private var browse = CallModeCarouselBrowse<Item>()"), "La position parcourue est un état distinct de l'effet appliqué")
        let step = try block("private func step(_ offset: Int) {", until: "\n    }\n", in: view)
        XCTAssertTrue(step.contains("browse.step(by: offset, in: items, applied: selection)"))
        XCTAssertFalse(step.contains("selection ="), "Balayer ne pose aucun effet")
        let activate = try block("private func activate() {", until: "\n    }\n", in: view)
        XCTAssertTrue(activate.contains("browse.activation(applied: selection"), "L'activation applique ce qui est annoncé")
        XCTAssertTrue(activate.contains("selection = item"))
        XCTAssertTrue(activate.contains("onConfirm?()"), "Activer l'effet déjà posé rend le menu de base sans rien réappliquer")
        XCTAssertTrue(view.contains(".accessibilityAction { activate() }"), "Le double-tap de VoiceOver est l'activation")
        XCTAssertTrue(view.contains(".accessibilityValue(isRecording ? CallModeCopy.recording : spokenValue)"))
        XCTAssertTrue(view.contains("CallModeCarouselRule.ordinal("), "La valeur dit la position : « 3 sur 12 »")
        XCTAssertTrue(view.contains(".accessibilityFocused($isFocused)"), "Quitter l'élément oublie la position parcourue")
        let handle = try block("private func handle(_ item: Item, _ gesture: CallModeGesture) {", until: "\n    }\n", in: view)
        XCTAssertTrue(handle.contains("selection = item"), "Hors VoiceOver, un toucher choisit comme avant")
        XCTAssertTrue(view.contains(".modifier(CallModeShotActions("), "Photo et film restent offerts à la voix")

        let controls = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeControls.swift"))
        XCTAssertEqual(controls.components(separatedBy: "onConfirm: closeAfterChoice").count - 1, 3, "Les trois carrousels (Visage, Couleur, Montage) rendent le menu de base à l'activation")
        let montage = try block("struct CallMontageModeControls: View {", until: "struct CallMontageStage: View {", in: controls)
        XCTAssertTrue(montage.contains("variants: declinationVariants(people: people)"), "Les déclinaisons se parcourent dans le carrousel")
        let variants = try block("private func declinationVariants(people: Int) -> CallModeCarouselVariants<CallMontageChoice> {", until: "\n    }\n", in: montage)
        XCTAssertTrue(variants.contains("current: { declined($0, people: people) }"), "Le pas part de la déclinaison posée")
        XCTAssertFalse(variants.contains("chooseDeclination("), "Parcourir une déclinaison ne l'applique pas")
        XCTAssertFalse(montage.contains(".accessibilityAction(named: CallFrameCopy.nextDeclination)"), "Plus de pas de déclinaison qui applique et referme")
    }

    /// #17948 — en groupe, toucher la vignette à la une range les contrôles (loi 11), comme toucher
    /// l'image ; le retour à la grille passe par la capsule « Revenir à la grille ». iOS le tenait
    /// déjà : témoin.
    func test_featuredTile_tapStowsTheControls_andTheCapsuleGivesTheGridBack() throws {
        let stage = try stageSource()
        let featured = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func featuredTile(", in: stage))
        XCTAssertTrue(featured.contains(".onTapGesture { onStageTap() }"), "le toucher à la une est le toucher de la scène")
        XCTAssertFalse(featured.contains("choose(.grid)"), "le toucher à la une ne rend pas la grille")
        let capsule = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var spotlightControls: some View", in: stage))
        XCTAssertTrue(capsule.contains("press(button, from: level, isScreenShare: isScreenShare)"))
        let press = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func press(", in: stage))
        XCTAssertTrue(press.contains("if button == .grid { choose(.grid) }"), "la capsule rend la grille")
        for level in [GroupCallFullScreenLevel.off, .fullScreen, .total] {
            for isScreenShare in [false, true] {
                XCTAssertEqual(GroupCallSpotlight.capsuleButtons(level: level, isScreenShare: isScreenShare).first, .grid,
                               "« Revenir à la grille » ouvre la capsule à chaque niveau (\(level), partage : \(isScreenShare))")
            }
        }
        let layout = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var groupStageLayout: some View", in: try callViewCode()))
        XCTAssertTrue(layout.contains("onStageTap: toggleControls"))
    }

    /// #17949 — en groupe, la grille se resserre au-dessus de la pilule agrandie (rangées, option,
    /// sous-titres, journal) : elles sont dans le MÊME flux, la grille d'abord, jamais l'une
    /// par-dessus l'autre ; les vignettes se partagent la hauteur laissée, donc leurs plaques du bas
    /// restent visibles au-dessus de la pilule. Sous le minimum de la grille, ce sont les rangées
    /// qui défilent. iOS le tenait déjà : témoin.
    func test_groupGrid_tightensAboveTheGrownPill_neverUnderIt() throws {
        let layout = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private var groupStageLayout: some View", in: try callViewCode()))
        XCTAssertTrue(layout.contains("VStack(spacing: MeeshySpacing.sm) {"))
        XCTAssertFalse(layout.contains("ZStack"), "la pilule ne se pose pas sur la grille")
        XCTAssertFalse(layout.contains(".overlay(alignment: .bottom)"))
        let grid = try XCTUnwrap(layout.range(of: "GroupCallStageView("))
        let pill = try XCTUnwrap(layout.range(of: "callControlsBlock"))
        XCTAssertLessThan(grid.lowerBound, pill.lowerBound, "la grille au-dessus de la pilule")
        XCTAssertTrue(layout.contains(".frame(minHeight: CallGroupStageSizing.minimumGridHeight)"))
        let tiles = try XCTUnwrap(DeclarationBodyScanner.body(containing: "private func grid(", in: try stageSource()))
        XCTAssertTrue(tiles.contains("(size.height - Self.spacing * CGFloat(layout.rows - 1)) / CGFloat(layout.rows)"), "les vignettes tiennent dans la hauteur laissée par la pilule")
        let pillSource = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Pill.swift"))
        let rows = try block("private func unfoldedRows<Content: View>(", until: "private var baseRow: some View {", in: pillSource)
        XCTAssertTrue(rows.contains("ScrollView(.vertical, showsIndicators: false) { rows }"), "au minimum de la grille, les rangées défilent")
    }

    // MARK: - #24196 — le nom de l'auteur d'une réaction, sans verre

    /// Texte nu, contour fin et ombre portée : lisible sur une vidéo claire comme sombre, sans pastille.
    func test_reactionAuthor_isOutlinedText_notAGlassChip() throws {
        let source = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallControlsViews.swift"))
        let view = try XCTUnwrap(source.range(of: "struct CallFloatingReactionView: View"))
        let body = source[view.upperBound...].prefix(1200)
        XCTAssertFalse(body.contains("callChromeGlass"), "plus de cadre de verre autour du nom")
        XCTAssertTrue(body.contains(".modifier(CallTextOnMediaOutline())"))
        XCTAssertTrue(source.contains("struct CallTextOnMediaOutline: ViewModifier"))
        XCTAssertTrue(source.contains("MeeshyColors.mediaBackdrop"), "le contour vient de la palette, jamais d'une couleur codée en dur")
    }

    /// #25705 — la puce choisie a UNE recette : le bandeau et les ambiances du cadre l'appellent tous deux.
    func test_selectedChip_hasOneRecipe_sharedByTheBannerAndTheMoods() throws {
        for path in ["Meeshy/Features/Call/Views/CallInAppBannerView.swift", "Meeshy/Features/Call/Views/CallFrameMoodChips.swift"] {
            let source = AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
            XCTAssertTrue(source.contains(".modifier(CallSelectableChip(isSelected: isSelected"), "\(path) appelle la recette")
            XCTAssertFalse(source.contains("Capsule().fill(isSelected ? Color.white : Color.clear)"), "\(path) ne redessine pas la puce choisie")
        }
    }

    /// #25705 — le chrono du mode caméra est du verre du kit, et son point rouge est celui de la plaque d'enregistrement.
    func test_cameraRecordingClock_isKitGlass_andSharesTheRecordingDot() throws {
        let carousel = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallModeCarousel.swift"))
        XCTAssertTrue(carousel.contains("CallRecordingDot(diameter: 8)"))
        XCTAssertTrue(carousel.contains(".meeshyGlass(in: Capsule(), tone: .deep)"))
        XCTAssertFalse(carousel.contains(".background(Capsule().fill(Color.black.opacity(MeeshyOpacity.strong)))"), "aucune capsule sombre faite main")
        let recording = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallRecordingControls.swift"))
        XCTAssertTrue(recording.contains("CallRecordingDot()"))
    }

    /// #25705 — les pastilles d'état de l'appel sont du kit : le verre sur la vignette réduite, la pastille K41 dans le détail de la qualité.
    func test_statePills_areKitSurfaces() throws {
        let badges = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallReducedFrameBadges.swift"))
        XCTAssertTrue(badges.contains(".meeshyGlass(in: Circle(), tone: .deep)"))
        XCTAssertFalse(badges.contains("Circle().fill(Color.black.opacity("), "aucun disque sombre fait main")
        let quality = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallQualitySheet.swift"))
        XCTAssertTrue(quality.contains("MeeshyBadge(.label(overall.label), surface: .tonal, tint: overall.tint)"))
        XCTAssertFalse(quality.contains("Capsule().fill(overall.tint.opacity("), "aucune capsule teintée faite main")
    }
}

