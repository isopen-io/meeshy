import SwiftUI
import MeeshySDK
import MeeshyUI
import AVFoundation
import CoreLocation
import Combine

// MARK: - Extracted from UniversalComposerBar.swift

// ============================================================================
// MARK: - Attachment Views & Logic
// ============================================================================

extension UniversalComposerBar {

    // MARK: - Attachments Preview

    var attachmentsPreview: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(allAttachments) { attachment in
                    attachmentChip(attachment)
                }
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .padding(.vertical, MeeshySpacing.sm)
        }
    }

    func attachmentChip(_ attachment: ComposerAttachment) -> some View {
        ComposerAttachmentChip(attachment: attachment, isDarkStyle: style == .dark) {
            removeAttachment(id: attachment.id)
        }
    }

    /// Une pièce de la barre se retire chez elle ; celle d'un hôte se rend à l'hôte (#21921).
    func removeAttachment(id: String) {
        guard attachments.contains(where: { $0.id == id }) else {
            onRemoveExternalAttachment?(id)
            return
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { attachments.removeAll { $0.id == id } }
    }

    // MARK: - Attachment Carousel Panel
    //
    // (+) resigns the keyboard and this carousel slides up in its place (sized to
    // the last keyboard height by the parent); the keyboard icon swaps it back.
    // See `attachButton` and the panel host in `UniversalComposerBar.swift`.

    var attachmentCarouselPanel: some View {
        let offer = drawerOffer
        return VStack(spacing: 0) {
            mediaPanelGrabHandle
            ComposerDrawerPager(tabs: ComposerDrawerTabs.tabs(offer: offer)) { tab in
                drawerPage(tab, offer: offer)
            }
        }
        // Top-aligned and filling the height its host gives it: centred, the
        // content floated mid-panel with a void above and below (#8869).
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(
            (style == .dark ? Color.black.opacity(0.18) : theme.inputBackground.opacity(0.6))
        )
        .accessibilityElement(children: .contain)
        .accessibilityLabel(String(localized: "composer.a11y.attachCarousel", defaultValue: "Types de pièces jointes", bundle: .main))
    }

    /// La page d'un onglet du tiroir (#22111). Stickers et Emoji portent leur
    /// contenu (#22112) : on y choisit sans quitter le tiroir.
    @ViewBuilder
    private func drawerPage(_ tab: ComposerDrawerTab, offer: ComposerAttachmentOffer) -> some View {
        switch tab {
        case .recents:
            recentMediaPage
        case .stickers:
            stickerPage
        case .emoji:
            emojiPage
        case .plus:
            drawerTileGrid(ComposerDrawerTabs.plusTiles(offer: offer))
        }
    }

    /// La grille des récents, à sélection multiple numérotée : ce qu'on choisit
    /// rejoint la zone d'attachement et le tiroir reste ouvert.
    @ViewBuilder
    private var recentMediaPage: some View {
        if let onRecentMediaSelected {
            RecentMediaStrip(
                model: recentMediaHolder.model,
                accentColor: servedAccentHex,
                onOpenLibrary: { openFullPhotoLibrary(preselecting: $0) },
                onSelect: onRecentMediaSelected,
                onEdit: onRecentMediaEdit,
                onSelectionChanged: { recentStripSelectionIds = $0 },
                onSelectAsset: onRecentLibraryAssetSelected,
                attachedAssetIds: recentAttachedAssetIds
            )
        }
    }

    /// La feuille unique des stickers (#9189), posée dans l'onglet : son
    /// en-tête cède au tiroir, et le choix part vers l'hôte, qui le pose dans
    /// la zone d'attachement. Le tiroir reste ouvert pour le suivant.
    @ViewBuilder
    private var stickerPage: some View {
        if let choose = resolvedOnStickerChoice {
            MeeshyStickerSheet(destination: StickerSheetDestination(diesCut: true) { choice in
                onAnyInteraction?()
                HapticFeedback.light()
                choose(choice)
            }, accentColor: servedAccentHex)
            .environment(\.meeshySheetClose, { closeAttachMenu() })
        }
    }

    /// La grille d'emojis du kit : l'emoji choisi s'écrit dans le champ, le
    /// tiroir reste ouvert pour le suivant.
    private var emojiPage: some View {
        EmojiKeyboardPanel(style: style == .dark ? .dark : .light) { emoji in
            onAnyInteraction?()
            appendEmoji(emoji)
        }
    }

    /// Le seul site qui écrit un emoji choisi dans le champ : l'onglet Emoji et
    /// l'emoji injecté par l'hôte.
    func appendEmoji(_ emoji: String) {
        text += emoji
    }

    private func drawerTileGrid(_ kinds: [ComposerAttachmentTileKind]) -> some View {
        ComposerDrawerTileGrid(
            tiles: kinds.map(drawerTile(for:)),
            labelColor: style == .dark ? Color.white.opacity(0.85) : theme.textSecondary,
            isShown: showAttachOptions,
            onInteraction: onAnyInteraction
        )
    }

    // MARK: - Grab Handle

    /// Poignée du panneau. Décorative tant qu'il n'y a pas d'aperçu photothèque
    /// en dessous ; dès que le strip est monté, elle devient le raccourci vers
    /// la photothèque COMPLÈTE — celle du système, avec ses onglets Photos /
    /// Albums en haut, exactement le picker que le composer de story ouvre.
    ///
    /// Le geste est directionnel et reprend la grammaire de la feuille système :
    /// tirer vers le HAUT agrandit (on passe de l'échantillon de 40 médias récents à
    /// toute la photothèque), tirer vers le BAS referme le panneau. Sans la branche
    /// « bas », la poignée avalerait le drag et casserait le swipe-to-dismiss
    /// que le geste global de `expandedComposer` assure partout ailleurs.
    ///
    /// La sélection multiple en cours est reportée au picker : partir vers la
    /// photothèque ne doit jamais faire perdre ses choix à l'utilisateur — même
    /// invariant que la tuile « + » du strip.
    @ViewBuilder
    var mediaPanelGrabHandle: some View {
        // Branche explicite plutôt que `highPriorityGesture(optionnel)` : la
        // surcharge qui accepte un geste `nil` n'existe qu'à partir d'iOS 18 et
        // l'app plancher à 16.
        if onRecentMediaSelected != nil {
            ComposerPanelGrabCapsule(color: mutedColor, emphasis: 0.55)
                // Bande tactile confortable : 4 pt de haut ne s'attrapent pas.
                .contentShape(Rectangle().inset(by: -12))
                // `highPriority` : sans ça, le `DragGesture` global de
                // `expandedComposer` gagne l'arbitrage et le geste vers le haut
                // n'arrive jamais jusqu'ici.
                .highPriorityGesture(mediaPanelHandleDrag)
                .accessibilityElement()
                .accessibilityLabel(String(localized: "composer.a11y.panelHandle", defaultValue: "Poignée du panneau", bundle: .main))
                .accessibilityHint(String(localized: "composer.a11y.panelHandleHint", defaultValue: "Glisser vers le haut pour ouvrir toute la photothèque", bundle: .main))
                // VoiceOver ne peut pas produire le drag : il lui faut l'action
                // nommée, sinon le raccourci n'existe que pour la souris/doigt.
                .accessibilityAction(named: Text(String(localized: "composer.a11y.openFullLibrary", defaultValue: "Ouvrir toute la photothèque", bundle: .main))) {
                    openFullPhotoLibrary(preselecting: recentStripSelectionIds)
                }
        } else {
            ComposerPanelGrabCapsule(color: mutedColor, emphasis: 0.4)
                .accessibilityHidden(true)
        }
    }

    /// La décision vit dans `ComposerPanelHandleLaw` (pure, testée) ; ce geste
    /// ne fait que lui passer position et vélocité projetée, puis exécuter.
    private var mediaPanelHandleDrag: some Gesture {
        DragGesture(minimumDistance: 10)
            .onEnded { value in
                switch ComposerPanelHandleLaw.outcome(
                    translation: value.translation.height,
                    predicted: value.predictedEndTranslation.height
                ) {
                case .openFullLibrary:
                    HapticFeedback.medium()
                    openFullPhotoLibrary(preselecting: recentStripSelectionIds)
                case .closePanel:
                    closeAttachMenu()
                case .ignore:
                    break
                }
            }
    }

    /// Point unique d'ouverture de la photothèque système, partagé par la tuile
    /// « + » du strip, la poignée et l'action VoiceOver.
    ///
    /// Le panneau s'étire vers le haut pendant le délai qui précède la
    /// présentation, au lieu de se refermer vers le bas : la feuille système
    /// prolonge alors le geste au lieu de le contredire (cf.
    /// `ComposerLibraryHandoff`). Il reprend sa hauteur SOUS la feuille qui
    /// monte et reste ouvert : au retour du picker, le tiroir est là et les
    /// photos choisies sont dans la zone d'attachement (#22110).
    ///
    /// Reduce Motion garde le chemin direct : l'étirement est une animation
    /// décorative, pas une information.
    func openFullPhotoLibrary(preselecting ids: [String]) {
        let present: () -> Void = {
            if let onPhotoLibraryPreselecting {
                onPhotoLibraryPreselecting(ids)
            } else {
                onPhotoLibrary?()
            }
        }
        guard !reduceMotion else {
            present()
            return
        }
        // Deux déclencheurs (poignée puis tuile « + ») ne doivent pas empiler
        // deux présentations sur un seul étirement.
        guard !isExpandingToLibrary else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            isExpandingToLibrary = true
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + ComposerLibraryHandoff.expandDelay) {
            present()
            isExpandingToLibrary = false
        }
    }

    /// Les portes que l'hôte a câblées : `ComposerDrawerTabs` (pure, testée) en
    /// tire les onglets et les tuiles de Plus ; une porte non câblée n'a ni
    /// onglet ni tuile (loi 8).
    private var drawerOffer: ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: onPhotoLibrary != nil,
            recentMediaStrip: onRecentMediaSelected != nil,
            camera: resolvedOnCamera != nil,
            file: onFilePicker != nil,
            sources: onSourcesRequest != nil,
            contact: onContactPicker != nil,
            poll: onPollRequest != nil,
            location: showLocation && onLocationRequest != nil,
            voice: resolvedShowVoice,
            emoji: showEmoji,
            sticker: resolvedOnStickerChoice != nil
        )
    }

    private func drawerTile(for kind: ComposerAttachmentTileKind) -> ComposerDrawerTile {
        ComposerDrawerTile(kind: kind, action: carouselAction(for: kind))
    }

    /// Une tuile qui rend une pièce laisse le tiroir ouvert : la feuille du système monte par-dessus et, à son
    /// retour, le tiroir est là (#22110). Celle qui prend sa place (le vocal) le referme d'abord.
    private func carouselAction(for kind: ComposerAttachmentTileKind) -> () -> Void {
        let open = carouselDoor(for: kind)
        return ComposerDrawerAfterPick.keepsOpen(tile: kind) ? open : { fire(open) }
    }

    private func carouselDoor(for kind: ComposerAttachmentTileKind) -> () -> Void {
        switch kind {
        case .photo: return { onPhotoLibrary?() }
        case .camera: return { resolvedOnCamera?() }
        case .file: return { onFilePicker?() }
        case .sources: return { onSourcesRequest?() }
        case .contact: return { onContactPicker?() }
        case .poll: return { onPollRequest?() }
        case .location: return { onLocationRequest?() }
        case .voice: return { startRecording() }
        }
    }

    /// Closes the carousel then runs `action` on the next runloop tick so the
    /// dismissal animation and any presented picker sheet don't fight.
    private func fire(_ action: @escaping () -> Void) {
        closeAttachMenu()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { action() }
    }

    /// Le disque d'une tuile d'action du (+) : 58 pt réduits de 20 %
    /// la gouttière dans la même proportion.
    /// Avec son libellé, la tuile garde une cible tactile au-dessus de 44 pt.
    static let carouselTileDiameter: CGFloat = 46
    static let carouselTileSpacing: CGFloat = 11

    // MARK: - Attach / Keyboard Toggle Button

    /// The left-side composer control. It toggles between the text keyboard and
    /// the attachment carousel:
    /// - When the carousel is hidden it shows a `plus` — tapping resigns the
    ///   keyboard and slides the carousel up in its place.
    /// - When the carousel is shown it shows a `keyboard` glyph — tapping hides
    ///   the carousel and brings the system keyboard back.
    var attachButton: some View {
        let iconColor = iconTint

        return Button(action: {
            onAnyInteraction?()
            HapticFeedback.light()
            if showAttachOptions {
                showAttachmentCarousel(false)
                isFocused = true
            } else {
                showAttachmentCarousel(true)
            }
        }) {
            Image(systemName: showAttachOptions ? "keyboard" : "plus")
                .font((showAttachOptions ? Font.callout : Font.title3).weight(.semibold))
                .foregroundColor(iconColor)
                .rotationEffect(.degrees(showAttachOptions ? 0 : attachRotation))
                .frame(width: 44, height: 44)
                .adaptiveLiquidGlass(in: Circle(), interactive: true)
                .overlay(alignment: .topTrailing) { ComposerPlusBadgeView(count: plusCount, tint: servedAccent) }
                .meeshyMotion(.rise, value: showAttachOptions)
        }
        .accessibilityLabel(ComposerPlusBadge.buttonLabel(drawerOpen: showAttachOptions, count: plusCount))
    }

    var plusCount: Int { ComposerPlusBadge.count(allAttachments: allAttachments, hostPieces: hostAttachmentCount) }

    // MARK: - Carousel <-> Keyboard switching

    /// Shows or hides the attachment carousel. Showing it resigns the keyboard
    /// first so the carousel can occupy the freed keyboard space.
    func showAttachmentCarousel(_ show: Bool) {
        if show {
            attachRotation += 90
            isFocused = false
            // Let the host dismiss any other bottom surface (e.g. an emoji
            // panel) so the carousel never stacks on top of it.
            onShowAttachments?()
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            showAttachOptions = show
        }
    }

    // MARK: - Close Attach Menu

    func closeAttachMenu() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            showAttachOptions = false
        }
    }

    // MARK: - Clipboard Content Handling

    /// `previous` : le texte d'AVANT l'écriture — dans `onChange`, `text` vaut déjà `newText`.
    func handleClipboardCheck(_ newText: String, previous: String) {
        // Collage d'une URL `file://` → pièce jointe, pas du texte : seule
        // une INSERTION assez grande pour contenir « file:// » déclenche la
        // détection — un utilisateur qui tape ces caractères un par un n'a
        // jamais une insertion de cette taille.
        let insertedCount = newText.count - previous.count
        if insertedCount >= "file://".count, newText.contains("file://") {
            let (cleaned, urls) = FileURLPasteDetector.detect(in: newText)
            if !urls.isEmpty {
                // Le champ garde le texte débarrassé des URLs ; les fichiers
                // partent par `onIngest`, comme un dépôt.
                DispatchQueue.main.async {
                    text = cleaned
                }
                ingestPastedFileURLs(urls)
                HapticFeedback.medium()
                // Pas de tuile presse-papier pour un collage de fichiers :
                // la spec exige « une pièce jointe — pas du texte, pas une
                // tuile presse-papier ».
                return
            }
        }

        // **Le filet de la limite d'un message** (#9037). L'intercepteur du
        // champ (`ComposerPasteInterceptor`) décide AVANT l'insertion ; si la
        // vue de texte ne lui a pas été trouvée, un collage massif arrive
        // ici. Ce qui ferait dépasser la limite part en `.txt` et le champ
        // retrouve son texte d'avant — jamais un texte perdu, jamais un
        // message refusé. Une frappe n'insère jamais 500 unités d'un coup.
        guard let onIngest = pasteSink?.ingest ?? onIngest,
              PastedContentRouter.length(newText) > pasteLimit,
              let run = PastedContentRouter.insertion(from: previous, to: newText),
              PastedContentRouter.length(run.inserted) >= Self.pasteInsertionFloor,
              let ingest = try? PastedTextFile.write(run.inserted) else { return }
        DispatchQueue.main.async {
            text = run.restored
        }
        onIngest([ingest])
        HapticFeedback.medium()
    }

    /// En deçà, une écriture est une frappe, une dictée ou une correction.
    static var pasteInsertionFloor: Int { 500 }
}

