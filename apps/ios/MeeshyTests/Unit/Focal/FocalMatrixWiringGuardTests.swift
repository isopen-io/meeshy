// apps/ios/MeeshyTests/Unit/Focal/FocalMatrixWiringGuardTests.swift

import XCTest
@testable import Meeshy

/// Gardes de CÂBLAGE des correctifs de matrice §5 (audit 2026-08-18) — le
/// patron « mount guard » du dépôt (leçon 257) : chaque correctif de la
/// passe « Focal Grandeur Nature » a un témoin qui rougit si son montage
/// disparaît. RETRAIT FOCAL iOS (2026-08-18) : les suites de lois du pass
/// (`FocalSpecCurveTests`, `FocalScrollPassGeometryTests`) sont parties avec
/// lui ; ici restent épinglés les branchements Script/temps réel que
/// l'audit a trouvés morts ou absents :
/// effets jamais fournis, flou ignoré, retry sans consommateur, chip 🌐
/// inerte, présence figée, reconfigure ciblé non différé, pose
/// d'atterrissage jamais déclenchée, badge non-lus comptant ses propres
/// envois, fantômes élus.
@MainActor
final class FocalMatrixWiringGuardTests: XCTestCase {

    private func source(_ relativePath: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Unit/Focal
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // apps/ios
            .appendingPathComponent(relativePath)
        return try AppSourceGuard.text(at: url)
    }

    private func stripped(_ relativePath: String) throws -> String {
        let chrome = relativePath == rowPath
            ? "\n" + (try source("Meeshy/Features/Focal/Row/FocalFocusChrome.swift"))
            : ""
        return AppSourceGuard.stripComments(try source(relativePath) + chrome)
    }

    private var hostPath: String { "Meeshy/Features/Main/Views/MessageListViewController.swift" }
    private var rowPath: String { "Meeshy/Features/Focal/Row/FocalRow.swift" }

    // MARK: - Effets (matrice « Effets, mentions, appels »)

    func test_host_feedsMessageEffectsToTheRowInput() throws {
        XCTAssertTrue(
            try stripped(hostPath).contains("effects: message.effects"),
            "l'hôte doit fournir `effects: message.effects` à FocalRowInput — resté au défaut .none, aucune rangée Focal ne joue le moindre effet (feature morte, audit 2026-08-18)"
        )
    }

    // MARK: - Flou de confidentialité (matrice « Éphémère / flou / vue unique »)

    func test_focalRow_mountsTheProtectedContentWrapper() throws {
        let code = try stripped(rowPath)
        XCTAssertTrue(
            code.contains("FocalProtectedContent("),
            "FocalRow doit envelopper son bloc contenu dans FocalProtectedContent — sans lui, un message protégé (isBlurred) s'affiche EN CLAIR en Focal (régression de confidentialité)"
        )
        // #7452 a ÉLARGI ce montage de `isBlurred` à `requiresVeil`, et ce
        // témoin exigeait encore l'ancien littéral — il est donc devenu rouge
        // sur `dev` en refusant exactement la généralisation qui a corrigé un
        // défaut de confidentialité : un TEXTE à vue unique s'affichait en
        // clair, « Voir une fois » n'existant que sur les médias.
        //
        // La condition n'est pas affaiblie, elle est STRICTEMENT plus large :
        // `MessageProtectionDescriptor.requiresVeil` rend
        // `badges.contains(.viewOnce) || badges.contains(.blurred)`. Elle reste
        // une valeur du MODÈLE — ce que ce témoin garde vraiment — et la
        // branche conditionnelle subsiste, donc un message ordinaire ne paie
        // toujours ni le `@StateObject` ni le modificateur.
        //
        // > Un témoin qui épingle le NOM d'un prédicat plutôt que sa
        // > PROPRIÉTÉ vote contre toute généralisation de ce prédicat, y
        // > compris celle qui répare un défaut.
        XCTAssertTrue(
            code.contains("if content.requiresVeil {"),
            "le montage du wrapper est piloté par content.requiresVeil (branche conditionnelle : un message ordinaire ne paie ni le @StateObject ni le modificateur) — la valeur du modèle, jamais un défaut"
        )
    }

