import SwiftUI
import Combine
import MeeshySDK

/// Sélecteur de son de la bibliothèque, en FEUILLE : la bibliothèque
/// (`SoundLibraryBrowser`) dans sa navigation, avec un titre et « Annuler ».
///
/// La bibliothèque elle-même ne vit plus ici (#23057) : la feuille de création
/// d'un son la pose SUR SA PAGE, sous « Créer un son », au lieu d'ouvrir cette
/// seconde feuille par-dessus. Ce contenant reste pour l'hôte qui n'a pas de
/// page où la poser ; les deux montent la MÊME vue, donc ils ne peuvent pas
/// diverger.
@MainActor
public struct SoundLibraryPicker: View {
    public enum Tab: Hashable { case mine, trending }

    private let service: SoundLibraryServiceProviding
    private let onPick: (APISound) -> Void
    private let onCancel: () -> Void

    public init(service: SoundLibraryServiceProviding = SoundLibraryService.shared,
                onPick: @escaping (APISound) -> Void,
                onCancel: @escaping () -> Void) {
        self.service = service
        self.onPick = onPick
        self.onCancel = onCancel
    }

    public var body: some View {
        NavigationStack {
            ScrollView(.vertical, showsIndicators: false) {
                SoundLibraryBrowser(service: service, onPick: onPick)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.top, MeeshySpacing.sm)
            }
            .navigationTitle(String(localized: "story.sound.library.title",
                                    defaultValue: "Choisir un son", bundle: .module))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button(String(localized: "story.composer.cancel",
                                  defaultValue: "Annuler", bundle: .module), action: onCancel)
                }
            }
        }
    }
}

/// **La bibliothèque de sons, posée DANS la page qui l'accueille** (#23057).
///
/// Deux vues, deux routes distinctes :
/// - **Mes sons** — les sons dont l'appelant est l'auteur. Il peut les nommer ;
///   sans titre, la ligne affiche la date d'envoi.
/// - **Tendances** — la liste publique, triée par usage côté serveur.
///
/// La recherche existe dans les deux. Côté « Tendances » elle part au serveur
/// (titre **ou** pseudo) ; côté « Mes sons » elle filtre localement — une
/// bibliothèque personnelle tient dans quelques pages, inutile d'ajouter un
/// balayage serveur pour ça.
///
/// ## Pourquoi pas une `List`
///
/// La vue se pose dans le DÉFILEMENT de son hôte (la page « Créer un son »),
/// et une `List` dans un `ScrollView` n'a pas de hauteur à elle. Les lignes
/// sont donc une pile paresseuse ; le retrait d'un son passe par l'appui long
/// (`contextMenu`, que VoiceOver expose en actions), le balayage étant un geste
/// de `List`.
///
/// ## L'en-tête
///
/// Sans accessoire, la vue n'a pas d'en-tête : son contenant la nomme déjà
/// (la feuille `SoundLibraryPicker` par son titre). Posée sur une page, elle
/// se nomme « Bibliothèque » et range à droite ce que l'hôte lui confie —
/// « Parcourir… » pour la page du son, qui reste ainsi joignable quelle que
/// soit la longueur de la liste.
@MainActor
public struct SoundLibraryBrowser<HeadingAccessory: View>: View {
    private let onPick: (APISound) -> Void
    private let showsHeading: Bool
    private let headingAccessory: HeadingAccessory