/// La capsule de la poignée du panneau (+) : 36 × 4, plus ou moins appuyée
/// selon que la poignée porte un geste ou reste décorative.
struct ComposerPanelGrabCapsule: View {
    let color: Color
    let emphasis: Double

    var body: some View {
        Capsule()
            .fill(color.opacity(emphasis))
            .frame(width: 36, height: 4)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xs)
    }
}

/// **Le tiroir du (+) à onglets** (#22111) : les onglets du kit en tête
/// (`MeeshySegmented`, rôle onglets), les pages en dessous, balayables — le
/// glissement horizontal suit le doigt et change d'onglet (loi 6). Un seul
/// onglet servi : pas d'en-tête, la page seule.
struct ComposerDrawerPager<Page: View>: View {
    let tabs: [ComposerDrawerTab]
    @ViewBuilder let page: (ComposerDrawerTab) -> Page

    @State private var chosen: ComposerDrawerTab?

    private var current: ComposerDrawerTab {
        chosen.flatMap { tabs.contains($0) ? $0 : nil } ?? tabs.first ?? .plus
    }

    private var selection: Binding<ComposerDrawerTab> {
        Binding(get: { current }, set: { chosen = $0 })
    }

    var body: some View {
        VStack(spacing: 0) {
            MeeshySegmented(
                String(localized: "composer.a11y.drawerTabs", defaultValue: "Onglets du tiroir", bundle: .main),
                selection: selection,
                options: tabs.map { MeeshySegmentedOption(id: $0, title: $0.label) },
                role: .tabs,
                tone: .theme
            )
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.xs)

            TabView(selection: selection) {
                ForEach(tabs, id: \.self) { tab in
                    page(tab)
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
                        .tag(tab)
                }
            }
            .tabViewStyle(.page(indexDisplayMode: .never))
        }
    }
}