    // MARK: - Bande retry (matrice « Envoi optimiste / échec »)

    func test_focalRow_rendersTheFailedRetryBar() throws {
        let code = try stripped(rowPath)
        XCTAssertTrue(
            code.contains("BubbleFailedRetryBar(onRetry:"),
            "FocalRow doit monter BubbleFailedRetryBar pour un envoi échoué — onRetry était câblé par l'hôte mais AUCUNE vue Focal ne le consommait (message échoué sans issue)"
        )
        XCTAssertTrue(
            code.contains("content.meta.deliveryStatus == .failed"),
            "la bande retry est gatée sur l'état .failed du message sortant — même règle que la bulle (isFailedOutgoing)"
        )
    }

    // MARK: - Drapeau langue d'origine (arbitrage user 2026-08-18)

    /// L'ancien toggle unique `originalLanguageFlag` a quitté `FocalRow` avec
    /// son dernier appelant (2026-09-25) : l'action « Voir en français » porte
    /// le geste (test suivant). L'invariant qui lui survit : l'icône translate
    /// reste hors de la rangée.
    func test_translateChip_staysRemovedFromTheRow() throws {
        let code = try stripped(rowPath)
        XCTAssertFalse(
            code.contains("translationChip") || code.contains("systemName: \"globe\""),
            "l'icône translate (chip 🌐) reste RETIRÉE de la rangée — la bascule est l'action de traduction"
        )
    }

    /// Arbitrage user 2026-08-18 (bis) : le drapeau vit EN BAS de la rangée,
    /// juste avant les réactions — commun aux messages texte et aux
    /// attachements audio porteurs de traductions — et plus jamais dans le
    /// fil du texte.
    ///
    /// RECALIBRAGE 2026-08-21 (« Focal revient en passe MINIMALE », commit
    /// `45356f760`) : la RÈGLE n'a pas bougé, la SONDE si. La rangée monte
    /// désormais le (+) de réaction rapide sur le dernier message reçu, via le
    /// prédicat partagé `BubbleReactionsOverlay.isMounted(...)` hissé en tête de
    /// `flagAndReactionsRow`. Ce call-site NE REND RIEN mais porte le nom du
    /// type : chercher `BubbleReactionsOverlay` nu faisait pointer la sonde sur
    /// la DÉCISION de montage (avant le drapeau) au lieu du SITE DE RENDU
    /// (après), et rougir pour une consolidation qui respectait l'arbitrage.
    /// On ancre donc sur l'initialiseur `BubbleReactionsOverlay(` — que
    /// `.isMounted(` ne peut pas matcher.
    func test_versionFlag_sharesTheReactionsLine_flagFirst_notInsideTheTextBlock() throws {
        let code = try stripped(rowPath)
        guard let rowStart = code.range(of: "var flagAndReactionsRow") else {
            return XCTFail("`flagAndReactionsRow` introuvable — drapeau + réactions vivent sur LA MÊME ligne, en bas de la rangée")
        }
        let rowBody = String(code[rowStart.lowerBound...].prefix(1400))
        // Les drapeaux sont devenus UNE action (#26314). L'invariant ne bouge
        // pas : elle vient EN PREMIER, sur la même HStack que les réactions.
        guard let flagPos = rowBody.range(of: "TranslationActionMark("),
              let reactionsPos = rowBody.range(of: "BubbleReactionsOverlay(")
        else { return XCTFail("drapeaux ou réactions RENDUS absents de flagAndReactionsRow (le prédicat `.isMounted(` ne compte pas — il ne rend rien)") }
        XCTAssertTrue(
            flagPos.lowerBound < reactionsPos.lowerBound,
            "le drapeau vient EN PREMIER, avant les réactions, sur la même ligne (HStack) — user 2026-08-18"
        )
        XCTAssertTrue(
            rowBody.contains("HStack"),
            "drapeau et réactions partagent une HStack — jamais deux lignes empilées"
        )
        guard let textBlockStart = code.range(of: "private var textBlock"),
              let textBlockEnd = code.range(of: "private var expansion:")
        else { return XCTFail("bornes du textBlock introuvables") }
        let textBlockBody = code[textBlockStart.lowerBound..<textBlockEnd.lowerBound]
        XCTAssertFalse(
            textBlockBody.contains("originalLanguageFlag"),
            "le drapeau ne vit PLUS dans le fil du texte — il est descendu sur la ligne des réactions"
        )
    }

