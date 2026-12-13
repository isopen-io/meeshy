import SwiftUI
import MeeshySDK
import MeeshyUI

/// **Le TYPE d'une publication éditée** (#9178, directive porteur 2026-10-02 :
/// « il faut toujours permettre de choisir le type de post ; un réel devient un
/// post, ce n'est pas bon »).
///
/// - le type d'ORIGINE est restauré exactement — le serveur l'a accepté, la
///   feuille ne le juge pas plus sévèrement que lui à l'ouverture ;
/// - le sélecteur est TOUJOURS offert (hors repost), et un réel refusé l'est
///   AVEC sa raison : la règle de `ComposerFormatAvailability`, jamais une
///   jumelle ;
/// - seul un RETRAIT de média qui dé-qualifie la composition impose le post
///   (le gateway refuse un réel non qualifiant) ;
/// - un POST de plusieurs scènes change d'AGENCEMENT, offert là où
///   `ComposerMosaicChoice` l'offre à la création.
nonisolated enum PostEditTypeChoice {
    static func initialType(originalType: String?) -> String {
        (originalType ?? "POST").uppercased() == "REEL" ? "REEL" : "POST"
    }

    static func reelIsChoosable(originalType: String?, remainingQualifies: Bool, removedAny: Bool) -> Bool {
        remainingQualifies || (initialType(originalType: originalType) == "REEL" && !removedAny)
    }

    static func selection(_ selected: String, reelIsChoosable: Bool) -> String {
        selected == "REEL" && !reelIsChoosable ? "POST" : selected
    }

    static func verdicts(reelIsChoosable: Bool) -> [ComposerFormatAvailability.Verdict] {
        ComposerFormatAvailability.verdicts(candidates: [.post, .reel],
                                            offered: reelIsChoosable ? [.post, .reel] : [.post],
                                            carriesMoreThanText: true)
    }

    /// Un retrait de média laisse le canvas désigner un fichier détaché : on ne
    /// réécrit pas l'agencement dans la même édition.
    static func offersLayout(selectedType: String, effects: StoryEffects?, removedAny: Bool) -> Bool {
        selectedType == "POST" && !removedAny
            && ComposerMosaicChoice.isServed(slideCount: effects?.canvasV3?.scenes.count ?? 0, format: .post)
    }

    static func effects(_ effects: StoryEffects?, layout: MosaicLayoutMode) -> StoryEffects? {
        guard var edite = effects, let document = edite.canvasV3 else { return nil }
        edite.canvasV3 = CanvasV3(v: document.v, scenes: document.scenes, sound: document.sound, layout: layout)
        return edite
    }
}

/// Sheet for editing an authored post: body text, source language (with
/// re-translation), and POST <-> REEL type. The parent owns persistence
/// (`ViewModel.updatePost`) so this sheet stays presentation-only and reusable.
struct EditPostSheet: View {
    let originalContent: String
    var originalLanguage: String? = nil
    var originalType: String? = nil
    /// Attached media shown with a remove control. Removing here sends the ids
    /// in `removeMediaIds`; the gateway detaches them. C'est aussi la source de
    /// la règle de composition REEL (`remainingQualifiesAsReel`).
    var media: [EditablePostMedia] = []
    /// Le canvas publié — porte l'agencement d'un post à plusieurs scènes.
    var originalStoryEffects: StoryEffects? = nil
    /// Position actuellement attachée au post (`FeedPost.location`) — affichée
    /// dans la sheet avec « retirer » / « changer » (picker).
    var originalLocation: SharedPlace? = nil
    /// Audience actuelle du post (`FeedPost.visibility`) et sa liste nommée.
    /// Rouvrir SANS elles renverrait une liste vide au gateway : les
    /// destinataires d'un post en ONLY disparaîtraient en silence.
    var originalVisibility: String? = nil
    var originalVisibilityUserIds: [String] = []
    /// A repost mirrors its source; its type is not editable.
    var isRepost: Bool = false
    private static let maxLength = 5000
    let onSave: @MainActor (EditPostDraft) async -> Void
    let onDismiss: () -> Void