/// Une tuile du tiroir : ce qu'elle ouvre et l'action déjà branchée par la barre.
struct ComposerDrawerTile: Identifiable {
    let kind: ComposerAttachmentTileKind
    let action: () -> Void

    var id: ComposerAttachmentTileKind { kind }
}

/// La grille des tuiles de l'onglet Plus : quatre colonnes, disques du (+).
struct ComposerDrawerTileGrid: View {
    let tiles: [ComposerDrawerTile]
    let labelColor: Color
    let isShown: Bool
    let onInteraction: (() -> Void)?

    static let columnCount = 4

    var body: some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: UniversalComposerBar.carouselTileSpacing),
                            count: Self.columnCount)
        ScrollView(.vertical, showsIndicators: false) {
            LazyVGrid(columns: columns, alignment: .center, spacing: MeeshySpacing.lg) {
                ForEach(Array(tiles.enumerated()), id: \.element.id) { index, tile in
                    tileButton(tile, index: index)
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.md)
        }
    }

    private func tileButton(_ tile: ComposerDrawerTile, index: Int) -> some View {
        let tint = Color(hex: tile.kind.colorHex)
        let diameter = UniversalComposerBar.carouselTileDiameter
        return Button {
            onInteraction?()
            HapticFeedback.light()
            tile.action()
        } label: {
            VStack(spacing: MeeshySpacing.xsPlus) {
                ZStack {
                    Circle()
                        .fill(LinearGradient(colors: [tint, tint.opacity(0.7)],
                                             startPoint: .topLeading, endPoint: .bottomTrailing))
                        .frame(width: diameter, height: diameter)
                        .shadow(color: tint.opacity(0.4), radius: 6, y: 2)
                    Image(systemName: tile.kind.symbol)
                        .font(.callout.weight(.semibold))
                        .foregroundStyle(Color.white)
                }
                Text(tile.kind.label)
                    .font(.caption2.weight(.medium))
                    .foregroundStyle(labelColor)
                    .lineLimit(1)
            }
        }
        .menuAnimation(showMenu: isShown, delay: Double(index) * 0.04)
        .accessibilityLabel(tile.kind.label)
    }
}