    /// SECONDE SURFACE du même arbitrage (consolidation des chips du focus,
    /// 2026-08-21/22) : en focus, `flagAndReactionsRow` s'efface
    /// (`.opacity(input.isFocused ? 0 : 1)`) et c'est `focusStrip` — la ligne
    /// BASSE de la carte — qui porte drapeaux et réactions. Sans ce témoin, la
    /// consolidation pouvait inverser l'ordre sur la surface RÉELLEMENT visible
    /// en focus sans rien faire rougir : le danger gardé depuis le 18/08 aurait
    /// changé de vue en silence.
    func test_focusStrip_keepsTheFlagsBeforeTheReactions_onTheCardBottomLine() throws {
        let code = try stripped(rowPath)
        XCTAssertTrue(
            code.contains(".opacity(input.isFocused ? 0 : 1)"),
            "en focus, la ligne drapeau+réactions s'efface au profit de `focusStrip` — sans cet effacement les deux surfaces se superposent"
        )
        guard let stripStart = code.range(of: "private var focusStrip") else {
            return XCTFail("`focusStrip` introuvable — la ligne basse de la carte du message en focus")
        }
        let stripBody = String(code[stripStart.lowerBound...].prefix(2600))
        guard let flagsPos = stripBody.range(of: "TranslationActionMark("),
              let reactionsPos = stripBody.range(of: "focusReactionChip")
        else { return XCTFail("drapeaux ou réactions absents de focusStrip") }
        XCTAssertTrue(
            flagsPos.lowerBound < reactionsPos.lowerBound,
            "sur la ligne de la carte aussi : les drapeaux AVANT les réactions (arbitrage user 2026-08-18, reporté sur la carte de focus)"
        )
        XCTAssertTrue(
            stripBody.contains("HStack"),
            "drapeaux et réactions partagent une HStack — jamais deux lignes empilées"
        )
    }

    /// Sans ce réalignement, le toggle changeait `activeLangCode` sans jamais
    /// changer le texte : la rangée préférait `preferredContent` (la
    /// traduction) à `text.raw` (le contenu RÉSOLU par le builder, bascule
    /// manuelle comprise).
    func test_effectiveText_followsTheBuilderResolution_notThePreferredTranslation() throws {
        let code = try stripped(rowPath)
        guard let start = code.range(of: "private var effectiveText") else {
            return XCTFail("effectiveText introuvable dans FocalRow")
        }
        let window = String(code[start.lowerBound...].prefix(300))
        XCTAssertTrue(
            window.contains("content.text?.displayRaw"),
            "effectiveText doit lire text.displayRaw — le contenu résolu par BubbleContentBuilder (Prisme + bascule manuelle), dont l'adresse montrée par sa carte est retirée (#21306), le même que la bulle"
        )
        XCTAssertTrue(
            try stripped("Meeshy/Features/Main/Views/Bubble/BubbleStandardLayout+TextBubble.swift").contains("text.displayRaw"),
            "la bulle lit la même projection que la rangée plate"
        )
        XCTAssertFalse(
            window.contains("preferredContent ??"),
            "préférer preferredContent court-circuite la bascule V.O. — c'est le défaut qui rendait le toggle inopérant en rangée plate"
        )
    }

    // MARK: - Les drapeaux au pied d'un vocal (#26780)

