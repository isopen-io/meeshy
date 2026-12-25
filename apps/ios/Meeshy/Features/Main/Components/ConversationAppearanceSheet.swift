import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Fond et accent de la conversation (#10631, spec §§ 5.4, 9, 13)
//
// Le sélecteur PERSONNEL : Signature, les modèles du catalogue embarqué, une
// couleur unie de la gamme, une photo envoyée dans la conversation (voile et
// flou), et l'accent. Chaque choix s'applique au toucher ; un refus du serveur
// le rétablit (`ConversationAppearanceViewModel`). Cibles ≥ 44 pt, nom localisé
// et état « sélectionné » portés à VoiceOver.
//
// #24154 — un APERÇU VIVANT, épinglé en tête, peint le fond choisi avec le voile
// et le flou du curseur pendant le glisser, et l'AFFICHAGE du fil (Bulles,
// Script, Focal…) se règle ici, en première section : il a quitté l'en-tête.

struct ConversationAppearanceSheet: View {
    /// L'accent CALCULÉ de la conversation (« Automatique »), jamais l'accent personnel déjà choisi.
    let accentColor: String

    @StateObject private var viewModel: ConversationAppearanceViewModel
    @StateObject private var media: ConversationMediaHubViewModel
    /// Le mode d'affichage du fil, par le même contrôleur et le même magasin que le fil ouvert.
    @StateObject private var readingMode: ReadingModeController
    private let readingModeCapabilities: ReadingModeOrchestrator.ReadingModeCapabilities
    /// La Signature de CETTE conversation, pour que l'aperçu la peigne telle que le fil la peint.
    private let signatureConfig: (Bool) -> ConversationBackgroundConfig
    /// Le type de la conversation : sans choix, l'aperçu peint son fond signature (#24350), comme le fil.
    private let conversationType: Conversation.ConversationType
    /// Le fond de tous (#26356) : ce que l'aperçu peint tant que je n'ai rien choisi.
    private let sharedBackground: SharedConversationBackground?
    @State private var veilDraft: Double = 0.3
    @State private var blurDraft: Double = 0
    @State private var draggingSlider = false
    @State private var showsShop = false
    /// Les packs de fonds possédés et installés (`nil` tant qu'ils ne sont pas lus : les packs installés d'office).
    /// Cache-first : la dernière liste lue pour ce compte, puis la relecture réseau.
    @State private var installedWallpapers: [ShopPack]? = InstalledWallpapersMemo.shared.packs(for: AuthManager.shared.currentUser?.id)
    /// #16264 — les packs de fonds installés NON embarqués se proposent dès leur contrat arrivé.
    @StateObject private var servedAppearance = ServedAppearanceRefresh()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme

    private let catalog = AppearanceCatalog.shared
    private let language = Locale.preferredLanguages.first ?? "fr"
    private var isDark: Bool { colorScheme == .dark }
    private var scheme: AppearanceScheme { isDark ? .dark : .light }
    private var theme: ThemeManager { ThemeManager.shared }
    private static let tileSize = CGSize(width: 72, height: 96)
    private let columns = [GridItem(.adaptive(minimum: Self.tileSize.width), spacing: MeeshySpacing.md, alignment: .top)]

    init(conversation: Conversation, accentColor: String) {
        self.accentColor = accentColor
        let conversationId = conversation.id
        _viewModel = StateObject(wrappedValue: ConversationAppearanceViewModel(conversationId: conversationId, initial: conversation.userState.appearance))
        _media = StateObject(wrappedValue: ConversationMediaHubViewModel(conversationId: conversationId))
        let identity = ConversationViewerIdentityResolver.resolve(authManager: AuthManager.shared, anonymousSession: nil)
        let capabilities = LentilleReadingModeContext.threadCapabilities(for: conversation, identity: identity)
        readingModeCapabilities = capabilities
        _readingMode = StateObject(wrappedValue: ReadingModeController(
            conversationId: conversationId,
            scope: identity.scope,
            unreadCount: conversation.userState.unreadCount,
            capabilities: capabilities,
            isFlagEnabled: MeeshyFeatureFlags.isReadingModesEnabled
        ))
        let palette = conversation.colorPalette
        conversationType = conversation.type
        sharedBackground = conversation.sharedBackground
        signatureConfig = { isDark in
            ConversationBackgroundConfig(
                conversationType: conversation.type,
                memberCount: conversation.memberCount,
                accentHex: palette.primary,
                secondaryHex: palette.secondary,
                isDarkMode: isDark
            )
        }
    }

    private var appearance: ConversationAppearance { viewModel.appearance }
    private var effectiveAccent: String {
        ConversationBackgroundResolution.effectiveAccentHex(appearance, computedHex: accentColor, isDark: isDark)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                livePreview
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.vertical, MeeshySpacing.md)
                Divider().opacity(MeeshyOpacity.medium)
                ScrollView {
                    sheetSections
                }
            }
            .navigationTitle(String(localized: "conversation.appearance.sheet.title", defaultValue: "Fond et accent", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(String(localized: "common.done", defaultValue: "Terminé", bundle: .main)) { dismiss() }
                }
            }
        }
        .task { media.select(.visual) }
        .task { await loadInstalledWallpapers() }
        .task { await loadSharedWallpaper() }
        // « Plus dans la boutique » installe puis revient : le sélecteur relit les packs installés.
        .sheet(isPresented: $showsShop, onDismiss: { Task { await loadInstalledWallpapers() } }) {
            PacksSettingsView(initialDomain: .wallpaper, leadsToMinting: false)
        }
        .onReceive(NotificationCenter.default.publisher(for: ConversationAppearanceChange.notification).receive(on: DispatchQueue.main)) { note in
            if let remote = ConversationAppearanceChange.appearance(in: note, for: viewModel.conversationId) { viewModel.adopt(remote) }
        }
        .onAppear { syncDrafts() }
        // Un refus (retour arrière) ou l'écho d'un autre appareil remet aussi les curseurs à leur place.
        .adaptiveOnChange(of: viewModel.appearance) { _, _ in syncDrafts() }
    }

    private var sheetSections: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
            displaySection
            modelsSection
            solidSection
            photoSection
            accentSection
            shopLink
            resetButton
            if let message = viewModel.errorMessage {
                Text(message)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                    .foregroundStyle(MeeshyColors.error)
            }
        }
        .padding(MeeshySpacing.xl)
    }

    // MARK: Aperçu vivant (#24154)

    /// Le fond choisi, le voile et le flou des CURSEURS (pas la valeur enregistrée au lâcher), dans le mode d'affichage courant.
    private var livePreview: some View {
        let resolution = resolved(appearance)
        return ConversationAppearancePreview(
            background: ConversationAppearancePreviewBackground.resolve(
                resolution,
                mine: appearance.background,
                veilDraft: veilDraft,
                blurDraft: blurDraft
            ),
            isVideo: resolution.isVideo,
            signature: signatureConfig(isDark),
            accentColor: effectiveAccent,
            readingMode: readingMode.mode,
            isDark: isDark,
            knownAttachment: { galleryPhoto($0) }
        )
    }

    private func resolved(_ appearance: ConversationAppearance) -> ConversationBackgroundResolution {
        ConversationBackgroundResolution.resolve(appearance, shared: sharedBackground, conversationType: conversationType, isDark: isDark)
    }

    private func galleryPhoto(_ attachmentId: String) -> MessageAttachment? {
        photoCandidates.first { $0.id == attachmentId }
    }

    // MARK: Commun, Signature (#26356)

    private func choice(of base: ConversationBackgroundBaseTile) -> ConversationBackground {
        base.background(shared: sharedBackground, conversationType: conversationType)
    }

    private func label(of base: ConversationBackgroundBaseTile) -> String {
        switch base {
        case .shared: return String(localized: "conversation.appearance.shared", defaultValue: "Commun", bundle: .main)
        case .signature: return String(localized: "conversation.appearance.signature", defaultValue: "Signature", bundle: .main)
        }
    }

    private func select(_ base: ConversationBackgroundBaseTile) {
        if case .design(let pack, let design) = choice(of: base) {
            viewModel.selectDesign(pack: pack, design: design)
        } else {
            viewModel.selectSignature()
        }
    }

    /// La vignette montre ce que le toucher peindrait.
    private func thumbnail(of base: ConversationBackgroundBaseTile) -> some View {
        let resolution = resolved(ConversationAppearance(background: choice(of: base)))
        return ConversationAppearanceBackdrop(
            background: ConversationAppearancePreviewBackground(resolution),
            isVideo: resolution.isVideo,
            signature: signatureConfig(isDark),
            accentColor: effectiveAccent,
            isDark: isDark,
            size: Self.tileSize,
            knownAttachment: { galleryPhoto($0) }
        )
    }

    // MARK: Affichage du fil (#24154)

    @ViewBuilder private var displaySection: some View {
        if ConversationReadingModeOffer.isOffered(readingModeCapabilities) {
            section(String(localized: "conversation.appearance.section.display", defaultValue: "Affichage des messages", bundle: .main)) {
                ConversationReadingModeSection(
                    controller: readingMode,
                    capabilities: readingModeCapabilities,
                    accentColor: effectiveAccent
                )
            }
        }
    }

    private func loadInstalledWallpapers() async {
        let result: Result<[ShopPack], Error>
        do {
            result = .success(try await PackService<ShopPack>(domain: .wallpaper).installed())
        } catch {
            result = .failure(error)
        }
        guard let list = WallpaperPackOptions.installedList(from: result) else { return }
        InstalledWallpapersMemo.shared.remember(list, for: AuthManager.shared.currentUser?.id)
        installedWallpapers = list
        await ServedAppearanceStore.shared.prepare(domain: .wallpaper, installed: list)
    }

    /// Le fond de tous peut venir d'un pack que je n'ai pas : sa vignette le charge, comme le fil.
    private func loadSharedWallpaper() async {
        guard ConversationBackgroundResolution.needsServedWallpaper(nil, shared: sharedBackground),
              case .design(let pack, _) = ConversationBackgroundResolution.elected(nil, shared: sharedBackground) else { return }
        await ServedAppearanceStore.shared.prepare(domain: .wallpaper, slug: pack)
    }

    private func syncDrafts() {
        guard let settings = viewModel.currentPhotoSettings else { return }
        veilDraft = settings.veil
        blurDraft = Double(settings.blur)
    }

    // MARK: Modèles

    private var modelsSection: some View {
        section(String(localized: "conversation.appearance.section.models", defaultValue: "Modèles", bundle: .main)) {
            LazyVGrid(columns: columns, spacing: MeeshySpacing.md) {
                ForEach(ConversationBackgroundBaseTile.offered(shared: sharedBackground)) { base in
                    tile(label: label(of: base), isNamed: true, selected: appearance.background == choice(of: base)) {
                        thumbnail(of: base)
                    } action: { select(base) }
                }

                ForEach(WallpaperPackOptions.packs(installed: installedWallpapers, catalog: catalog)) { pack in
                    ForEach(pack.designs) { design in
                        tile(
                            label: ServedAppearanceStore.shared.designLabel(design.key, pack: pack.slug, domain: .wallpaper,
                                                                            language: language, catalog: catalog),
                            isNamed: true,
                            selected: appearance.background == .design(pack: pack.slug, design: design.key)
                        ) {
                            AppearanceDesignView(design: design, isDark: isDark, accentHex: effectiveAccent)
                                .equatable()
                                .overlay {
                                    if let lottie = design.lottie {
                                        PackLottieLayer(ref: lottie, contentMode: .fill)
                                    }
                                }
                                .clipped()
                        } action: { viewModel.selectDesign(pack: pack.slug, design: design.key) }
                    }
                }
            }
        }
    }

    // MARK: Couleur unie

    private var solidSection: some View {
        section(String(localized: "conversation.appearance.section.solid", defaultValue: "Couleur unie", bundle: .main)) {
            LazyVGrid(columns: columns, spacing: MeeshySpacing.md) {
                ForEach(catalog.gamut.entries) { entry in
                    tile(
                        label: catalog.gamutName(entry.key, language: language) ?? entry.name,
                        selected: appearance.background == .solid(color: entry.key)
                    ) {
                        Color(hex: entry.shade(scheme).surface)
                    } action: { viewModel.selectSolid(color: entry.key) }
                }
            }
        }
    }

    // MARK: Photo

    private var photoCandidates: [MessageAttachment] {
        media.listing.items.compactMap { item -> MessageAttachment? in
            guard case .attachment(let attachment) = item.payload,
                  attachment.type == .image, ConversationBackgroundPhotoVerdict.mayBeOffered(attachment) else { return nil }
            return attachment
        }
    }

    private var photoSection: some View {
        section(String(localized: "conversation.appearance.section.photo", defaultValue: "Photo de la conversation", bundle: .main)) {
            if photoCandidates.isEmpty {
                photoEmptyState
            } else {
                LazyVGrid(columns: columns, spacing: MeeshySpacing.md) {
                    ForEach(photoCandidates, id: \.id) { attachment in
                        tile(
                            label: ConversationBackgroundPhotoVerdict.accessibilityLabel(createdAt: attachment.createdAt),
                            selected: isSelectedPhoto(attachment.id)
                        ) {
                            CachedAsyncImage(url: attachment.thumbnailUrl ?? attachment.fileUrl, targetSize: Self.tileSize, thumbHash: attachment.thumbHash)
                                .scaledToFill()
                        } action: {
                            viewModel.selectPhoto(
                                attachmentId: attachment.id,
                                photo: ConversationBackgroundPhoto(thumbnailUrl: attachment.thumbnailUrl, fullUrl: attachment.fileUrl, thumbHash: attachment.thumbHash)
                            )
                            syncDrafts()
                        }
                        .onAppear {
                            if attachment.id == photoCandidates.last?.id, media.listing.canLoadMore { media.loadMore() }
                        }
                    }
                }
            }
            if viewModel.currentPhotoSettings != nil {
                photoSliders
            }
        }
    }

    /// Vide, oui — mais seulement une fois la galerie lue : pendant le chargement, hors ligne ou en
    /// échec, l'état le dit plutôt que d'affirmer qu'aucune photo n'a été envoyée.
    @ViewBuilder private var photoEmptyState: some View {
        switch media.listing.phase {
        case .loading:
            HStack(spacing: MeeshySpacing.sm) {
                ProgressView()
                Text(ConversationMediaHubCopy.loading)
            }
            .font(MeeshyFont.relative(MeeshyFont.subheadSize))
            .foregroundColor(theme.textMuted)
            .accessibilityElement(children: .combine)
        case .offline:
            photoStateText(ConversationMediaHubCopy.offlineEmpty)
        case .failed:
            photoStateText(ConversationMediaHubCopy.error)
        case .loaded:
            photoStateText(String(localized: "conversation.appearance.photo.empty", defaultValue: "Aucune photo envoyée dans cette conversation", bundle: .main))
        }
    }

    private func photoStateText(_ text: String) -> some View {
        Text(text)
            .font(MeeshyFont.relative(MeeshyFont.subheadSize))
            .foregroundStyle(theme.textMuted)
    }

    private func isSelectedPhoto(_ id: String) -> Bool {
        if case .photo(let selected, _, _) = appearance.background { return selected == id }
        return false
    }

    private var photoSliders: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "conversation.appearance.photo.veil", defaultValue: "Voile", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            Slider(value: $veilDraft, in: 0...ConversationBackground.photoVeilMax, step: ConversationBackground.photoVeilStep) { editing in
                draggingSlider = editing
                if !editing { viewModel.setPhotoVeil(veilDraft) }
            }
            .accessibilityLabel(String(localized: "conversation.appearance.photo.veil", defaultValue: "Voile", bundle: .main))
            // VoiceOver et le clavier ajustent le curseur sans geste de glissement : la valeur s'enregistre aussitôt.
            .adaptiveOnChange(of: veilDraft) { _, value in
                if !draggingSlider { viewModel.setPhotoVeil(value) }
            }
            Text(String(localized: "conversation.appearance.photo.blur", defaultValue: "Flou", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            Slider(value: $blurDraft, in: 0...Double(ConversationBackground.photoBlurMax), step: 1) { editing in
                draggingSlider = editing
                if !editing { viewModel.setPhotoBlur(Int(blurDraft.rounded())) }
            }
            .accessibilityLabel(String(localized: "conversation.appearance.photo.blur", defaultValue: "Flou", bundle: .main))
            .adaptiveOnChange(of: blurDraft) { _, value in
                if !draggingSlider { viewModel.setPhotoBlur(Int(value.rounded())) }
            }
        }
    }

    // MARK: Accent

    private var accentSection: some View {
        section(String(localized: "conversation.appearance.section.accent", defaultValue: "Mon accent", bundle: .main)) {
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 48), spacing: MeeshySpacing.md)], spacing: MeeshySpacing.md) {
                swatch(
                    label: String(localized: "conversation.appearance.accent.auto", defaultValue: "Automatique", bundle: .main),
                    selected: appearance.accent == nil
                ) {
                    ZStack {
                        Circle().fill(Color(hex: accentColor))
                        Image(systemName: "wand.and.stars").foregroundStyle(Color.white).accessibilityHidden(true)
                    }
                } action: { viewModel.setAccent(nil) }

                ForEach(catalog.gamut.entries) { entry in
                    swatch(
                        label: catalog.gamutName(entry.key, language: language) ?? entry.name,
                        selected: appearance.accent == entry.key
                    ) {
                        Circle().fill(Color(hex: entry.shade(scheme).accent))
                    } action: { viewModel.setAccent(entry.key) }
                }
            }
        }
    }

    /// « Plus dans la boutique » : la vitrine unique, filtrée sur les fonds (#10632).
    private var shopLink: some View {
        Button {
            showsShop = true
        } label: {
            Label(String(localized: "conversation.appearance.shop", defaultValue: "Plus dans la boutique", bundle: .main),
                  systemImage: "bag")
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.bordered)
    }

    private var resetButton: some View {
        let signature = choice(of: .signature)
        return Button(role: .destructive) {
            viewModel.reset(to: signature)
            syncDrafts()
        } label: {
            Text(String(localized: "conversation.appearance.reset", defaultValue: "Rétablir Signature", bundle: .main))
                .frame(maxWidth: .infinity, minHeight: 44)
        }
        .buttonStyle(.bordered)
        .disabled(appearance == ConversationAppearance(background: signature))
    }

    // MARK: Briques

    private func section<Content: View>(_ title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            Text(title)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold, design: .rounded))
                .foregroundStyle(theme.textSecondary)
                .accessibilityAddTraits(.isHeader)
            content()
        }
    }

    private func tile<Preview: View>(label: String, isNamed: Bool = false, selected: Bool, @ViewBuilder preview: () -> Preview, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: MeeshySpacing.xs) {
                preview()
                    .frame(width: Self.tileSize.width, height: Self.tileSize.height)
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                            .strokeBorder(selected ? Color(hex: effectiveAccent) : theme.textMuted.opacity(0.3), lineWidth: selected ? 3 : 1)
                    )
                    .overlay(alignment: .bottomTrailing) {
                        if selected {
                            Image(systemName: "checkmark.circle.fill")
                                .foregroundStyle(Color(hex: effectiveAccent))
                                .background(Circle().fill(.white))
                                .padding(MeeshySpacing.xs)
                                .accessibilityHidden(true)
                        }
                    }
                if isNamed {
                    Text(label)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: selected ? .semibold : .medium))
                        .foregroundStyle(selected ? theme.textPrimary : theme.textSecondary)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                        .minimumScaleFactor(0.8)
                }
            }
            .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }

    private func swatch<Preview: View>(label: String, selected: Bool, @ViewBuilder preview: () -> Preview, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            preview()
                .frame(width: 40, height: 40)
                .overlay(Circle().strokeBorder(selected ? theme.textPrimary : Color.clear, lineWidth: 3))
                .frame(minWidth: 44, minHeight: 44)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityAddTraits(selected ? [.isButton, .isSelected] : .isButton)
    }
}

// MARK: - La dernière liste de packs de fonds lue, par compte (#10708, Cache-First)

/// Mémoire de processus, bornée à UN compte : la rouverture du sélecteur ne repeint pas la grille
/// sous le doigt, et un autre compte ne lit jamais la liste du premier.
struct InstalledWallpapersMemo {
    @MainActor static var shared = InstalledWallpapersMemo()

    private var entry: (userId: String, packs: [ShopPack])?

    func packs(for userId: String?) -> [ShopPack]? {
        guard let userId, let entry, entry.userId == userId else { return nil }
        return entry.packs
    }

    mutating func remember(_ packs: [ShopPack], for userId: String?) {
        guard let userId else { return }
        entry = (userId, packs)
    }
}