    @StateObject private var model: SoundLibraryPickerModel
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.composerFormatWording) private var formatWording
    @FocusState private var searchFocused: Bool
    @State private var renameDraft: String = ""
    /// Son dont on regarde la page. `nil` = aucune page ouverte.
    @State private var detailSound: APISound?
    /// Retrait demandé depuis la page du son : la confirmation attend que la
    /// feuille soit FERMÉE — présentée pendant sa fermeture, SwiftUI l'avalerait.
    @State private var pendingRemoval: APISound?

    public init(service: SoundLibraryServiceProviding = SoundLibraryService.shared,
                onPick: @escaping (APISound) -> Void,
                @ViewBuilder headingAccessory: () -> HeadingAccessory) {
        self.init(service: service, showsHeading: true, onPick: onPick,
                  headingAccessory: headingAccessory())
    }

    fileprivate init(service: SoundLibraryServiceProviding,
                     showsHeading: Bool,
                     onPick: @escaping (APISound) -> Void,
                     headingAccessory: HeadingAccessory) {
        self.onPick = onPick
        self.showsHeading = showsHeading
        self.headingAccessory = headingAccessory
        _model = StateObject(wrappedValue: SoundLibraryPickerModel(service: service))
    }

    public var body: some View {
        withEditDialogs(
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                if showsHeading { heading }
                picker
                searchField
                content
            }
        )
        .task { await model.loadIfNeeded() }
        // Sans ça, quitter la page pendant un aperçu laissait le son tourner
        // par-dessus le composer.
        .onDisappear { model.stopPreview() }
        .sheet(item: $detailSound, onDismiss: {
            if let sound = pendingRemoval {
                pendingRemoval = nil
                model.beginRemove(sound)
            }
        }) { sound in
            SoundDetailView(
                sound: sound,
                onUse: {
                    // Choisir depuis la page du son referme la page : y rester
                    // après avoir choisi laisserait croire que rien ne s'est passé.
                    detailSound = nil
                    onPick($0)
                },
                onClose: { detailSound = nil },
                // Seulement sur « Mes sons » : la page d'un son d'autrui
                // n'offre pas ce geste.
                onRemove: model.canRemove ? { sound in
                    pendingRemoval = sound
                    detailSound = nil
                } : nil
            )
        }
        .onReceive(model.$renaming.compactMap { $0 }) { sound in
            // Pré-remplir avec le titre courant : renommer, c'est corriger, pas
            // repartir de zéro.
            renameDraft = sound.title
        }
    }

    /// Le renommage et la confirmation du retrait, hors du corps pour qu'il
    /// tienne sur un écran.
    private func withEditDialogs<Content: View>(_ content: Content) -> some View {
        content
            .alert(String(localized: "story.sound.library.renameTitle",
                          defaultValue: "Nommer ce son", bundle: .module),
                   isPresented: Binding(get: { model.renaming != nil },
                                        set: { if !$0 { model.renaming = nil } })) {
                TextField(String(localized: "story.sound.library.renamePlaceholder",
                                 defaultValue: "Titre", bundle: .module),
                          text: $renameDraft)
                Button(String(localized: "story.sound.library.renameConfirm",
                              defaultValue: "Enregistrer", bundle: .module)) {
                    if let sound = model.renaming {
                        Task { await model.commitRename(sound, title: renameDraft) }
                    }
                }
                Button(String(localized: "story.composer.cancel",
                              defaultValue: "Annuler", bundle: .module), role: .cancel) {
                    model.renaming = nil
                }
            } message: {
                // Le titre est PUBLIC et porte le crédit : le dire évite le
                // surnom privé qu'on ne voulait pas publier.
                Text(String(localized: "story.sound.library.renameHint",
                            defaultValue: "Ce titre sera visible par tous ceux qui découvrent ce son. Laissez vide pour revenir au libellé par défaut.",
                            bundle: .module))
            }
            // #9848 — confirmation du retrait. Le message dit combien de
            // publications le jouent encore : elles continueront de le jouer.
            .confirmationDialog(
                String(localized: "story.sound.library.removeTitle",
                       defaultValue: "Retirer ce son de votre bibliothèque ?", bundle: .module),
                isPresented: Binding(get: { model.removing != nil },
                                     set: { if !$0 { model.removing = nil } }),
                titleVisibility: .visible,
                presenting: model.removing
            ) { sound in
                Button(String(localized: "story.sound.library.removeConfirm",
                              defaultValue: "Retirer", bundle: .module), role: .destructive) {
                    Task { await model.confirmRemove(sound) }
                }
                Button(String(localized: "story.composer.cancel",
                              defaultValue: "Annuler", bundle: .module), role: .cancel) {
                    model.removing = nil
                }
            } message: { sound in
                Text(SoundLibraryPickerModel.removalMessage(for: sound))
            }
    }

    private var heading: some View {
        HStack(alignment: .firstTextBaseline, spacing: MeeshySpacing.sm) {
            Text(String(localized: "story.voiceRecorder.fromLibrary",
                        defaultValue: "Bibliothèque", bundle: .module))
                .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                .accessibilityAddTraits(.isHeader)
            Spacer(minLength: MeeshySpacing.sm)
            headingAccessory
        }
    }

    private var picker: some View {
        Picker("", selection: $model.tab) {
            Text(String(localized: "story.sound.library.mine",
                        defaultValue: "Mes sons", bundle: .module)).tag(SoundLibraryPicker.Tab.mine)
            Text(String(localized: "story.sound.library.trending",
                        defaultValue: "Tendances", bundle: .module)).tag(SoundLibraryPicker.Tab.trending)
        }
        .pickerStyle(.segmented)
    }

    private var searchField: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField(String(localized: "story.sound.library.search",
                             defaultValue: "Rechercher un son ou un auteur", bundle: .module),
                      text: $model.query)
                .focused($searchFocused)
                .submitLabel(.search)
                .autocorrectionDisabled()
            if !model.query.isEmpty {
                Button { model.query = "" } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .accessibilityLabel(String(localized: "story.sound.library.clearSearch",
                                           defaultValue: "Effacer la recherche", bundle: .module))
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.smPlus, style: .continuous)
                .fill(colorScheme == .dark ? Color.white.opacity(MeeshyOpacity.subtle) : Color.black.opacity(MeeshyOpacity.faint))
        )
    }

    @ViewBuilder
    private var content: some View {
        if model.removalFailed {
            Label(String(localized: "story.sound.library.removeFailed",
                         defaultValue: "Le son n'a pas pu être retiré. Réessayez.", bundle: .module),
                  systemImage: "exclamationmark.triangle.fill")
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                .foregroundStyle(MeeshyColors.error)
        }
        if model.isLoading && model.sounds.isEmpty {
            ProgressView()
                .frame(maxWidth: .infinity)
                .padding(.vertical, MeeshySpacing.xxl)
        } else if model.sounds.isEmpty {
            emptyState
                .frame(maxWidth: .infinity)
                .padding(.vertical, MeeshySpacing.xxl)
        } else {
            LazyVStack(spacing: MeeshySpacing.smPlus) {
                ForEach(model.sounds) { sound in row(sound) }
                if model.canLoadMore {
                    ProgressView()
                        .frame(maxWidth: .infinity)
                        .task { await model.loadMore() }
                }
            }
        }
    }

    private func row(_ sound: APISound) -> some View {
        SoundLibraryRow(
            sound: sound,
            isPlaying: model.previewingId == sound.id,
            isPreparing: model.preparingId == sound.id,
            canRename: model.tab == .mine,
            onTogglePreview: { model.togglePreview(sound) },
            onRename: { model.beginRename(sound) },
            onPick: { model.stopPreview(); onPick(sound) },
            // Toucher le libellé ouvre la page du son. Le bouton « Utiliser »
            // reste distinct : découvrir et choisir sont deux intentions, les
            // confondre ferait publier par erreur en voulant regarder.
            onOpenDetail: { model.stopPreview(); detailSound = sound }
        )
        // #9848 — retirer un de SES sons : appui long, que VoiceOver expose en
        // actions. Il mène à la confirmation, jamais au retrait direct.
        .contextMenu {
            if model.canRemove {
                Button(role: .destructive) { model.beginRemove(sound) } label: {
                    Label(removeLabel, systemImage: "trash")
                }
            }
        }
    }

    private var removeLabel: String {
        String(localized: "story.sound.library.remove",
               defaultValue: "Retirer de ma bibliothèque", bundle: .module)
    }

    private var emptyState: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            Image(systemName: "waveform")
                .meeshyScaledFont(34, weight: .light)
                .foregroundStyle(.secondary)
            Text(model.emptyMessage(for: formatWording))
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.horizontal, MeeshySpacing.xxxl)
        }
    }
}

