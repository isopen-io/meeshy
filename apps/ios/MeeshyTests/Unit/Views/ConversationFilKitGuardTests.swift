import XCTest
import MeeshySDK
@testable import Meeshy

/// #21691 — le fil de conversation porte le verre et le mouvement du KIT : aucun
/// fichier passé par la passe ne redessine un fond flou (`.ultraThinMaterial`,
/// `adaptiveGlass`, `adaptiveLiquidGlass`) ni ne redéclare un ressort ou une
/// courbe (`.spring(`, `.easeInOut`, `.easeOut(`) — ils passent par
/// `meeshyGlass` / `MeeshyGlassButton` et par les jetons de `MeeshyMotion`, qui
/// respectent « Réduire les animations » par les mêmes API.
@MainActor
final class ConversationFilKitGuardTests: XCTestCase {

    private static let views = "Meeshy/Features/Main/Views/"
    private static let components = "Meeshy/Features/Main/Components/"

    private static let handDrawnGlass = [".ultraThinMaterial", ".adaptiveGlass(", ".adaptiveLiquidGlass("]
    private static let localCurves = [".spring(", ".easeInOut", ".easeOut("]

    /// Les fichiers dont le verre ET le mouvement sont ceux du kit.
    private static let fullyConverted = [
        views + "ConversationLayers/ConversationHeaderGlassGlyph.swift",
        views + "ConversationLayers/ConversationHeaderTalkieButton.swift",
        views + "ConversationLayers/ConversationHeaderBringButton.swift",
        views + "ConversationLayers/ConversationHeaderCallButton.swift",
        views + "ConversationHelperViews.swift",
        views + "ConversationView+MessageRow.swift",
        views + "ConversationLayers/ConversationQuickReactionLayer.swift",
        views + "ConversationView+MessageListLayer.swift",
        views + "ConversationView+ErrorBanner.swift",
        views + "ConversationLayers/ConversationBodyStage.swift",
        views + "ConversationLayers/ConversationComposerLayers.swift",
        views + "ConversationView+ComposerBanners.swift",
        views + "ConversationSelectionBar.swift",
        views + "BubbleSwipeContainer.swift",
        views + "Bubble/MessageDaySeparator.swift",
        views + "Bubble/MessageDayStickyOverlay.swift",
        views + "Bubble/BubbleFailedRetryBar.swift",
        views + "Bubble/BubbleCarouselView.swift",
        views + "ConversationView+Composer.swift",
        views + "ConversationView+ComposerAttachments.swift",
        views + "ConversationView+Header.swift",
        views + "ConversationHeaderLifetime.swift",
    ]

    /// Verre du kit, et aucun ressort local ; une courbe nommée par un jeton de
    /// l'app (`FocalMetrics`) peut y rester.
    private static let kitGlassNoSpring = [
        views + "ConversationExpandedHeaderBand.swift",
    ]

    private func source(_ relativeToApp: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .appendingPathComponent(relativeToApp)
        return AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
    }

    func test_convertedFiles_drawNoGlassOutsideTheKit() throws {
        for file in Self.fullyConverted {
            let text = try source(file)
            for token in Self.handDrawnGlass {
                XCTAssertFalse(text.contains(token), "\(file) redessine un verre hors du kit (\(token))")
            }
        }
    }

    func test_convertedFiles_declareNoLocalCurve() throws {
        for file in Self.fullyConverted {
            let text = try source(file)
            for token in Self.localCurves {
                XCTAssertFalse(text.contains(token), "\(file) redéclare une courbe locale (\(token)) au lieu d'un jeton de MeeshyMotion")
            }
        }
    }

    func test_partlyConvertedFiles_drawNoGlassOutsideTheKit_andDeclareNoSpring() throws {
        for file in Self.kitGlassNoSpring {
            let text = try source(file)
            for token in Self.handDrawnGlass + [".spring("] {
                XCTAssertFalse(text.contains(token), "\(file) : \(token) hors du kit")
            }
        }
    }

    func test_headerGlassButtons_answerThePressThroughTheKitStyle() throws {
        for file in [Self.views + "ConversationLayers/ConversationHeaderBringButton.swift",
                     Self.views + "ConversationLayers/ConversationHeaderCallButton.swift"] {
            let text = try source(file)
            XCTAssertFalse(text.contains(".buttonStyle(.plain)"),
                           "\(file) : `.plain` empêche le verre dessiné de répondre à l'appui")
            XCTAssertTrue(text.contains(".buttonStyle(MeeshyGlassPressStyle())"), file)
        }
    }