    /// Un drapeau touché au pied d'un vocal passe par le canal de CE message, dans les deux rendus du fil et pour chaque
    /// vocal d'une pile : c'est lui que suivent la piste, la transcription et la file de lecture.
    /// `BubbleStandardLayout` se lit avec ses extensions : deux lecteurs, dont celui de `+Attachments`.
    func test_audioFlags_chooseTheLanguageOfTheirMessage_inBothRenderings() throws {
        let bubble = try stripped("Meeshy/Features/Main/Views/ThemedMessageBubble.swift")
        XCTAssertTrue(bubble.contains("onChooseAudioLanguage: onSetActiveDisplayLanguage.map"))
        XCTAssertTrue(try stripped(rowPath).contains("onChooseAudioLanguage: actions.onSetActiveDisplayLanguage.map"))
        let relays = [
            ("Main/Views/Bubble/BubbleStandardLayout.swift", 2),
            ("Main/Views/Bubble/BubbleStandardLayout+Attachments.swift", 1),
            ("Main/Views/Bubble/AudioStackView.swift", 1),
            ("Focal/Row/FocalAudioBlock.swift", 2)
        ]
        for (path, hosts) in relays {
            let relayed = try stripped("Meeshy/Features/" + path).components(separatedBy: "onChooseAudioLanguage: onChooseAudioLanguage").count - 1
            XCTAssertEqual(relayed, hosts, "\(path) ne transmet pas le choix de langue à chacun de ses lecteurs")
        }
    }

    // MARK: - Le drapeau pilote AUSSI la piste audio (user 2026-08-18)

    /// « Lorsqu'on switch de drapeau d'audio, il faut aussi switcher l'audio »
    /// — le fil complet drapeau → piste : FocalRow alimente FocalAudioBlock
    /// avec la bascule de la rangée, le bloc la forwarde au widget, l'hôte
    /// alimente la bulle historique, et le VM joue la piste EFFECTIVE (même
    /// loi `AudioTrackLanguageResolver` que la vue). Chaque maillon coupé =
    /// audio dans une langue, karaoké dans une autre.
    func test_flagToggle_drivesTheAudioTrack_endToEnd() throws {
        let row = try stripped(rowPath)
        XCTAssertTrue(
            row.contains("activeAudioLanguage: input.activeDisplayLangCode"),
            "FocalRow doit alimenter FocalAudioBlock avec la bascule de la rangée — sans ce fil, le drapeau change le texte mais jamais la piste"
        )
        let block = try stripped("Meeshy/Features/Focal/Row/FocalAudioBlock.swift")
        XCTAssertTrue(
            block.contains("activeAudioLanguageOverride: activeAudioLanguage"),
            "FocalAudioBlock doit forwarder la bascule au widget (AudioMediaView.activeAudioLanguageOverride)"
        )
        XCTAssertTrue(
            block.contains("activeAudioLanguage: activeAudioLanguage"),
            "la liste audio doit recevoir la même bascule — plus jamais un nil en dur"
        )
        let host = try stripped(hostPath)
        XCTAssertTrue(
            host.contains("activeAudioLanguage: languageSelection?.activeDisplayLangCode"),
            "l'hôte doit alimenter ThemedMessageBubble.activeAudioLanguage — canal resté mort depuis sa pose (audit 2026-08-18)"
        )
        let vmCode = try stripped("Meeshy/Features/Main/ViewModels/ConversationViewModel.swift")
        let queueCode = try stripped("Meeshy/Features/Main/ViewModels/ConversationViewModel+AudioQueue.swift")
        XCTAssertTrue(
            queueCode.contains("let served = servedAudioTrack(for: attachment, message: message)")
                && queueCode.contains("fileUrl: served.url")
                && queueCode.contains("current: queuedAudio(for: attachment, message: message)"),
            "playAudio doit jouer la piste EFFECTIVE (résolveur partagé) — pas attachment.fileUrl en dur"
        )
        let mediaView = try stripped("Meeshy/Features/Main/Views/ConversationMediaViews.swift")
        XCTAssertTrue(
            mediaView.contains("AudioTrackLanguageResolver.resolve("),
            "AudioMediaView doit résoudre la langue de piste par la MÊME loi que le VM (AudioTrackLanguageResolver) — deux lois divergent toujours"
        )
        let sdkPlayer = try stripped("../../packages/MeeshySDK/Sources/MeeshyUI/Media/AudioPlayerView.swift")
        XCTAssertTrue(
            sdkPlayer.contains("if !usesExternalPlayer { player.stop() }"),
            "switchToLanguage ne stoppe QUE le player POSSÉDÉ — en moteur EXTERNE (conversation), le coordinateur vient de faire suivre la piste (syncActiveTrack/playVariant) ; un stop inconditionnel tuait la lecture qu'on venait de basculer"
        )
        XCTAssertTrue(
            vmCode.contains("audioCoordinator.syncActiveTrack("),
            "la bascule du drapeau route par syncActiveTrack — playVariant direct ne couvrait pas la PAUSE (reprise dans l'ancienne langue sous un karaoké basculé)"
        )
        XCTAssertTrue(
            queueCode.contains("trackUrlResolver:"),
            "la FILE d'auto-avance (audioQueueTail) doit enfiler la piste EFFECTIVE — sans le résolveur, le 2e vocal sortait en V.O. sous un karaoké traduit"
        )
    }