    private var theme: ThemeManager { ThemeManager.shared }
    @State private var draftContent: String = ""
    @State private var selectedLanguage: String = ""
    @State private var selectedType: String = "POST"
    @State private var selectedLayout: MosaicLayoutMode = ComposerMosaicChoice.fallback
    @State private var showLanguagePicker = false
    @FocusState private var isFocused: Bool
    @State private var isSaving: Bool = false
    @State private var removedMediaIds: Set<String> = []
    /// Modification de la position pendant l'édition — `nil` tant que
    /// l'auteur n'y a pas touché (la clé ne part pas au PATCH).
    @State private var locationEdit: PostLocationUpdate? = nil
    @State private var showEditLocationPicker = false
    @State private var selectedVisibility: PostVisibility = .public
    @State private var selectedAudience: [String] = []
    @State private var audiencePickerMode: PostVisibility? = nil
    /// L'auteur a-t-il POSÉ un choix d'audience dans cette session d'édition ?
    /// Sans ce drapeau, l'état initial de la sheet parlerait à sa place.
    @State private var audienceTouched: Bool = false

    private var trimmedContent: String {
        draftContent.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private var normalizedOriginalType: String { (originalType ?? "POST").uppercased() }

    /// Règle produit 2026-08-02 + directive durée minimale, évaluée sur la
    /// composition APRÈS retraits : un REEL exige une vidéo (>=3s), un audio
    /// (>=3s), ou au moins deux images.
    private var remainingQualifiesAsReel: Bool {
        ReelComposition.qualifiesAsReel(
            mediaKinds: media.filter { !removedMediaIds.contains($0.id) }
                .map { (kind: $0.feedMediaType, durationMs: $0.durationMs) }
        )
    }

    private var reelIsChoosable: Bool {
        PostEditTypeChoice.reelIsChoosable(originalType: originalType,
                                           remainingQualifies: remainingQualifiesAsReel,
                                           removedAny: !removedMediaIds.isEmpty)
    }

    /// Toujours offert hors repost (#9178) — un repost miroite sa source.
    private var showTypePicker: Bool { !isRepost }

    private var originalLayout: MosaicLayoutMode {
        originalStoryEffects?.canvasV3?.resolvedLayout ?? ComposerMosaicChoice.fallback
    }
    private var offersLayout: Bool {
        PostEditTypeChoice.offersLayout(selectedType: selectedType, effects: originalStoryEffects,
                                        removedAny: !removedMediaIds.isEmpty)
    }
    private var layoutChanged: Bool { offersLayout && selectedLayout != originalLayout }

    private var contentChanged: Bool {
        trimmedContent != originalContent.trimmingCharacters(in: .whitespacesAndNewlines)
    }
    private var languageChanged: Bool { selectedLanguage != (originalLanguage ?? "") }
    private var typeChanged: Bool { showTypePicker && selectedType != normalizedOriginalType }
    private var mediaChanged: Bool { !removedMediaIds.isEmpty }
    private var locationChanged: Bool { locationEdit != nil }
    private var draftVisibility: String? {
        EditPostAudienceRule.draftVisibility(
            selected: selectedVisibility, original: originalVisibility, touched: audienceTouched
        )
    }
    private var draftAudience: [String] {
        EditPostAudienceRule.draftAudience(selected: selectedVisibility, ids: selectedAudience)
    }
    private var audienceChanged: Bool {
        audienceTouched && (draftVisibility != nil || draftAudience != originalVisibilityUserIds)
    }
    private var hasChanges: Bool {
        contentChanged || languageChanged || typeChanged || mediaChanged || locationChanged || audienceChanged
            || layoutChanged
    }

    /// Position telle qu'elle sera après sauvegarde : l'édition locale prime,
    /// sinon la position d'origine.
    private var displayedLocation: SharedPlace? {
        switch locationEdit {
        case .set(let place): return place
        case .remove: return nil
        case nil: return originalLocation
        }
    }

    private var remainingMediaCount: Int { media.count - removedMediaIds.count }

    private var isValid: Bool {
        guard trimmedContent.count <= Self.maxLength else { return false }
        // La garde ne mord que sur un choix ACTIF : un post déjà en ONLY dont
        // la liste n'a pas pu être hydratée ne doit pas interdire de corriger
        // son texte — rien ne partira sur l'audience dans ce cas.
        guard !audienceChanged
            || EditPostAudienceRule.isComplete(visibility: selectedVisibility, audienceCount: selectedAudience.count)
        else { return false }
        // A media-only post (no text) stays valid as long as media remains.
        return !trimmedContent.isEmpty || remainingMediaCount > 0
    }

    private var remainingChars: Int {
        max(0, Self.maxLength - draftContent.count)
    }

    private var selectedLanguageInfo: LanguageInfo? {
        LanguageData.allLanguages.first { $0.code == selectedLanguage }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                theme.backgroundPrimary.ignoresSafeArea()

                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    TextEditor(text: $draftContent)
                        .focused($isFocused)
                        .font(MeeshyFont.relative(MeeshyFont.headlineSize))
                        .foregroundStyle(theme.textPrimary)
                        .accessibilityLabel(String(localized: "feed.post.edit.body.a11y", defaultValue: "Contenu de la publication", bundle: .main))
                        .scrollContentBackground(.hidden)
                        .padding(MeeshySpacing.md)
                        .background(
                            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                                .fill(theme.inputBackground)
                                .overlay(
                                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                                        .stroke(theme.inputBorder, lineWidth: 1)
                                )
                        )
                        .padding(.horizontal, MeeshySpacing.lg)
                        .frame(maxHeight: .infinity)

                    mediaSection

                    locationSection

                    audienceSection

                    metadataSection

                    HStack {
                        Spacer()
                        Text("\(remainingChars)")
                            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                            .foregroundColor(remainingChars < 100 ? MeeshyColors.warning : theme.textMuted)
                            .accessibilityLabel(String(format: String(localized: "feed.post.edit.remaining.a11y", defaultValue: "%d caractères restants", bundle: .main), remainingChars))
                    }
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.bottom, MeeshySpacing.md)
                }
            }
            .navigationTitle(String(localized: "feed.post.edit.title", defaultValue: "Modifier le post", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) {
                        onDismiss()
                    }
                    .disabled(isSaving)
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button {
                        Task { await save() }
                    } label: {
                        if isSaving {
                            ProgressView()
                                .tint(MeeshyColors.indigo300)
                                .scaleEffect(0.85)
                        } else {
                            Text(String(localized: "feed.post.edit.publish", defaultValue: "Publier", bundle: .main))
                                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .semibold))
                        }
                    }
                    .disabled(!isValid || !hasChanges || isSaving)
                }
            }
            .sheet(item: $audiencePickerMode) { mode in
                AudienceUserPickerView(mode: mode, initialSelection: selectedAudience) { ids in
                    selectedAudience = ids
                    audienceTouched = true
                }
            }
            .sheet(isPresented: $showLanguagePicker) {
                ProfileLanguagePickerSheet(
                    title: String(localized: "feed.post.edit.language", defaultValue: "Langue du contenu", bundle: .main),
                    languages: LanguageData.allLanguages,
                    selectedCode: selectedLanguage,
                    allowClear: false,
                    onSelect: { code in
                        selectedLanguage = code
                        showLanguagePicker = false
                    }
                )
            }
        }
        .onAppear {
            draftContent = originalContent
            selectedLanguage = originalLanguage ?? ""
            selectedVisibility = originalVisibility.map(PostVisibility.init(served:)) ?? .public
            selectedAudience = originalVisibilityUserIds
            // Le type d'ORIGINE, exactement (#9178) : ouvrir n'est pas éditer,
            // et le serveur a déjà accepté ce réel. Seul un retrait qui
            // dé-qualifie la composition impose le post (`toggleRemove`).
            selectedType = PostEditTypeChoice.initialType(originalType: originalType)
            selectedLayout = originalLayout
        }
        .onAppear(after: .milliseconds(250)) { isFocused = true }
        .interactiveDismissDisabled(isSaving)
    }

    // MARK: - Audience

    /// Les SIX audiences du modèle, offertes ici comme au composer : une
    /// publication naît publique et son auteur la resserre — ou la rouvre — à
    /// tout moment. EXCEPT/ONLY ouvrent le même sélecteur de personnes que le
    /// composer story ; tant qu'il reste vide, `isValid` bloque « Publier ».
    @ViewBuilder
    private var audienceSection: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Menu {
                ForEach(PostVisibility.allCases) { mode in
                    Button {
                        selectedVisibility = mode
                        audienceTouched = true
                        if mode.requiresUserSelection {
                            isFocused = false
                            audiencePickerMode = mode
                        } else {
                            selectedAudience = []
                        }
                    } label: {
                        Label(mode.label, systemImage: mode.icon)
                    }
                }
            } label: {
                HStack(spacing: MeeshySpacing.smPlus) {
                    Image(systemName: selectedVisibility.icon)
                        .foregroundStyle(theme.textSecondary)
                        .accessibilityHidden(true)
                    Text(String(localized: "feed.post.edit.audience", defaultValue: "Audience", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize))
                        .foregroundStyle(theme.textPrimary)
                    Spacer()
                    Text(selectedVisibility.label)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                        .foregroundStyle(theme.textSecondary)
                    Image(systemName: "chevron.up.chevron.down")
                        .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .accessibilityHidden(true)
                }
                .padding(.vertical, MeeshySpacing.smPlus)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .background(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(theme.inputBackground))
            }
            .disabled(isSaving)

            Text(selectedVisibility.who)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                .foregroundStyle(theme.textMuted)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, MeeshySpacing.mdPlus)

            if selectedVisibility.requiresUserSelection {
                Button {
                    isFocused = false
                    audiencePickerMode = selectedVisibility
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        Image(systemName: "person.2.badge.gearshape")
                            .accessibilityHidden(true)
                        Text(
                            selectedAudience.isEmpty
                                ? String(localized: "feed.post.edit.audience.choose", defaultValue: "Choisir les personnes", bundle: .main)
                                : String(
                                    format: String(localized: "feed.post.edit.audience.count", defaultValue: "%d personne(s) sélectionnée(s)", bundle: .main),
                                    selectedAudience.count
                                )
                        )
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                        Spacer()
                    }
                    .foregroundColor(selectedAudience.isEmpty ? MeeshyColors.warning : theme.textSecondary)
                }
                .buttonStyle(.plain)
                .disabled(isSaving)
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    // MARK: - Language + type controls

    @ViewBuilder
    private var metadataSection: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            Button {
                isFocused = false
                showLanguagePicker = true
            } label: {
                HStack(spacing: MeeshySpacing.smPlus) {
                    Image(systemName: "globe")
                        .foregroundStyle(theme.textSecondary)
                        .accessibilityHidden(true)
                    Text(String(localized: "feed.post.edit.language", defaultValue: "Langue du contenu", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize))
                        .foregroundStyle(theme.textPrimary)
                    Spacer()
                    if let info = selectedLanguageInfo {
                        Text("\(info.flag) \(info.name)")
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                            .foregroundStyle(theme.textSecondary)
                    } else {
                        Text(String(localized: "feed.post.edit.language.auto", defaultValue: "Auto", bundle: .main))
                            .font(MeeshyFont.relative(MeeshyFont.bodySize))
                            .foregroundStyle(theme.textMuted)
                    }
                    Image(systemName: "chevron.forward")
                        .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .accessibilityHidden(true)
                }
                .padding(.vertical, MeeshySpacing.smPlus)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(theme.inputBackground)
                )
            }
            .buttonStyle(.plain)
            .disabled(isSaving)

            if showTypePicker { typePicker }

            if offersLayout { layoutPicker }
        }
        .padding(.horizontal, MeeshySpacing.lg)
    }

    /// **Les deux types, toujours peints** (#9178) — un réel refusé est GRISÉ
    /// avec sa raison, jamais absent (#4030).
    private var typePicker: some View {
        let verdicts = PostEditTypeChoice.verdicts(reelIsChoosable: reelIsChoosable)
        return VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(verdicts, id: \.format) { verdict in
                    let type = verdict.format == .reel ? "REEL" : "POST"
                    let choisi = selectedType == type
                    Button {
                        HapticFeedback.light()
                        selectedType = type
                    } label: {
                        Text(ComposerFormatCopy.label(verdict.format))
                            .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: choisi ? .semibold : .regular))
                            .foregroundStyle(choisi ? Color.white : theme.textPrimary)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(
                                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                                    .fill(choisi ? MeeshyColors.indigo500 : theme.inputBackground)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(!verdict.isChoosable || isSaving)
                    .opacity(verdict.isChoosable ? 1 : 0.45)
                    .accessibilityAddTraits(choisi ? .isSelected : [])
                    .accessibilityHint(Text(verdict.reason ?? ""))
                }
            }
            if let refus = verdicts.first(where: { !$0.isChoosable })?.reason {
                Text(refus)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(theme.textMuted)
            }
        }
    }

    /// L'agencement d'un post à plusieurs scènes — les mots et les glyphes de
    /// `ComposerMosaicChoice`, ceux de la création.
    private var layoutPicker: some View {
        Menu {
            Picker(ComposerMosaicChoice.sectionTitle, selection: $selectedLayout) {
                ForEach(ComposerMosaicChoice.ordered, id: \.self) { mode in
                    Label(ComposerMosaicChoice.label(mode), systemImage: ComposerMosaicChoice.symbol(mode))
                        .tag(mode)
                }
            }
        } label: {
            HStack(spacing: MeeshySpacing.smPlus) {
                Image(systemName: ComposerMosaicChoice.symbol(selectedLayout))
                    .foregroundStyle(theme.textSecondary)
                    .accessibilityHidden(true)
                Text(ComposerMosaicChoice.sectionTitle)
                    .font(MeeshyFont.relative(MeeshyFont.bodySize))
                    .foregroundStyle(theme.textPrimary)
                Spacer()
                Text(ComposerMosaicChoice.label(selectedLayout))
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .medium))
                    .foregroundStyle(theme.textSecondary)
                Image(systemName: "chevron.up.chevron.down")
                    .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .accessibilityHidden(true)
            }
            .padding(.vertical, MeeshySpacing.smPlus)
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .background(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus).fill(theme.inputBackground))
        }
        .disabled(isSaving)
    }

    // MARK: - Position

    /// Sticker de la position + « changer »/« retirer », ou bouton d'ajout
    /// quand le post n'en porte pas. Le tap du sticker ouvre le picker (en
    /// édition, « ouvrir la carte » serait un détour — on est là pour changer).
    @ViewBuilder
    private var locationSection: some View {
        HStack(spacing: MeeshySpacing.smPlus) {
            if let place = displayedLocation {
                FeedPostLocationSticker(place: place) {
                    showEditLocationPicker = true
                }
                Button {
                    HapticFeedback.light()
                    // Retirer une position ajoutée pendant CETTE édition =
                    // simple retour à l'état d'origine (clé absente du PATCH).
                    locationEdit = originalLocation == nil ? nil : .remove
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.body)
                        .foregroundStyle(theme.textMuted)
                }
                .disabled(isSaving)
                .accessibilityLabel(String(localized: "feed.post.edit.location.remove", defaultValue: "Retirer la position", bundle: .main))
            } else {
                Button {
                    HapticFeedback.light()
                    showEditLocationPicker = true
                } label: {
                    HStack(spacing: MeeshySpacing.xsPlus) {
                        Image(meeshySymbol: MeeshySymbol.pin)
                            .font(.footnote.weight(.semibold))
                        Text(String(localized: "feed.post.edit.location.add", defaultValue: "Ajouter une position", bundle: .main))
                            .font(.footnote.weight(.semibold))
                    }
                    .foregroundColor(MeeshyColors.indigo400)
                }
                .disabled(isSaving)
            }
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .sheet(isPresented: $showEditLocationPicker) {
            LocationPickerView(accentColor: MeeshyColors.brandPrimaryHex) { place in
                locationEdit = .set(place)
                showEditLocationPicker = false
            }
        }
    }

    // MARK: - Attached media

    @ViewBuilder
    private var mediaSection: some View {
        if !media.isEmpty {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: MeeshySpacing.smPlus) {
                    ForEach(media) { item in
                        mediaThumbnail(item)
                    }
                }
                .padding(.horizontal, MeeshySpacing.lg)
                .padding(.vertical, MeeshySpacing.xxs)
            }
        }
    }

    @ViewBuilder
    private func mediaThumbnail(_ item: EditablePostMedia) -> some View {
        let removed = removedMediaIds.contains(item.id)
        ZStack(alignment: .topTrailing) {
            Group {
                if let url = item.previewURL, item.kind == .image || item.kind == .video {
                    // CachedAsyncImage : la vignette d'un média distant existant
                    // réutilise le DiskCacheStore déjà peuplé par le feed (et
                    // gère aussi les URLs file:// des brouillons locaux).
                    CachedAsyncImage(url: url.absoluteString) {
                        mediaIcon(item.kind)
                    }
                    .scaledToFill()
                } else {
                    mediaIcon(item.kind)
                }
            }
            .frame(width: 64, height: 64)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.sm))
            .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.sm).stroke(theme.inputBorder, lineWidth: 1))
            .opacity(removed ? 0.35 : 1)
            // Sans label, la bande de vignettes se lit comme une série de boutons
            // « Retirer le média » identiques : VoiceOver n'annonce ni le TYPE du
            // média ni son état « retiré » (transmis par la seule opacité 0.35,
            // violation WCAG 1.4.1). On décrit chaque vignette comme UN élément
            // (kind + état) ; le bouton retirer/restaurer reste un frère atteignable.
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(mediaKindLabel(item.kind))
            .accessibilityValue(removed
                ? String(localized: "feed.post.edit.media.removed.a11y", defaultValue: "Retiré", bundle: .main)
                : "")

            Button {
                toggleRemove(item.id)
            } label: {
                // Glyphe de contrôle épinglé au coin d'une vignette 64×64 fixe :
                // gardé à taille fixe (doctrine — un glyphe dans un cadre rigide
                // crève sa frame s'il scale), mais doté d'un label VoiceOver
                // (auparavant absent) pour l'action retirer / restaurer.
                Image(systemName: removed ? "arrow.uturn.backward.circle.fill" : "xmark.circle.fill")
                    .font(.system(size: MeeshyIconSize.lg))
                    .foregroundStyle(removed ? MeeshyColors.indigo300 : Color.white)
                    .shadow(radius: 1)
            }
            .buttonStyle(.plain)
            .offset(x: 6, y: -6)
            .disabled(isSaving)
            .accessibilityLabel(removed
                ? String(localized: "feed.post.edit.media.restore.a11y", defaultValue: "Restaurer le média", bundle: .main)
                : String(localized: "feed.post.edit.media.remove.a11y", defaultValue: "Retirer le média", bundle: .main))
        }
    }

    @ViewBuilder
    private func mediaIcon(_ kind: EditablePostMedia.Kind) -> some View {
        ZStack {
            theme.inputBackground
            Image(systemName: mediaSymbol(kind))
                .font(.system(size: MeeshyIconSize.xxl))
                .foregroundStyle(theme.textMuted)
                .accessibilityHidden(true)
        }
    }

    private func mediaSymbol(_ kind: EditablePostMedia.Kind) -> String {
        switch kind {
        case .video: return "film"
        case .audio: return "music.note"
        case .image: return "photo"
        case .document: return "doc"
        }
    }

    /// Noms courts localisés du type de média, pour l'annonce VoiceOver de chaque
    /// vignette (les glyphes SF Symbols étant décoratifs / masqués).
    private func mediaKindLabel(_ kind: EditablePostMedia.Kind) -> String {
        switch kind {
        case .image: return String(localized: "feed.post.edit.media.kind.image", defaultValue: "Image", bundle: .main)
        case .video: return String(localized: "feed.post.edit.media.kind.video", defaultValue: "Vidéo", bundle: .main)
        case .audio: return String(localized: "feed.post.edit.media.kind.audio", defaultValue: "Audio", bundle: .main)
        case .document: return String(localized: "feed.post.edit.media.kind.document", defaultValue: "Document", bundle: .main)
        }
    }

    private func toggleRemove(_ id: String) {
        if removedMediaIds.contains(id) {
            removedMediaIds.remove(id)
            // Restaurer un média peut re-qualifier la composition : l'option
            // Réel réapparaît, mais on n'y rebascule PAS automatiquement —
            // repasser en REEL reste un choix explicite de l'auteur.
        } else {
            removedMediaIds.insert(id)
            // Règle produit 2026-08-02 : on PEUT retirer un média d'un REEL
            // tant que la composition reste qualifiante (video || audio ||
            // >= 2 images). Sinon le retrait est permis mais IMPOSE le passage
            // en POST — le gateway rejette (422) un REEL non qualifiant.
            selectedType = PostEditTypeChoice.selection(selectedType, reelIsChoosable: reelIsChoosable)
        }
    }

    private func save() async {
        guard isValid, !isSaving else { return }
        isSaving = true
        // La déclaration suit ce que l'écran a MONTRÉ, pas ce que le
        // brouillon porte : le sélecteur POST/RÉEL n'est pas peint sur un
        // repost (`showTypePicker`), et la bande de retrait n'existe pas sans
        // média (`mediaSection`). Sans médias rendus, un `removeMediaIds`
        // déclaré connu autoriserait un vidage que l'auteur n'a pas pu voir.
        var known = EditPostDraft.documentFields
        if !showTypePicker { known.remove(.type) }
        if media.isEmpty { known.remove(.removeMediaIds) }
        if layoutChanged { known.insert(.storyEffects) }
        let draft = EditPostDraft(
            content: trimmedContent,
            language: languageChanged ? selectedLanguage : nil,
            type: typeChanged ? selectedType : nil,
            removeMediaIds: Array(removedMediaIds),
            location: locationEdit,
            visibility: audienceChanged ? selectedVisibility.rawValue : nil,
            visibilityUserIds: audienceChanged ? draftAudience : nil,
            known: known,
            storyEffects: layoutChanged ? PostEditTypeChoice.effects(originalStoryEffects, layout: selectedLayout) : nil
        )
        await onSave(draft)
        isSaving = false
        onDismiss()
    }
}