    func test_callPills_keepTheSemanticGreen_notTheAccent() throws {
        let call = try source(Self.views + "ConversationLayers/ConversationHeaderCallButton.swift")
        XCTAssertTrue(call.contains(".meeshyGlass(in: Capsule(), tone: .theme, tint: MeeshyColors.success"),
                      "la pastille d'un appel en cours est du verre du kit teinté du vert sémantique")
        XCTAssertTrue(call.contains("CallHeaderDurationLabel()"), "la puce « revenir à l'appel » garde sa durée (§104)")
    }

    /// La rangée d'actions de la barre de réaction rapide n'était jamais rendue
    /// (`emojiOnlyMode` n'avait qu'un écrivain, qui le levait) : du code mort,
    /// retiré. Répondre, Copier, Transférer et Supprimer restent au menu d'appui
    /// long, au glissé et aux actions VoiceOver.
    func test_quickReactionBar_carriesNoDeadActionRow() throws {
        XCTAssertFalse(try source(Self.views + "ConversationView+MessageRow.swift").contains("QuickReactionActionsRow"))
        XCTAssertFalse(try source(Self.views + "ConversationLayers/ConversationQuickReactionLayer.swift").contains("QuickReactionActionsRow"))
        XCTAssertFalse(try source(Self.views + "ConversationOverlayState.swift").contains("emojiOnlyMode"))
    }

    func test_quickReactionBar_sitsBesideTheBubble_notCentered() throws {
        let bar = try source(Self.views + "ConversationLayers/ConversationQuickReactionLayer.swift")
        XCTAssertTrue(bar.contains("QuickReactionBarPlacement.horizontal("), "la barre lit la loi de placement horizontal")
        XCTAssertFalse(bar.contains(".frame(maxWidth: .infinity, alignment: .center)"), "la barre ne se centre plus sur l'écran")
        XCTAssertTrue(bar.contains(".accessibilityAction { onClose() }"), "le fond qui ferme la barre garde son action VoiceOver")
        XCTAssertTrue(try source(Self.views + "ConversationView+MessageRow.swift").contains("onClose: { closeReactionBar() }"),
                      "fermer la barre passe par l'unique fermeture de l'hôte")
    }

    func test_searchResultsBanner_isKitGlass_andStaysOutOfTheTouch() throws {
        let row = try source(Self.views + "ConversationView+MessageRow.swift")
        XCTAssertTrue(row.contains(".meeshyGlass(in: Capsule(), tone: .theme)"), "le bandeau de résultats est du verre du kit, non interactif")
        XCTAssertTrue(row.contains(".allowsHitTesting(false)"), "le bandeau laisse passer le toucher vers les bulles filtrées")
    }

    func test_errorBanner_closesWithANamedKitButton_belowTheMeasuredBand() throws {
        let banner = try source(Self.views + "ConversationView+ErrorBanner.swift")
        XCTAssertTrue(banner.contains("MeeshyGlassButton("), "le ✕ de la bannière est un bouton du kit, avec sa cible de toucher")
        XCTAssertTrue(banner.contains("String(localized: \"common.close\""), "le ✕ se nomme « Fermer »")
        XCTAssertTrue(banner.contains("ConversationHeaderClearance.top(for: .errorBanner"), "la bannière se pose sous la bande mesurée")
        XCTAssertFalse(banner.contains("showOptions ? 72 : 56"))
        let row = try source(Self.views + "ConversationView+MessageRow.swift")
        XCTAssertFalse(row.contains("showOptions ? 140 : 100"), "le bandeau de résultats se pose sous la bande mesurée")
    }

    func test_composerBanners_closeWithKitButtons_andTheEditPencilNoLongerRepeatsTheTitle() throws {
        let banners = try source(Self.views + "ConversationView+ComposerBanners.swift")
        XCTAssertEqual(banners.components(separatedBy: "MeeshyGlassButton(").count - 1, 2,
                       "les ✕ des bandeaux réponse et édition sont des boutons de verre du kit")
        XCTAssertTrue(banners.contains("conversation.view.composer.cancel_reply"))
        XCTAssertTrue(banners.contains("conversation.view.composer.cancel_edit"))
        XCTAssertFalse(banners.contains("Image(systemName: \"pencil\")"),
                       "le crayon redisait le titre « Modifier le message »")
        XCTAssertTrue(banners.contains("editingOriginalContent"), "le texte original reste la référence de l'édition")
        XCTAssertTrue(banners.contains("conversation.view.composer.editing_in_progress"))
        XCTAssertTrue(banners.contains(".ignoresSafeArea(edges: .bottom)"),
                      "le verre des zones mineur / fermée / bloquée descend sous l'indicateur d'accueil")
    }