    // MARK: - Le scroll VOULU traverse le verrou de scène (user 2026-08-18)

    func test_scrollToBottom_declaresItselfIntentional_toTheSceneLock() throws {
        let code = try stripped(hostPath)
        guard let start = code.range(of: "func scrollToBottom(animated: Bool = true) {") else {
            return XCTFail("scrollToBottom introuvable dans l'hôte")
        }
        let body = String(code[start.lowerBound...].prefix(600))
        // La déclaration passe par UN geste partagé, qui annule aussi la
        // libération différée d'un saut précédent.
        XCTAssertTrue(
            body.contains("beginIntentionalProgrammaticScroll()"),
            "scrollToBottom doit se déclarer INTENTIONNEL — sans ce drapeau, le verrou de scène annule chaque frame de l'animation et le bouton « aller au dernier message » ne fait rien"
        )
        guard let geste = code.range(of: "func beginIntentionalProgrammaticScroll() {") else {
            return XCTFail("beginIntentionalProgrammaticScroll introuvable dans l'hôte")
        }
        XCTAssertTrue(
            String(code[geste.upperBound...].prefix(200)).contains("isIntentionalProgrammaticScroll = true"),
            "le geste partagé pose le drapeau que le verrou de scène lit"
        )
    }

    // MARK: - Présence vivante (matrice « Présence »)

    func test_host_observesThePresenceRefreshSignal() throws {
        XCTAssertTrue(
            try stripped(hostPath).contains("refreshSignal.$presenceVersion"),
            "l'hôte doit observer PresenceManager.refreshSignal — sans ce sink, la pastille de présence d'une rangée reste FIGÉE à l'état de sa dernière configuration"
        )
    }

    // MARK: - Reconfigure ciblé différé pendant le geste (§4.7ter, volet ciblé)

    func test_targetedReconfigure_isDeferredDuringGesture() throws {
        let code = try stripped(hostPath)
        guard let start = code.range(of: "func reconfigureMessages(serverIds: Set<String>) {") else {
            return XCTFail("reconfigureMessages introuvable")
        }
        let body = String(code[start.lowerBound...].prefix(1200))
        XCTAssertTrue(
            body.contains("deferredTargetedReconfigureIds"),
            "reconfigureMessages doit différer pendant un geste en rangée plate — une traduction tardive qui re-mesure une cellule visible fait sauter le champ visuel (audit 2026-08-18)"
        )
    }

    // MARK: - Le report est une règle de FLUIDITÉ, pas une règle de MODE (2026-08-25)

