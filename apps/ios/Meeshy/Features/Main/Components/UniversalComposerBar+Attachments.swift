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

    /// **Le panneau d'ajout du (+)** (K56, #22444) : le montage `.embedded` du composant
    /// unique (`ComposerAddPanelView`, #22700), à la place du clavier ; seul lui observe la Galerie.
    var attachmentCarouselPanel: some View {
        ComposerGalleryObserving(index: recentMediaHolder.gallery) { gallery in
            ComposerAddPanelView(seed: addPanelSeed, wiring: addPanelWiring(gallery: gallery), verb: panelSendVerb,
                                 selection: $drawerSelection.tab,
                                 surface: style == .dark ? .onMedia : .theme, tint: servedAccent,
                                 accentHex: servedAccentHex, isDark: style == .dark,
                                 onClosePanel: { closeAttachMenu() }) {
                mediaPanelGrabHandle
            } recents: {
                recentMediaPage
            }
        }
        .modifier(ComposerPanelPageRequests(fieldFocused: $panelFieldFocused, detent: $panelDetent, reduceMotion: reduceMotion))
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
            gallery: .bar(index: gallery, selection: $drawerSelection),
            files: .bar(offer: offer, model: recentMediaHolder.files, selection: $drawerSelection, onIngest: onIngest, onInteraction: onAnyInteraction),
            meeshy: .bar(offer: offer, selection: $drawerSelection),
            contacts: .bar(offer: offer, selection: $drawerSelection, isGuest: addPanelSeed.isGuest)
        )
    }

    /// **L'envoi quand le clavier n'est pas là** (#22700) : le panneau porte « Envoyer (n) » (« Enregistrer » en édition),
    /// éteint au-delà de la limite (écran 8), absent sur le Sondage en ligne qui a son envoi ; parti, il referme le panneau.
    var panelSendVerb: MeeshyAddPanelVerb? {
        ComposerAddPanelVerbLaw.embedded(pending: plusCount, hasText: hasText, isEditing: isEditMode, currentPage: drawerSelection.inlinePage(offer: drawerOffer, servesInline: drawerPages != nil)).map { action in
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
                onTopDate: recentMediaHolder.gallery.topDateRelay(serves: drawerPages != nil)
            )
            .modifier(ComposerGalleryLoading(holder: recentMediaHolder, selection: $drawerSelection, seed: addPanelSeed, serves: drawerPages != nil))
        }
    }

    // MARK: - Grab Handle

    /// La poignée porte le panneau entre ses détentes (`ComposerPanelGrabHandle`, #22694).
    var mediaPanelGrabHandle: some View {
        ComposerPanelGrabHandle(
            drag: panelDrag, detent: $panelDetent, detents: attachmentPanelDetents,
            color: mutedColor, reduceMotion: reduceMotion,
            onClose: { closeAttachMenu() })
    }

    /// Le relais de « Toute la photothèque » (porte Galerie) : la photothèque, la sélection en cours des récents comprise.
    func openFullPhotoLibraryKeepingRecentSelection() { openFullPhotoLibrary(preselecting: recentStripSelectionIds) }

    /// Point unique d'ouverture de la photothèque système (tuile « + », « Toute la photothèque ») : le panneau
    /// s'étire vers le haut, la feuille prolonge le geste et, à son retour, le tiroir est là (#22110,
    /// `ComposerLibraryHandoff`). Reduce Motion garde le chemin direct.
    func openFullPhotoLibrary(preselecting ids: [String]) {
        let present: () -> Void = {
            if let onPhotoLibraryPreselecting {
                onPhotoLibraryPreselecting(ids)
            } else {
                onPhotoLibrary?()
            }
        }
        guard !reduceMotion else { return present() }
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

    /// Les portes câblées que la graine offre : une porte non câblée, ou que la
    /// graine de l'hôte n'offre pas, n'a pas d'onglet (loi 3, #22700).
    private var drawerOffer: ComposerAttachmentOffer {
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
        case .contact: return { onContactPicker?() }
        case .poll: return { onPollRequest?() }
        case .location: return { onLocationRequest?() }
        case .recents, .stickers, .emoji, .meeshy: return {}
        }
    }

    // MARK: - Attach / Keyboard Toggle Button

    /// Le (+) ouvre le panneau ; ouvert, il devient × et rend le clavier (`ComposerPlusButton`).
    var attachButton: some View {
        ComposerPlusButton(isOpen: showAttachOptions, count: plusCount, tint: servedAccent, iconColor: iconTint,
                           rotation: attachRotation) {
            onAnyInteraction?()
            HapticFeedback.light()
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
        let arrival = ComposerPanelArrival.resolve(keyboardShown: keyboardShown)
        if show {
            // Le panneau s'ouvre à la hauteur du clavier : la rangée du champ ne bouge pas (#22694).
            if !showAttachOptions { panelDetent = .compact; panelFieldFocused = false; drawerSelection.recents = .opening() }
            attachRotation += 90
            isFocused = false
            // Let the host dismiss any other bottom surface (e.g. an emoji
            // panel) so the carousel never stacks on top of it.
            onShowAttachments?()
        }
        guard show else {
            return meeshyWithMotion(.rise, reduceMotion: reduceMotion) { showAttachOptions = false }
        }
        setPanel(open: true, arrival: arrival)
    }

    /// Le clavier tient la place sous la barre : le champ a le focus, ou le clavier est encore levé.
    var keyboardShown: Bool { isFocused || ownKeyboard.observer(host: hostKeyboard).isVisible }

    /// Clavier levé, le panneau prend ou rend sa place dans la passe où le clavier bouge, sans ressort à lui
    /// (`ComposerPanelArrival`) ; sans clavier, il suit le ressort du kit.
    func setPanel(open: Bool, arrival: ComposerPanelArrival) {
        panelArrival = arrival
        guard arrival.animatesLayout else {
            var still = Transaction()
            still.disablesAnimations = true
            return withTransaction(still) { showAttachOptions = open }
        }
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { showAttachOptions = open }
    }

    /// Le clavier est demandé ; le panneau reste jusqu'à son arrivée (`ComposerPanelKeyboardReturn`).
    func returnPanelToKeyboard() {
        awaitKeyboardForPanel()
        isFocused = true
    }

    /// Le champ prend le focus panneau ouvert (toucher du champ, (+) devenu ×) : le panneau attend le clavier.
    func awaitKeyboardForPanel() {
        guard !keyboardReturn.awaiting else { return }
        keyboardReturn.request()
        Task { @MainActor in
            guard await cancellableSleep(for: ComposerPanelKeyboardReturn.wait), keyboardReturn.timedOut() else { return }
            setPanel(open: false, arrival: .rises)
        }
    }

    /// `keyboardDidShow` : le clavier couvre le panneau ; il part d'un coup, la barre reprend la marge du clavier.
    func keyboardArrivesForPanel() {
        guard keyboardReturn.keyboardArrived(), showAttachOptions else { return }
        setPanel(open: false, arrival: .ridesKeyboard)
    }

    /// La barre ignore la marge du clavier tant que le panneau tient sa place.
    var panelHoldsKeyboardSpace: Bool {
        ComposerPanelArrival.holdsKeyboardSpace(open: showAttachOptions, fieldFocused: panelFieldFocused)
    }

    /// Clavier levé, la marge du bas est celle du clavier, qui contient la zone sûre : un hôte posé jusqu'au bas
    /// de l'écran (le fil) les ignore toutes deux, sinon la barre montait de la zone sûre pendant que le clavier
    /// glissait sur le panneau. Une feuille comptée (`composerPanelYieldsToHost`) garde sa zone sûre.
    var panelHeldRegions: SafeAreaRegions { panelYieldsToHost ? .keyboard : .all }

    /// L'écart sous la barre, lu champ actif et panneau fermé ; un écart qui n'est pas le clavier
    /// (clavier physique, clavier pas encore levé) est écarté par `restingKeyboard`.
    func recordDockedKeyboard(barMaxY: CGFloat) {
        guard isFocused, !showAttachOptions,
              let gap = ComposerPanelHeightLaw.dockedKeyboardHeight(windowHeight: hostWindowHeight, barMaxY: barMaxY,
                                                                    ownBottomPadding: MeeshySpacing.xs),
              gap != dockedKeyboardHeight else { return }
        dockedKeyboardHeight = gap
    }

    /// Panneau → clavier sans saut : replié d'abord sur la compacte (`ComposerPanelKeyboardHandoff`).
    func handPanelToKeyboard() {
        let rise = reduceMotion ? 0 : MeeshyMotionRecipe.resolve(token: .rise).durationMilliseconds
        let delay = ComposerPanelKeyboardHandoff.foldDelay(from: panelDetent, riseMilliseconds: rise)
        let reveal = { returnPanelToKeyboard() }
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
        ComposerStickerSuggestion.isOffered(showsAttachment: resolvedShowAttachment,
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

    /// Le panneau s'ouvre EN LIGNE sur Stickers, au filtre qu'appelle le sticker ; ouvert, il change d'onglet sans se reconstruire.
    func openStickerDrawer() {
        onAnyInteraction?()
        drawerSelection = .stickers(keeping: drawerSelection)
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