    func test_swipeContainer_paintsTheConversationAccent_passedAsAPrimitive() throws {
        let swipe = try source(Self.views + "BubbleSwipeContainer.swift")
        XCTAssertTrue(swipe.contains("let accentHex: String"), "l'accent arrive en valeur primitive")
        XCTAssertFalse(swipe.contains("Color.accentColor"), "le cercle de sélection porte l'accent de la conversation")
        XCTAssertFalse(swipe.contains("MeeshyColors.brandPrimary"), "la flèche du glissé porte l'accent de la conversation")
        XCTAssertFalse(swipe.contains("@ObservedObject"), "la cellule n'observe aucun singleton")
        XCTAssertTrue(swipe.contains("meeshyForceReduceMotion") && swipe.contains("accessibilityReduceMotion"),
                      "le retour au repos lit les deux interrupteurs de mouvement réduit")
        let rows = try source(Self.views + "MessageListViewController+Rows.swift")
        XCTAssertTrue(rows.contains("accentHex: self.accentColor"), "la rangée passe l'accent du fil au conteneur")
    }

    func test_reactionAddChip_isA28ptKitGlassDisc_onA40ptTarget() throws {
        XCTAssertEqual(BubbleReactionsOverlay.chipDiameter, 28)
        XCTAssertEqual(BubbleReactionsOverlay.hitDiameter, 40, "la cible ne s'élargit pas : elle chevauche déjà la dernière pastille")
        let overlay = try source(Self.views + "Bubble/BubbleReactionsOverlay.swift")
        XCTAssertTrue(overlay.contains(".frame(width: Self.chipDiameter, height: Self.chipDiameter)"),
                      "le disque est dimensionné par la constante que la loi de pose lit")
        XCTAssertTrue(overlay.contains(".meeshyGlass(in: Circle(), tone: .theme, tint: accent"), "le disque est du verre du kit teinté à l'accent")
        XCTAssertFalse(overlay.contains(".spring("), "la comète atterrit par la recette celebrate")
        XCTAssertFalse(overlay.contains(".easeOut("), "le tremblement s'amortit par un jeton")
    }

    // MARK: - #25984 — le « + » répond au contact, un appui long n'ouvre qu'une chose

    func test_reactionStrip_answersOnContact_andClaimsItsHold() throws {
        let overlay = try source(Self.views + "Bubble/BubbleReactionsOverlay.swift")
        XCTAssertEqual(overlay.components(separatedBy: ".modifier(ElasticPress())").count - 1, 2,
                       "le « + » et la pastille répondent dès le contact")
        XCTAssertEqual(overlay.components(separatedBy: ".onLongPressGesture(minimumDuration: MessagePressClaim.pieceMinimumDuration)").count - 1, 2,
                       "leur appui long part avant celui de la rangée")
        XCTAssertTrue(overlay.contains("MessagePressClaim.claim()"), "sinon la rangée ouvre aussi le menu du message")
        let focus = try source("Meeshy/Features/Focal/Row/FocalFocusChrome.swift")
        XCTAssertTrue(focus.contains("ComposerHoldButton("), "le relâcher de l'appui long ne bascule pas la réaction")
        XCTAssertTrue(focus.contains("MessagePressClaim.claim()"))
    }

    func test_quickBarPlus_opensTheFullPicker_withoutWaiting() throws {
        let row = try source(Self.views + "ConversationView+MessageRow.swift")
        let start = try XCTUnwrap(row.range(of: "private func expandQuickBarToFullPicker("))
        let end = try XCTUnwrap(row.range(of: "func closeReactionBar()", range: start.upperBound..<row.endIndex))
        let door = row[start.lowerBound..<end.lowerBound]
        XCTAssertTrue(door.contains("overlayState.fullReactionPickerMessage = msg"))
        XCTAssertFalse(door.contains("asyncAfter"))
    }