    /// **Garde NÉGATIVE** — aucun des trois chemins de reconfiguration ne
    /// conditionne son report au `readingMode`.
    ///
    /// Deux d'entre eux excluaient explicitement `.bubbles` du report §4.7ter
    /// (`isDeferringReconfigure` et le volet CIBLÉ), si bien que le mode
    /// NOMINAL était le seul où une traduction, une coche de lecture ou une
    /// réaction arrivée SOUS LE DOIGT re-mesurait une cellule visible et
    /// faisait sauter tout ce qui la surplombe. Le troisième chemin
    /// (`reconfigureVisibleCells`) ne faisait déjà pas cette exception : la
    /// divergence était INTERNE au fichier, ce qui est exactement la forme
    /// qu'une exclusion réintroduite en silence reprendrait.
    ///
    /// Le report est sûr parce que la reprise ne dépend d'aucun mode : la pose
    /// (`settleAtRest`) appelle inconditionnellement
    /// `flushDeferredReconfigureAtSettle`, et la PORTÉE demandée est retenue
    /// (`deferredReconfigureScope`) — rien ne peut rester périmé, tout est
    /// resservi à la levée du doigt. Les INSERTIONS, elles, restent immédiates.
    func test_theReconfigureDeferral_isKeyedOnMovement_neverOnReadingMode() throws {
        let host = try normalizedHost()

        XCTAssertTrue(
            host.contains(
                "let isDeferringReconfigure = !itemsToReconfigure.isEmpty "
                + "&& (collectionView.isDragging || collectionView.isDecelerating)"
            ),
            "le chemin GLOBAL ne retient que les conditions de MOUVEMENT"
        )

        let targeted = try Self.block(after: "func reconfigureMessages(serverIds: Set<String>) {", in: host)
        XCTAssertTrue(
            Self.deferralIsModeAgnostic(targeted),
            "volet CIBLÉ : le report doit se décider sur le geste seul. Corps lu : \(targeted.prefix(240))"
        )

        let global = try Self.block(after: "func reconfigureVisibleCells() {", in: host)
        XCTAssertTrue(
            Self.deferralIsModeAgnostic(global),
            "chemin des cellules visibles : inchangé, et toujours mode-agnostique. Corps lu : \(global.prefix(240))"
        )

        // Ce qui REND le report sûr : la reprise ne connaît aucun mode.
        let settle = try Self.block(after: "func settleAtRest() {", in: host)
        XCTAssertTrue(
            settle.contains("flushDeferredReconfigureAtSettle()"),
            "la pose rejoue le report — inconditionnellement"
        )
        XCTAssertFalse(
            settle.contains("readingMode"),
            "…et sans regarder le mode : un flush conditionné laisserait un état périmé à l'écran"
        )
        // #4022 — la portée retenue pendant le geste n'est plus un simple `if`
        // (qui ne savait garder que `.allItems`) mais un `switch` qui accumule
        // aussi `.items` (union) au lieu de le jeter ; `.allItems` continue de
        // DOMINER (retenu inchangé quel que soit ce qui arrive ensuite).
        XCTAssertTrue(
            host.contains("case .allItems: deferredReconfigureScope = .allItems"),
            "la PORTÉE demandée pendant le geste est retenue (`.allItems` domine) — sans elle, le flush resservirait moins que ce que le report a retenu"
        )
        XCTAssertTrue(
            host.contains("case .items(let ids):") && host.contains(".union(ids)"),
            "un `.items` demandé pendant le geste doit s'ACCUMULER (union) plutôt que d'être jeté — sinon "
                + "une coche posée en pleine décélération incrémente le compteur sans jamais peindre "
                + "visuellement la sélection (#4022)"
        )
    }

    /// **Contre-épreuve** — la garde ci-dessus rougit si l'exclusion `.bubbles`
    /// revient devant l'une ou l'autre condition de mouvement. Sans elle, la
    /// garde négative pourrait perdre sa protection en silence.
    func test_theGuardAbove_wouldCatchTheBubblesExclusionComingBack() {
        XCTAssertFalse(
            Self.deferralIsModeAgnostic(
                " guard let dataSource = dataSource, !serverIds.isEmpty else { return } "
                + "if readingMode != .bubbles, store.isUserScrolling { "
                + "deferredTargetedReconfigureIds.formUnion(serverIds) return } "
            ),
            "le volet ciblé re-conditionné au mode doit faire rougir la garde"
        )
        XCTAssertFalse(
            Self.deferralIsModeAgnostic(
                " let isDeferringReconfigure = readingMode != .bubbles && !itemsToReconfigure.isEmpty "
                + "&& (collectionView.isDragging || collectionView.isDecelerating) "
            ),
            "le chemin global re-conditionné au mode aussi"
        )
        XCTAssertTrue(
            Self.deferralIsModeAgnostic(
                " if store.isUserScrolling { hasDeferredGlobalReconfigure = true return } "
            ),
            "…et un report décidé sur le seul geste, lui, doit passer"
        )
        XCTAssertFalse(
            Self.deferralIsModeAgnostic(" let x = 1 "),
            "un bloc SANS aucune condition de mouvement n'est pas « mode-agnostique » : il ne diffère plus rien du tout"
        )
    }

