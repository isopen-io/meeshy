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
        ComposerAttachmentsStrip(attachments: allAttachments, isDarkStyle: style == .dark) { removeAttachment(id: $0) }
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

    /// **Le panneau d'ajout du (+)** (K56, #22444) : le montage `.embedded` du composant
    /// unique (`ComposerAddPanelView`, #22700), à la place du clavier ; seul lui observe la Galerie.
    var attachmentCarouselPanel: some View {
        ComposerGalleryObserving(index: recentMediaHolder.gallery) { gallery in
            ComposerAddPanelView(seed: addPanelSeed, wiring: addPanelWiring(gallery: gallery), verb: panelSendVerb,
                                 selection: $drawerSelection.tab,
                                 surface: style == .dark ? .onMedia : .theme, tint: servedAccent,
                                 accentHex: servedAccentHex, isDark: style == .dark, isWhole: panelDetent == .whole,
                                 onClosePanel: { closeAttachMenu() }) {
                mediaPanelGrabHandle
            } recents: {
                recentMediaPage
            }
        }
        .modifier(ComposerPanelPageRequests(fieldFocused: $panelFieldFocused, detent: $panelDetent, reduceMotion: reduceMotion))
        .modifier(ComposerKernelVerdictWatch(verdict: $drawerSelection.kernelVerdict, seedOffers: addPanelSeed.offer.kernel, servedInline: drawerPages?.serves(.kernel) == true))
        // Top-aligned and filling the height its host gives it (#8869).
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(style == .dark ? Color.black.opacity(0.18) : theme.inputBackground.opacity(0.6))
    }

    /// Ce que la barre branche sur le panneau : ses portes, sa destination de
    /// stickers et son champ pour l'emoji.
    private func addPanelWiring(gallery: ComposerGalleryIndex) -> ComposerAddPanelWiring {
        let offer = drawerOffer
        return ComposerAddPanelWiring(
            wired: offer,
            stickers: resolvedStickerDrawer,
            stickerState: offer.sticker ? stickerDrawerState : nil,
            onStickerPicked: { onAnyInteraction?(); HapticFeedback.light() },
            emoji: { onAnyInteraction?(); text += $0 }, emojiState: offer.emoji ? .bar(selection: $drawerSelection) : nil,
            inline: drawerPages,
            door: { tab in onAnyInteraction?(); carouselDoor(for: tab)() },
            mediaFilter: addPanelSeed.mediaFilter(chosen: drawerSelection.mediaFilter),
            onMediaFilter: { drawerSelection.chooseMediaFilter($0) },
            recents: .bar(pages: drawerPages, offer: offer, selection: $drawerSelection, sources: .init(media: recentMediaHolder.head, attachedAssetIds: recentAttachedAssetIds,
                linked: onRecentLibraryAssetSelected, plain: onRecentMediaSelected, stickers: resolvedStickerDrawer, onInteraction: { onAnyInteraction?() })),
            gallery: .bar(index: gallery, selection: $drawerSelection, band: .bar(
                session: recentMediaHolder.grid, expanded: panelDetent >= .large, sendsSelection: sendRecentSelection != nil,
                collections: gallery.collections, selection: $drawerSelection)),
            files: .bar(offer: offer, model: recentMediaHolder.files, onIngest: onIngest, onInteraction: onAnyInteraction),
            meeshy: .bar(offer: offer, selection: $drawerSelection),
            contacts: .bar(offer: offer, selection: $drawerSelection, isGuest: addPanelSeed.isGuest)
        )
    }

    /// **L'envoi quand le clavier n'est pas là** (#22700) : le ↑ de la barre ; le panneau ne porte « Envoyer (n) »
    /// que si la barre n'en montre pas, éteint au-delà de la limite (écran 8), absent sur le Sondage en ligne.
    var panelSendVerb: MeeshyAddPanelVerb? {
        ComposerAddPanelVerbLaw.embedded(pending: plusCount, hasText: hasText, isEditing: isEditMode,
                                         currentPage: drawerSelection.inlinePage(offer: drawerOffer, servesInline: drawerPages != nil),
                                         barSends: ComposerTrailingSlot.barSends(items: trailingItems, fieldFocused: isFocused)).map { action in
            MeeshyAddPanelVerb(title: action.title, isEnabled: !characterBudget.blocksSend,
                               identifier: MeeshyA11yID.composerSend) { handleSend(); closeAttachMenu() }
        }
    }

    /// La grille des récents, à sélection numérotée : ce qu'on choisit rejoint la zone, le tiroir reste ouvert.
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
                attachedAssetIds: recentAttachedAssetIds,
                selectionCap: addPanelSeed.selection.limit,
                filter: addPanelSeed.mediaFilter(chosen: drawerSelection.mediaFilter),
                collection: drawerSelection.galleryCollection,
                jump: drawerSelection.galleryJump,
                onTopDate: recentMediaHolder.gallery.topDateRelay,
                session: recentMediaHolder.grid, inline: recentMediaHolder.inline, servesBand: true,
                selectionDetent: attachmentPanelDetents.selectionDetent, onSendSelection: sendRecentSelection
            )
            .modifier(ComposerGalleryLoading(holder: recentMediaHolder, selection: $drawerSelection, seed: addPanelSeed))
        }
    }

    /// « Envoyer (n) » de la Galerie : la sélection jointe, l'hôte finit ses préparations, puis le message part.
    private var sendRecentSelection: (() -> Void)? {
        awaitHostPreparations.map { awaitHost in { Task { await awaitHost(); handleSend(); closeAttachMenu() } } }
    }

    // MARK: - Grab Handle

    /// La poignée porte le panneau entre ses détentes (`ComposerPanelGrabHandle`, #22694).
    var mediaPanelGrabHandle: some View {
        ComposerPanelGrabHandle(
            drag: panelDrag, detent: $panelDetent, detents: attachmentPanelDetents,
            tabTitle: ComposerWholeGallery.grownTab(chosen: drawerSelection.tab, opening: addPanelSeed.openingTab(
                among: ComposerDrawerTabs.tabs(offer: drawerOffer)))?.label ?? "",
            color: mutedColor, reduceMotion: reduceMotion,
            onClose: { closeAttachMenu() })
    }

    /// Le relais de « Toute la photothèque » (porte Galerie) : la photothèque, la sélection en cours des récents comprise.
    func openFullPhotoLibraryKeepingRecentSelection() { openFullPhotoLibrary(preselecting: recentStripSelectionIds) }

    /// Point unique d'ouverture de la photothèque système (tuile « + », « Toute la photothèque ») : le panneau
    /// s'étire vers le haut, la feuille prolonge le geste et, à son retour, le tiroir est là (#22110,
    /// `ComposerLibraryHandoff`). Reduce Motion garde le chemin direct.
    func openFullPhotoLibrary(preselecting ids: [String]) {
        let present: () -> Void = { onPhotoLibraryPreselecting.map { $0(ids) } ?? onPhotoLibrary?() }
        guard !reduceMotion else { return present() }
        // Deux déclencheurs (poignée puis tuile « + ») ne doivent pas empiler
        // deux présentations sur un seul étirement.
        guard !isExpandingToLibrary else { return }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { isExpandingToLibrary = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + ComposerLibraryHandoff.expandDelay) {
            present()
            isExpandingToLibrary = false
        }
    }

    /// Les portes câblées que la graine offre (loi 3, #22700) ; la rangée la lit
    /// aussi : sans onglet Stickers, la porte sticker revient à la barre (#23053).
    var drawerOffer: ComposerAttachmentOffer {
        addPanelSeed.offer.served(by: wiredOffer)
    }

    /// Les portes que l'hôte a câblées.
    private var wiredOffer: ComposerAttachmentOffer {
        ComposerAttachmentOffer(
            photoLibrary: onPhotoLibrary != nil,
            recentMediaStrip: onRecentMediaSelected != nil,
            file: onFilePicker != nil,
            sources: drawerPages?.serves(.meeshy) == true,
            contact: onContactPicker != nil,
            poll: onPollRequest != nil,
            location: showLocation && (onLocationRequest != nil || drawerPages?.serves(.location) == true),
            emoji: showEmoji,
            sticker: resolvedStickerDrawer != nil, kernel: ComposerKernelTab.isServed(servedInline: drawerPages?.serves(.kernel) == true, hasClient: KernelOpaqueProvider.isEmbedded, verdict: drawerSelection.kernelVerdict)
        )
    }

    /// La porte d'un onglet laisse le panneau ouvert, la feuille montant par-dessus (#22110).
    private func carouselDoor(for tab: ComposerDrawerTab) -> () -> Void {
        switch tab {
        case .gallery where onRecentMediaSelected != nil: return { openFullPhotoLibraryKeepingRecentSelection() }
        case .gallery: return { onPhotoLibrary?() }
        case .meeshy: return { onFilePicker?() }
        case .contact: return { onContactPicker?() }
        case .poll: return { onPollRequest?() }
        case .location: return { onLocationRequest?() }
        case .recents, .stickers, .emoji, .kernel: return {}
        }
    }

    // MARK: - Attach / Keyboard Toggle Button

    /// Le (+) ouvre le panneau ; ouvert, il devient × et rend le clavier (`ComposerPlusButton`).
    var attachButton: some View {
        ComposerPlusButton(isOpen: showAttachOptions, count: plusCount, tint: servedAccent, iconColor: iconTint,
                           rotation: attachRotation) {
            guard !oneLine.plusHold.consumesTap() else { return }
            onAnyInteraction?()
            guard !showAttachOptions else { return handPanelToKeyboard() }
            drawerSelection = ComposerDrawerSelection()
            showAttachmentCarousel(true)
        }
    }

    var plusCount: Int { ComposerPlusBadge.count(allAttachments: allAttachments, hostPieces: hostAttachmentCount) }

    // MARK: - Carousel <-> Keyboard switching

    /// Shows or hides the attachment carousel. Showing it resigns the keyboard
    /// first so the carousel can occupy the freed keyboard space.
    func showAttachmentCarousel(_ show: Bool) {
        let keyboardShown = isFocused || ownKeyboard.observer(host: hostKeyboard).isVisible // le clavier tient encore la place
        let arrival = attachmentPanelDetents.opening == .compact ? panelBar.seam.arrival(keyboardShown: keyboardShown) : .rises // #22694, #23181
        guard show else { return closeAttachMenu() }
        ContentOpenTrace.shared.noteLink(.panel)
        panelKeyboard.forget()
        if !showAttachOptions { panelDetent = attachmentPanelDetents.opening; panelFieldFocused = false; drawerSelection.recents = .opening() }
        attachRotation += 90
        isFocused = false
        // Let the host dismiss any other bottom surface (e.g. an emoji
        // panel) so the carousel never stacks on top of it.
        onShowAttachments?()
        setPanel(open: true, arrival: arrival)
    }

    /// Clavier levé, le panneau prend ou rend sa place dans la passe où le clavier bouge, sans ressort à lui
    /// (`ComposerPanelArrival`) ; sans clavier, il suit le ressort du kit.
    func setPanel(open: Bool, arrival: ComposerPanelArrival) {
        panelArrival = arrival
        arrival.apply(reduceMotion: reduceMotion) { showAttachOptions = open }
    }

    /// Ce que le relais panneau ↔ clavier lit et écrit de la barre (`ComposerPanelKeyboardDriver.Bar`).
    var panelBar: ComposerPanelKeyboardDriver.Bar {
        .init(seam: ComposerPanelKeyboardSeam(margin: keyboardMargin, compactHeight: attachmentPanelDetents.compact, keyboardHeight: restingKeyboardHeight),
              reduceMotion: reduceMotion, close: { setPanel(open: false, arrival: $0) }, fold: { panelLanding = $0 })
    }

    /// Le champ a pris le focus panneau ouvert, d'où qu'il vienne (toucher, glisser pour répondre, hôte) : le panneau
    /// se replie sur la compacte pendant que le clavier monte, et l'attend.
    func panelMeetsFocusedField() {
        if panelDetent != .compact { meeshyWithMotion(.rise, reduceMotion: reduceMotion) { panelDetent = .compact } }
        panelKeyboard.awaitKeyboard(panelBar)
    }

    /// Le clavier est posé : l'écart sous la barre se fixe, puis un panneau qui l'attendait part.
    func keyboardArrivesForPanel() {
        if let gap = panelKeyboard.probe.settle(focused: isFocused, panelOpen: showAttachOptions, margin: keyboardMargin,
                                                windowHeight: hostWindowHeight, ownBottomPadding: MeeshySpacing.xs),
           gap != dockedKeyboardHeight { dockedKeyboardHeight = gap }
        panelKeyboard.keyboardDidShow(panelOpen: showAttachOptions, panelBar)
    }

    /// Panneau → clavier sans saut : replié d'abord sur la compacte (`ComposerPanelKeyboardHandoff`).
    func handPanelToKeyboard() {
        let rise = reduceMotion ? 0 : MeeshyMotionRecipe.resolve(token: .rise).durationMilliseconds
        let delay = ComposerPanelKeyboardHandoff.foldDelay(from: panelDetent, riseMilliseconds: rise)
        let reveal = { panelKeyboard.awaitKeyboard(panelBar); isFocused = true } // le panneau reste jusqu'à l'arrivée du clavier
        guard delay > 0 else { return reveal() }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { panelDetent = .compact }
        Task { @MainActor in
            guard await cancellableSleep(for: .seconds(delay)), showAttachOptions else { return }
            reveal()
        }
    }

    // MARK: - Le sticker suggéré (loi 11, #22767)

    var textReading: ComposerTextReading { textReadingMemo.reading(for: text) }

    /// Le sticker à droite du champ, là où l'hôte sert l'onglet Stickers.
    var stickerSuggestion: ComposerStickerSuggestion.Pick? {
        ComposerStickerSuggestion.served(offered: stickerOffered, reading: textReading)
    }

    var stickerOffered: Bool {
        // (+) caché, la feuille de stickers de l'hôte reste un chemin : la porte Sticker y mène (#24651, F2).
        ComposerStickerSuggestion.isOffered(showsAttachment: resolvedShowAttachment || resolvedOnStickerPicker != nil,
                                            servesStickers: drawerOffer.sticker, isEditing: isEditMode)
    }

    /// Le sticker posé à droite : celui de la dernière pause, tant que Stickers est servi.
    var shownSticker: ComposerStickerSuggestion.Pick? {
        ComposerStickerSuggestion.shown(pick: stickerPick, offered: stickerOffered)
    }

    var stickerKey: ComposerStickerSuggestion.Key {
        ComposerStickerSuggestion.Key(text: text, editing: isEditMode, offered: stickerOffered,
                                      recentHead: StickerUsageStore.shared.recents.first)
    }

    /// Le panneau s'ouvre EN LIGNE sur Stickers, au filtre qu'appelle le sticker.
    func openStickerDrawer() {
        onAnyInteraction?()
        guard resolvedShowAttachment else { resolvedOnStickerPicker?(); return }
        drawerSelection = .stickers(keeping: drawerSelection)
        if !showAttachOptions { showAttachmentCarousel(true) }
    }

    /// L'appui long sur le sticker : la feuille des stickers vivants (#24574), là où Stickers est servi.
    var liveStickerOpener: (() -> Void)? {
        resolvedStickerDrawer.map { destination in { onAnyInteraction?(); liveStickerRequest = ComposerLiveStickerRequest(destination: destination, accent: servedAccent, offersFrames: offersTextStickers, onPicked: { onAnyInteraction?(); ComposerRecentsUsage.current?.record(.stickers) }, onAllStickers: { openStickerDrawer() }) } }
    }

    var stickerDrawerState: ComposerStickerDrawerState {
        ComposerStickerDrawerState(reading: textReading, pick: shownSticker, chosen: drawerSelection.stickerFilter, gif: KlipyReferencePick.offersGif(client: KlipyAvailability.shared.client, drawer: resolvedStickerDrawer)) { drawerSelection.stickerFilter = $0 }
    }

    // MARK: - Close Attach Menu

    func closeAttachMenu() { setPanel(open: false, arrival: .rises) }

    // MARK: - Clipboard Content Handling

    /// `previous` : le texte d'AVANT l'écriture — dans `onChange`, `text` vaut déjà `newText`.
    func handleClipboardCheck(_ newText: String, previous: String) {
        switch PastedContentRouter.rescue(from: previous, to: newText, limit: pasteLimit) {
        case let .files(cleaned, urls)?: // une pièce jointe, ni texte ni tuile presse-papier
            DispatchQueue.main.async { text = cleaned }
            ingestPastedFileURLs(urls)
        case let .textFile(restored, inserted)?: // jamais un texte perdu, jamais un message refusé
            guard let onIngest = pasteSink?.ingest ?? onIngest, let file = try? PastedTextFile.write(inserted) else { return }
            DispatchQueue.main.async { text = restored }
            onIngest([file])
        case nil: return
        }
        HapticFeedback.medium()
    }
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

/// Les pièces en attente, en rangée défilante dans l'en-tête du verre ; une croix rend chacune à son propriétaire.
struct ComposerAttachmentsStrip: View {
    let attachments: [ComposerAttachment]
    let isDarkStyle: Bool
    let onRemove: (String) -> Void

    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(attachments) { attachment in
                    ComposerAttachmentChip(attachment: attachment, isDarkStyle: isDarkStyle) { onRemove(attachment.id) }
                }
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .padding(.vertical, MeeshySpacing.sm)
        }
    }
}