extension SoundLibraryBrowser where HeadingAccessory == EmptyView {
    /// La bibliothèque SANS en-tête — son contenant la nomme déjà.
    public init(service: SoundLibraryServiceProviding = SoundLibraryService.shared,
                onPick: @escaping (APISound) -> Void) {
        self.init(service: service, showsHeading: false, onPick: onPick,
                  headingAccessory: EmptyView())
    }
}

// MARK: - Ligne

@MainActor
struct SoundLibraryRow: View {
    let sound: APISound
    let isPlaying: Bool
    /// Téléchargement en cours avant lecture.
    let isPreparing: Bool
    let canRename: Bool
    let onTogglePreview: () -> Void
    let onRename: () -> Void
    let onPick: () -> Void
    /// Ouvre la page du son — ce qui a été publié avec lui.
    let onOpenDetail: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            cover
            // Le bloc texte ouvre la page du son. Bouton `.plain` et non un
            // `onTapGesture` : sans lui la zone n'est ni focalisable ni
            // annoncée comme actionnable par VoiceOver.
            Button(action: onOpenDetail) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(SoundLibraryPickerModel.displayTitle(for: sound))
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .lineLimit(1)
                    metadataLine
                    // Gris discret, et seulement dans « Mes sons » sur un son
                    // NOMMÉ : ailleurs la date est déjà le libellé principal.
                    if let date = SoundLibraryPickerModel.secondaryDate(for: sound, isMine: canRename) {
                        Text(date)
                            .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                            .foregroundStyle(.tertiary)
                            .lineLimit(1)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityHint(String(localized: "story.sound.detail.hint",
                                      defaultValue: "Voir les publications qui utilisent ce son",
                                      bundle: .module))
            Spacer(minLength: 8)
            if canRename {
                Button(action: onRename) {
                    Image(systemName: "pencil").meeshyScaledFont(MeeshyIconSize.xs, weight: .semibold)
                }
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
                .accessibilityLabel(String(localized: "story.sound.library.rename",
                                           defaultValue: "Renommer", bundle: .module))
            }
            Button(action: onPick) {
                Text(String(localized: "story.sound.library.use",
                            defaultValue: "Utiliser", bundle: .module))
                    .font(MeeshyFont.relative(13, weight: .semibold))
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.small)
        }
        .contentShape(Rectangle())
    }

    private var playButtonLabel: String {
        if isPreparing {
            return String(localized: "story.sound.library.preparing",
                          defaultValue: "Préparation…", bundle: .module)
        }
        return isPlaying
            ? String(localized: "story.sound.library.stop", defaultValue: "Arrêter", bundle: .module)
            : String(localized: "story.sound.library.play", defaultValue: "Écouter", bundle: .module)
    }

    /// Auteur, publications, lectures — la ligne qui rend une entrée sans titre
    /// identifiable.
    ///
    /// Le crédit s'affiche AUSSI sur ses propres sons : dans « Mes sons » c'est
    /// redondant, mais c'est ce qui rend les deux onglets lisibles de la même
    /// façon, et un son emprunté puis retrouvé chez soi garde son auteur visible.
    ///
    /// Chiffres en icône + nombre plutôt qu'en toutes lettres : c'est dense, ça
    /// ne déborde dans aucune des sept langues, et le libellé complet part en
    /// accessibilité — où il a sa place, contrairement à une ligne de liste.
    private var metadataLine: some View {
        HStack(spacing: MeeshySpacing.sm) {
            if let author = sound.authorLabel {
                Text(author).lineLimit(1).layoutPriority(1)
            }
            if sound.postCount > 0 {
                Label(sound.postCount.formatted(.number.notation(.compactName)),
                      systemImage: "rectangle.stack")
                    .labelStyle(.titleAndIcon)
            }
            if sound.playCount > 0 {
                Label(sound.playCount.formatted(.number.notation(.compactName)),
                      systemImage: "play.fill")
                    .labelStyle(.titleAndIcon)
            }
        }
        .font(.system(size: 12))
        .foregroundStyle(.secondary)
        .lineLimit(1)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilitySummary)
    }

    /// Ce que VoiceOver énonce à la place des icônes. Les pluriels sont portés
    /// par le catalogue — l'arabe en a six formes, aucune concaténation ne s'en
    /// sort.
    private var accessibilitySummary: String {
        var parts: [String] = []
        if let author = sound.authorLabel { parts.append(author) }
        if sound.postCount > 0 {
            parts.append(String(localized: "story.sound.library.postCount",
                                defaultValue: "\(sound.postCount) publications", bundle: .module))
        }
        if sound.playCount > 0 {
            parts.append(String(localized: "story.sound.library.playCount",
                                defaultValue: "\(sound.playCount) lectures", bundle: .module))
        }
        return parts.joined(separator: ", ")
    }

    /// Cercle porteur du bouton play/stop. Cascade : vignette du contenu →
    /// `thumbHash` → avatar de l'auteur. Jamais de cercle vide.
    private var cover: some View {
        ZStack {
            if sound.coverUrl != nil || sound.coverThumbHash != nil {
                CachedAsyncImage(url: sound.coverUrl,
                                 targetSize: CGSize(width: 48, height: 48),
                                 thumbHash: sound.coverThumbHash)
                    .frame(width: 48, height: 48)
                    .clipShape(Circle())
            } else if let uploader = sound.uploader {
                MeeshyAvatar(name: uploader.displayName ?? uploader.username,
                             context: .userListItem,
                             avatarURL: uploader.avatar)
                    .frame(width: 48, height: 48)
            } else {
                Circle()
                    .fill(colorScheme == .dark ? Color.white.opacity(MeeshyOpacity.light) : Color.black.opacity(MeeshyOpacity.subtle))
                    .frame(width: 48, height: 48)
            }

            Button(action: onTogglePreview) {
                ZStack {
                    Circle().fill(Color.black.opacity(0.42))
                    if isPreparing {
                        // Le son n'est pas encore sur le disque : on le
                        // télécharge avant de jouer. Montrer « stop » ici
                        // mentirait — il n'y a rien à arrêter.
                        ProgressView()
                            .progressViewStyle(.circular)
                            .tint(.white)
                    } else {
                        Image(systemName: isPlaying ? "stop.fill" : "play.fill")
                            .font(.system(size: MeeshyIconSize.sm, weight: .bold))
                            .foregroundStyle(.white)
                    }
                }
                .frame(width: 48, height: 48)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(playButtonLabel)
        }
        .frame(width: 48, height: 48)
    }
}