    // MARK: - Prédicat partagé par la garde et sa contre-épreuve

    /// Un bloc DIFFÈRE-t-il sur le seul MOUVEMENT ? Il doit nommer au moins
    /// une condition de geste, et aucune condition de mode.
    private static func deferralIsModeAgnostic(_ body: String) -> Bool {
        let movesOnGesture = body.contains("store.isUserScrolling")
            || body.contains("collectionView.isDragging")
        return movesOnGesture && !body.contains("readingMode != .bubbles")
    }

    /// L'hôte SANS commentaires et à espaces normalisés — une garde qui lirait
    /// les commentaires rougirait sur la documentation d'un futur correctif.
    private func normalizedHost() throws -> String {
        try stripped(hostPath)
            .components(separatedBy: .whitespacesAndNewlines)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
    }

    /// Corps d'une déclaration, par PARENTHÉSAGE d'accolades — une garde de
    /// forme vise le BLOC, jamais le fichier.
    private static func block(after signature: String, in code: String) throws -> String {
        let start = try XCTUnwrap(
            code.range(of: signature),
            "signature « \(signature) » introuvable — la garde ne peut pas lire un bloc absent"
        )
        var depth = 1
        var index = start.upperBound
        while index < code.endIndex {
            if code[index] == "{" { depth += 1 }
            if code[index] == "}" {
                depth -= 1
                if depth == 0 { break }
            }
            index = code.index(after: index)
        }
        return String(code[start.upperBound ..< index])
    }

    // MARK: - Badge non-lus (matrice « Message entrant temps réel »)

    func test_unreadBadge_neverCountsOwnMessages() throws {
        XCTAssertTrue(
            try stripped(hostPath).contains("newestIsOwnMessage"),
            "le badge non-lus ne doit jamais compter un message dont l'utilisateur est l'auteur — un envoi optimiste depuis l'historique incrémentait la pilule (audit 2026-08-18)"
        )
    }

    // MARK: - Typing plat (matrice « Typing indicator »)

    func test_typingIndicator_hasAFlatVariantKeyedOnReadingMode() throws {
        let code = try stripped(hostPath)
        XCTAssertTrue(
            code.contains("isFlat: typingFlat"),
            "la cellule typing doit passer la tenue plate en Focal/Script (pastille 22 + points accent, sans capsule — matrice §5)"
        )
        XCTAssertTrue(
            code.contains("let typingFlat = self.readingMode != .bubbles"),
            "la tenue plate du typing est décidée par readingMode — la capsule reste le rendu bulles"
        )
    }

    // MARK: - Humeur de l'auteur (#10528)

    /// La pastille d'humeur se peignait sur l'avatar de l'auteur sans aucun
    /// gestionnaire : elle prenait le toucher et n'ouvrait rien.
    func test_host_feedsTheMoodTapToTheRowActions() throws {
        XCTAssertTrue(
            try stripped(hostPath).contains("FocalRowActions(onMoodTap: statuses.moodSpotlightHandler(for: senderId))"),
            "l'hôte doit remettre à la rangée le toucher de l'humeur de l'auteur — il ouvre sa page plein écran (#13987)"
        )
    }

    func test_focalRow_forwardsTheMoodTapToBothIdentityHeaders() throws {
        let code = try stripped(rowPath)
        XCTAssertEqual(
            code.components(separatedBy: "onMoodTap: actions.onMoodTap").count - 1, 2,
            "l'en-tête d'identité de la rangée ET la chip du focus transmettent le toucher de l'humeur"
        )
    }

    /// Dans la liste des messages, l'humeur ne s'anime pas : ni respiration
    /// (le contexte `.custom` n'en a pas), ni pulse.
    func test_identityHeader_keepsTheMoodStillAndTappable() throws {
        let code = try stripped("Meeshy/Features/Focal/Row/FocalIdentityHeader.swift")
        XCTAssertTrue(code.contains("enablePulse: false"), "aucun pulse sur la pastille d'une rangée de message")
        XCTAssertTrue(code.contains("onMoodTap: onMoodTap"), "l'avatar de l'auteur reçoit le toucher de l'humeur")
    }

}