    /// Le `Button` du cœur se déclenche aussi au relâcher de l'appui long qui
    /// ouvre la palette : sans loquet, l'ouvrir posait un ❤️.
    func test_heartHold_opensThePalette_withoutAlsoLiking() throws {
        let trigger = try source(Self.views + "ReactionPaletteModifier.swift")
        XCTAssertTrue(trigger.contains("hold.fire()"))
        for file in ["PostDetailView+Actions.swift", "ReelsPlayerView+ActionRail.swift"] {
            let code = try source(Self.views + file)
            XCTAssertTrue(code.contains("guard !reactionPalette.hold.consumesTap()"), file)
            XCTAssertTrue(code.contains(".reactionPaletteTrigger($reactionPalette)"), file)
        }
    }

    /// Le nom accessible d'une pastille de réaction vient du catalogue, au
    /// pluriel de la langue courante — plus de « reaction(s), vous avez reagi »
    /// écrit en dur, sans accents ni traduction.
    func test_reactionPillLabel_comesFromTheCatalog() throws {
        let overlay = try source(Self.views + "Bubble/BubbleReactionsOverlay.swift")
        XCTAssertTrue(overlay.contains("\"bubble.reactions.pill.count\""))
        XCTAssertTrue(overlay.contains("\"bubble.reactions.pill.includes_me\""))
        XCTAssertFalse(overlay.contains("vous avez reagi"))
        let row = try source(Self.views + "ConversationView+MessageRow.swift")
        XCTAssertTrue(row.contains("String.localizedStringWithFormat(String(localized: \"conversation.view.search.results_count\""),
                      "le compte de résultats suit le pluriel du catalogue, plus « 1 résultat(s) »")
    }

    func test_reactionPillLabel_namesTheEmojiAndTheCount() {
        let label = BubbleReactionsOverlay.pillAccessibilityLabel(ReactionSummary(emoji: "👍", count: 3, includesMe: false))
        XCTAssertTrue(label.hasPrefix("👍 "))
        XCTAssertTrue(label.contains("3"))
        let mine = BubbleReactionsOverlay.pillAccessibilityLabel(ReactionSummary(emoji: "👍", count: 3, includesMe: true))
        XCTAssertTrue(mine.hasPrefix(label), "réagir soi-même s'ajoute au nom, sans le remplacer")
        XCTAssertGreaterThan(mine.count, label.count)
    }

    func test_daySeparator_carriesTheConversationAccent_inItsEquality() {
        let a = MessageDaySeparator(label: "Hier", isDark: false, accentHex: "FF0000")
        let b = MessageDaySeparator(label: "Hier", isDark: false, accentHex: "00FF00")
        XCTAssertNotEqual(a, b, "changer l'accent de la conversation repeint la pastille de jour")
        XCTAssertEqual(a, MessageDaySeparator(label: "Hier", isDark: false, accentHex: "FF0000"))
    }

    func test_daySeparator_isNonInteractiveKitGlass_withoutHardcodedIndigo() throws {
        let separator = try source(Self.views + "Bubble/MessageDaySeparator.swift")
        XCTAssertTrue(separator.contains(".meeshyGlass(in: Capsule(), tone: .theme)"))
        XCTAssertFalse(separator.contains("indigo"), "texte et liseré portent l'accent de la conversation")
    }

