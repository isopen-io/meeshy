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

    // MARK: - Le panneau d'ajout du (+)

    /// **Le panneau d'ajout du (+)** (K56, #22444) : il prend la place du
    /// clavier (hauteur posée par l'hôte de la barre), les onglets servis en
    /// bas, la poignée en tête. Ce qu'on choisit rejoint la zone ; il reste ouvert.
    var attachmentCarouselPanel: some View {
        let offer = drawerOffer
        let stickers = offer.sticker ? stickerDrawerState : nil
        return MeeshyAddPanel(
            label: String(localized: "composer.a11y.attachCarousel", defaultValue: "Types de pièces jointes", bundle: .main),
            tabsLabel: String(localized: "composer.a11y.drawerTabs", defaultValue: "Onglets du tiroir", bundle: .main),
            tabs: ComposerDrawerTabs.tabs(offer: offer).map(\.panelTab),
            selection: $drawerSelection.tab,
            surface: style == .dark ? .onMedia : .theme,
            tint: servedAccent,
            filters: stickers.map { [.stickers: $0.filters] } ?? [:],
            marks: stickers?.marks.map { [.stickers: $0] } ?? [:]
        ) {
            mediaPanelGrabHandle
        } page: { tab in
            drawerPage(tab, stickers: stickers)
        }
        // Top-aligned and filling the height its host gives it (#8869).
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(style == .dark ? Color.black.opacity(0.18) : theme.inputBackground.opacity(0.6))
    }

    /// Récents, Stickers et Emoji portent leur contenu ; les autres onglets,
    /// la Galerie comprise, sont des portes. La bande n'est montée qu'une fois.
    @ViewBuilder
    private func drawerPage(_ tab: ComposerDrawerTab, stickers: ComposerStickerDrawerState?) -> some View {
        switch tab {
        case .recents:
            recentMediaPage
        case .stickers:
            if let destination = resolvedStickerDrawer {
                ComposerDrawerStickerPage(destination: destination, accentColor: servedAccentHex,
                                          state: stickers, accent: servedAccent, isDark: isDark,
                                          onPicked: { onAnyInteraction?(); HapticFeedback.light() },
                                          onClose: { closeAttachMenu() })
            }
        case .emoji:
            ComposerDrawerEmojiPage(isDark: style == .dark) { onAnyInteraction?(); text += $0 }
        case .gallery, .files, .poll, .location, .contact, .meeshy:
            if let verb = tab.doorAction {
                ComposerDrawerDoorPage(tab: tab, verb: verb, tint: servedAccent) { onAnyInteraction?(); carouselDoor(for: tab)() }
            }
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

    // MARK: - Grab Handle

    /// La poignée suit le doigt et décide au relâcher (`ComposerPanelGrabHandle`,
    /// #21963). La sélection multiple en cours est reportée au picker : partir
    /// vers la photothèque ne fait jamais perdre ses choix — même invariant que
    /// la tuile « + » du strip.
    var mediaPanelGrabHandle: some View {
        ComposerPanelGrabHandle(
            track: $panelHandle, color: mutedColor,
            reachesLibrary: onRecentMediaSelected != nil, reduceMotion: reduceMotion,
            onOpenLibrary: { openFullPhotoLibraryKeepingRecentSelection() },
            onClose: { closeAttachMenu() })
    }

    /// Le relais de la poignée et de la porte Galerie : la photothèque, la sélection en cours des récents comprise.
    func openFullPhotoLibraryKeepingRecentSelection() { openFullPhotoLibrary(preselecting: recentStripSelectionIds) }

    /// Point unique d'ouverture de la photothèque système : la tuile « + » du strip
    /// et, par le relais de sa sélection, la poignée (geste, VoiceOver) et la Galerie.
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
    /// tire les onglets ; une porte non câblée n'a pas d'onglet (loi 3).
    private var drawerOffer: ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: onPhotoLibrary != nil,
            recentMediaStrip: onRecentMediaSelected != nil,
            file: onFilePicker != nil,
            sources: onSourcesRequest != nil,
            contact: onContactPicker != nil,
            poll: onPollRequest != nil,
            location: showLocation && onLocationRequest != nil,
            emoji: showEmoji,
            sticker: resolvedStickerDrawer != nil
        )
    }

    /// La porte d'un onglet laisse le panneau ouvert, la feuille montant par-dessus (#22110).
    private func carouselDoor(for tab: ComposerDrawerTab) -> () -> Void {
        switch tab {
        case .gallery where onRecentMediaSelected != nil: return { openFullPhotoLibraryKeepingRecentSelection() }
        case .gallery: return { onPhotoLibrary?() }
        case .files: return { onFilePicker?() }
        case .meeshy: return { onSourcesRequest?() }
        case .contact: return { onContactPicker?() }
        case .poll: return { onPollRequest?() }
        case .location: return { onLocationRequest?() }
        case .recents, .stickers, .emoji: return {}
        }
    }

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
                drawerSelection = ComposerDrawerSelection()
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

    // MARK: - Le sticker suggéré (loi 11, #22767)

    var textReading: ComposerTextReading { textReadingMemo.reading(for: text) }

    /// Le sticker à droite du champ, là où l'hôte sert l'onglet Stickers.
    var stickerSuggestion: ComposerStickerSuggestion.Pick? {
        ComposerStickerSuggestion.served(
            offered: ComposerStickerSuggestion.isOffered(showsAttachment: resolvedShowAttachment,
                                                         servesStickers: drawerOffer.sticker, isEditing: isEditMode),
            reading: textReading)
    }

    /// Le panneau s'ouvre EN LIGNE sur Stickers, au filtre qu'appelle le sticker ; ouvert, il change d'onglet sans se reconstruire.
    func openStickerDrawer() {
        onAnyInteraction?()
        drawerSelection = .stickers
        if !showAttachOptions { showAttachmentCarousel(true) }
    }

    var stickerDrawerState: ComposerStickerDrawerState {
        ComposerStickerDrawerState(reading: textReading, pick: stickerSuggestion, chosen: drawerSelection.stickerFilter) { drawerSelection.stickerFilter = $0 }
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