    func test_retryBar_readsBothReduceMotionSwitches_andLoopsThroughTheKit() throws {
        let bar = try source(Self.views + "Bubble/BubbleFailedRetryBar.swift")
        XCTAssertTrue(bar.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
        XCTAssertTrue(bar.contains("MeeshyMotion.loopAnimation(.pulse, isRunning: isRetrying, reduce: reduceMotion)"))
        XCTAssertFalse(bar.contains(".repeatForever("))
    }

    func test_carousel_closesWithAKitButton_andStillReleasesTheInlinePlayer() throws {
        let carousel = try source(Self.views + "Bubble/BubbleCarouselView.swift")
        XCTAssertTrue(carousel.contains("MeeshyGlassButton("))
        XCTAssertTrue(carousel.contains("SharedAVPlayerManager.shared.releaseInline("), "fermer libère le lecteur vidéo de la page")
        XCTAssertTrue(carousel.contains(".accessibilityAdjustableAction"), "les points gardent leur action réglable")
    }

    func test_bubbleMedia_andReveal_declareNoLocalSpring() throws {
        for file in ["Bubble/BubbleStandardLayout+Media.swift", "Bubble/BubbleStandardLayout+Reveal.swift",
                     "Bubble/BubbleStandardLayout+Attachments.swift", "Bubble/BubbleBlurRevealLifecycle.swift"] {
            XCTAssertFalse(try source(Self.views + file).contains(".spring("), "\(file) redéclare un ressort local")
        }
        let lifecycle = try source(Self.views + "Bubble/BubbleBlurRevealLifecycle.swift")
        XCTAssertEqual(lifecycle.components(separatedBy: "MeeshyMotion.animation(named: .reveal").count - 1, 2,
                       "la révélation suit la recette reveal, sur ses deux chemins")
    }

    /// Le flottement du sticker lit les DEUX interrupteurs de mouvement réduit :
    /// l'interrupteur de l'app coupait déjà le reste du fil, pas lui.
    func test_stickerFloat_readsBothReduceMotionSwitches() throws {
        let float = try source(Self.views + "Bubble/BubbleStickerFloat.swift")
        XCTAssertTrue(float.contains("meeshyForceReduceMotion"))
        XCTAssertTrue(float.contains("MeeshyMotion.shouldReduce("))
    }

    // MARK: - La barre de saisie (partagée : fil, commentaires, posts, stories)

    private static let composerBarFiles = [
        "UniversalComposerBar.swift", "UniversalComposerBar+Attachments.swift", "UniversalComposerBar+Layout.swift",
        "UniversalComposerBar+Protections.swift", "UniversalComposerBar+Send.swift", "UniversalComposerBar+Drop.swift",
        "UniversalComposerBar+Toolbar.swift",
    ]

    func test_composerBar_declaresNoLocalSpringOrCurve() throws {
        for file in Self.composerBarFiles {
            let text = try source(Self.components + file)
            for token in Self.localCurves {
                XCTAssertFalse(text.contains(token), "\(file) redéclare une courbe locale (\(token))")
            }
        }
    }

    func test_composerBar_readsBothReduceMotionSwitches() throws {
        let bar = try source(Self.components + "UniversalComposerBar.swift")
        XCTAssertTrue(bar.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    /// L'envoi part au toucher de Retour : la barre n'a plus de bouton d'envoi
    /// (décision porteur 10, `af6c2cb638`) et l'envoi optimiste n'attend aucun
    /// rebond (parité avec `composer.tsx`).
    func test_returnKey_sendsAtTouch_withoutWaitingForABounce() throws {
        let send = try source(Self.components + "UniversalComposerBar+Send.swift")
        let field = try source(Self.components + "UniversalComposerBar+Recording.swift")
        XCTAssertFalse(send.contains("var sendButton: some View {"), "la barre ne porte plus de bouton d'envoi")
        XCTAssertTrue(field.contains(".submitLabel(.send)"), "la touche Retour dit « Envoyer »")
        guard let submit = field.range(of: ".onSubmit {") else { return XCTFail("onSubmit introuvable") }
        let action = String(field[submit.upperBound...].prefix(120))
        XCTAssertTrue(action.contains("handleSend()"))
        XCTAssertFalse(action.contains("asyncAfter"), "l'envoi ne part plus après un délai d'animation")
        XCTAssertFalse(send.contains("sendBounce"))
    }

    func test_foldChevron_isKitGlass_answeringThePress() throws {
        let toolbar = try source(Self.components + "UniversalComposerBar+Toolbar.swift")
        guard let start = toolbar.range(of: "func foldButton(") else { return XCTFail("foldButton introuvable") }
        let fold = String(toolbar[start.lowerBound...].prefix(900))
        XCTAssertTrue(fold.contains(".meeshyGlass(in: Circle(), tone: .theme, isInteractive: true)"))
        XCTAssertTrue(fold.contains(".buttonStyle(MeeshyGlassPressStyle())"))
        XCTAssertTrue(fold.contains("Image(systemName: fold.symbol)"))
    }

    func test_minimizedVoiceDisc_isAKitGlassFace_notANestedButton() throws {
        let minimized = try source(Self.components + "ComposerMinimizedButton.swift")
        XCTAssertTrue(minimized.contains("MeeshyGlassButtonFace(systemImage: \"mic.fill\", size: .s44"))
        XCTAssertFalse(minimized.contains("MeeshyGlassButton("), "pas de bouton imbriqué dans le bouton qui porte la légende")
        XCTAssertFalse(minimized.contains(".ultraThinMaterial"))
        XCTAssertTrue(minimized.contains("composer.minimized.voice"), "la légende « Vocal » reste")
        XCTAssertTrue(minimized.contains(".frame(width: 50, height: 50)"), "Écrire reste l'action principale, à 50 pt")
    }

    // MARK: - Le menu d'appui long, « Plus… » et la flamme

    /// Le menu d'appui long : plus aucun ressort local, et le retour du geste
    /// lit les DEUX interrupteurs de mouvement réduit (l'interrupteur de l'app
    /// n'était pas lu par le `@GestureState`).
    func test_overlayMenu_animatesThroughTheKit_andReadsBothSwitches() throws {
        let menu = try source(Self.components + "MessageOverlayMenu.swift")
        XCTAssertFalse(menu.contains(".spring("), "le menu s'anime par les jetons de MeeshyMotion")
        XCTAssertTrue(menu.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
        XCTAssertTrue(menu.contains("userForced: MeeshyAccessibilityPreferences.shared.reduceMotion"),
                      "le retour du geste lit l'interrupteur de l'app")
        XCTAssertTrue(menu.contains(".meeshyMotion(.rise, value: isVisible)"))
    }

    /// « Plus… » : verre du kit, ✕ du kit nommés « Fermer », cascade par le
    /// décalage du kit, aucun ressort ni courbe locale.
    func test_moreSheet_isKitGlass_closesWithNamedKitButtons_andCascadesThroughTheKit() throws {
        let sheet = try source(Self.components + "MessageMoreSheet.swift")
        for token in Self.handDrawnGlass + Self.localCurves {
            XCTAssertFalse(sheet.contains(token), "MessageMoreSheet garde \(token)")
        }
        guard let close = sheet.range(of: "private var closeButton: some View {") else { return XCTFail("✕ du haut introuvable") }
        let closeBody = String(sheet[close.lowerBound...].prefix(600))
        XCTAssertTrue(closeBody.contains("common.close\", defaultValue: \"Fermer\""),
                      "le ✕ du haut ferme : il s'appelle « Fermer »")
        XCTAssertFalse(closeBody.contains("common.cancel"),
                       "le ✕ du haut ferme : il ne s'appelle pas « Annuler » (celui de la boîte « Ce média » annule, lui)")
        XCTAssertEqual(sheet.components(separatedBy: "MeeshyGlassButton(").count - 1, 2, "les deux ✕ sont ceux du kit")
        XCTAssertTrue(sheet.contains("MeeshyMotion.delay(index: index)"), "la grille entre en cascade par le décalage du kit")
        XCTAssertTrue(sheet.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    /// La flamme : verre du kit, neutre (ni teinte ni accent) ; ressorts
    /// remplacés par les jetons. L'acte qui avance n'a plus de capsule à lui :
    /// il passe par la pastille de synchronisation (#25336).
    func test_headerFlame_andActPill_animateThroughTheKit_withNeutralGlass() throws {
        let flame = try source(Self.views + "ConversationHeaderFlame.swift")
        for token in Self.handDrawnGlass + [".spring(", ".easeInOut"] {
            XCTAssertFalse(flame.contains(token), "ConversationHeaderFlame garde \(token)")
        }
        XCTAssertTrue(flame.contains(".meeshyMotion(.morph, value: text)"), "le compteur défile au jeton morph")
        XCTAssertTrue(flame.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
        guard let pill = flame.range(of: "struct ConversationActAdvancePill") else { return XCTFail("pastille d'acte introuvable") }
        let body = String(flame[pill.lowerBound...].prefix(1800))
        XCTAssertFalse(body.contains("Capsule()"), "l'acte ne peint plus sa capsule : la pastille de synchronisation le dit")
        XCTAssertTrue(body.contains(".allowsHitTesting(false)"), "l'ancre reste insensible au toucher")
        XCTAssertTrue(body.contains("SyncPillAnnouncements.shared.post("), "l'acte passe par la pastille de synchronisation")
    }

    /// « Hors ligne » est dit une fois, par le bandeau de connexion : la
    /// capsule de retour au bas ne porte plus un `isOffline` factice qui
    /// prétendait suivre le réseau en rendant toujours `false`.
    func test_scrollToBottomCapsule_doesNotRepeatTheOfflineBanner() throws {
        let indicators = try source(Self.views + "ConversationView+ScrollIndicators.swift")
        XCTAssertFalse(indicators.contains("var isOffline: Bool"), "plus de propriété factice")
        XCTAssertTrue(indicators.contains("isOffline: false,"))
        let view = try source(Self.views + "ConversationView.swift")
        XCTAssertTrue(view.contains("ConnectionBanner("), "le fil garde le bandeau qui dit « Hors ligne »")
    }
}
