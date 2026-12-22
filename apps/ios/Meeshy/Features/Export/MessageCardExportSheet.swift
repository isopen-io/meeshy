import SwiftUI
import UIKit
import PhotosUI
import CoreText
import MeeshySDK
import MeeshyUI

/// Ce que la feuille d'export reçoit : la carte telle que le lecteur la lit,
/// les autres langues où elle existe, et qui signe le filigrane.
struct MessageCardExportRequest {
    /// La carte telle que le lecteur la lit — ses médias compris (#8692).
    let subject: MessageCardSubject
    /// Les langues dans lesquelles la réponse existe — l'original d'abord.
    let languages: [String]
    let subjectIn: (String) -> MessageCardSubject?
    /// Le pseudo de qui exporte — il signe le filigrane, anonymat ou pas.
    let handle: String?
    /// `nil` quand la conversation n'en a pas : l'option ne s'offre alors pas.
    let conversationTitle: String?
    let accentColor: String
    /// « Export rapide » : le format par défaut, enregistré dès que la carte est peinte.
    let quick: Bool
    /// Un commentaire de post (#9686) : les compositions offertes au-dessus de l'aperçu.
    var composition: MessageCardCommentComposition? = nil
    var lead: MessageCardLead? = nil
}

/// **« IMAGINE » — UN MESSAGE OU UN COMMENTAIRE DEVIENT UNE IMAGE, UN GIF OU
/// UNE VIDÉO** (#8692, ex « Exporter en image », #8667). Miroir natif de
/// `apps/web/src/routes/thread-export-sheet.tsx` : l'atelier ne crée aucun
/// contenu, il choisit comment MONTRER ce qui existe — le template, le format
/// de l'image, la disposition (« Frame »), les médias, les noms ou leur
/// anonymat — montre la carte telle qu'elle partira, puis l'enregistre.
///
/// L'aperçu EST le contrôle : chaque partie de la carte (en-tête, citation,
/// liaison, réponse, médias, fond) se touche, et le plateau ouvre l'onglet qui
/// la règle — un seul panneau à la fois, jamais toute la liste. Les 784
/// templates se parcourent dans une galerie peinte sur le message, qui se
/// cherche. Le plateau, les gestes de fin et les étiquettes sont en Liquid
/// Glass adaptatif : sur iOS 26 ils fondent dans le style du système, et
/// gardent une matière lisible jusqu'à iOS 16.
///
/// La peinture tourne HORS du MainActor : l'aperçu précédent reste affiché
/// pendant que le suivant se peint, jamais de saut ni d'écran vide. Les médias
/// se chargent derrière : la carte se peint d'abord avec leurs couleurs
/// d'attente, puis se repeint quand les pixels arrivent.
struct MessageCardExportSheet: View {
    let request: MessageCardExportRequest
    let onClose: () -> Void

    let store: MessageCardPreferenceStore = UserDefaultsMessageCardStore()

    @Environment(\.accessibilityReduceMotion) var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) var forcedReduceMotion
    @State var savedDefault: MessageCardFormat?
    @State var format: MessageCardFormat = .initial
    @State var usage: [MessageCardTemplateID: Int] = [:]
    @State var exportLanguage: String?
    @State var rendered: Rendered?
    @State var failed = false
    @State var busy = false
    @State var notice: String?
    @State var sharePayload: MessageCardSharePayload?
    @State var quickSent = false
    @State var loaded = false
    @State var tab: MessageCardExportTab = .styles
    @State var focus: MessageCardPartID?
    @State var touched = false
    @State var galleryOpen = false
    @State var thumbnails = MessageCardThumbnailStore()
    @State var loadedMedia: MessageCardLoadedMedia = .empty
    @State var mediaVersion = 0
    @State var mediaAttempt = 0
    @State var output: MessageCardOutput = .image
    /// L'utilisateur a choisi sa sortie : le départ en vidéo d'un texte long ne la reprend plus (#18806).
    @State var outputChosen = false
    @State var motionTask: Task<Void, Never>?
    @StateObject var motion = MessageCardMotionProgress()
    /// Où commence le passage exporté d'un son ou d'une vidéo, en secondes (#8979) — propre à ce message.
    @State var clipStart: Double = 0
    /// La part rendue d'un son ou d'une vidéo de plus d'une minute, depuis le début, tout par défaut (#14332).
    @State var clipQuarter: ImagerQuarter = .four
    /// Le pincement en cours sur une partie de l'aperçu (#8979).
    @State var pinch: MessageCardPinch?
    /// Le visuel que « une seule » et « en fond » montrent (#9235) — propre à ce contenu.
    @State var featuredMedia: String?
    /// La composition choisie d'un commentaire de post (#9686) — mode, post en tête, réponses cochées.
    @State var compositionMode: PostCommentCardMode?
    @State var showsPost = true
    @State var chosenReplies: Set<String> = []
    /// Le média du support choisi pour la tête (#11783) — `nil` : le premier visuel.
    @State var headMediaID: String?
    @State var lead: MessageCardSubjectMedia?
    @State var leadSettled = false
    /// Le fond choisi dans la photothèque (#18672) — propre à cet export, jamais enregistré.
    @State var chosenBackdrop: MessageCardChosenBackdrop?
    @State var backdropItem: PhotosPickerItem?
    @State var backdropLoading = false
    /// La vitesse de la vidéo qui fait défiler un message long (#18671).
    @State var scrollSpeed: MessageCardScrollSpeed = .standard
    /// Le cadrage choisi de chaque photo recadrée (#18805) — gardé jusqu'à l'export, propre à cet export.
    @State var framings: [String: MessageCardFraming] = [:]
    /// Le mode « Recadrer » : glisser et pincer cadrent la photo au lieu de régler l'échelle de sa partie.
    @State var cropping = false

    struct Rendered {
        let key: String
        let image: UIImage
        let png: Data
        let truncated: Bool
        let size: CGSize
        let regions: [MessageCardRegion]
        /// La coupe vient des médias — l'avis le dit (revue #8979).
        var crowdedByMedia = false
        /// L'échelle la plus grande que la carte laisse aux médias — le pincement s'y arrête.
        var mediaScaleLimit = MessageCardScales.range.upperBound
        /// La hauteur de la carte SANS PLAFOND et celle de son format (#18671).
        var scrollContent: Double = 0
        var viewport: Double = 0
        /// Les photos recadrées et leur cadre (#18805).
        var framedMedia: [MessageCardFramedMedia] = []
    }

    var accent: Color { Color(hex: request.accentColor) }

    var subject: MessageCardSubject {
        let base: MessageCardSubject
        if let composition = request.composition, let compositionMode,
           let composed = composition.subject(mode: compositionMode, showsPost: showsPost, chosen: chosenReplies, headMediaID: headMediaID) {
            base = composed
        } else {
            base = exportLanguage.flatMap(request.subjectIn) ?? request.subject
        }
        return lead.map(base.replacing(lead:)) ?? base
    }

    /// Le choix de composition, dans la clé de peinture : changer de mode repeint l'aperçu.
    var compositionKey: String {
        guard let compositionMode else { return "" }
        return "\(compositionMode.rawValue)|\(showsPost)|\(chosenReplies.sorted().joined(separator: ","))|\(headMediaID ?? "")"
    }

    /// Les médias tels qu'on les peint — chaque son avec l'onde et la durée de
    /// SA piste (celle que sert la langue d'export) dès qu'elle est lue.
    var currentMedia: [MessageCardMedia] {
        loadedMedia.media(of: subject.media, heroID: subject.heroID)
    }

    /// Le format tel que la carte le peint : avec le visuel choisi (#9235).
    func painting(_ format: MessageCardFormat) -> MessageCardFormat {
        var painted = format
        painted.disposition.featuredMediaID = featuredMedia
        painted.disposition.heroMediaID = subject.heroID
        return painted
    }

    /// Ce que la carte MONTRE — les sorties offertes, le plan animé et la vidéo
    /// décodée suivent ces médias, jamais ceux que la disposition cache (#9235).
    var paintedMedia: [MessageCardMedia] {
        painting(format).disposition.paintedMedia(of: currentMedia)
    }

    /// Ce qui peut bouger : les médias peints, et la vidéo choisie en fond (#18672).
    var movingMedia: [MessageCardMedia] {
        guard let chosenBackdrop, chosenBackdrop.isVideo else { return paintedMedia }
        return paintedMedia + [chosenBackdrop.media]
    }

    /// Les pixels de la carte : ceux des médias, et la première image du fond choisi.
    var paintedPictures: MessageCardPictures {
        loadedMedia.pictures.replacing(MessageCardBackdrop.mediaID, with: chosenBackdrop?.poster)
    }

    /// Le plan d'une carte animée : la durée choisie, à partir du passage choisi (#8979).
    var motionPlan: MessageCardMotionPlan? {
        MessageCardMotionPlan.of(output, media: movingMedia, length: format.disposition.clipLength,
                                 quarter: clipQuarter, start: clipStart)
    }

    /// Le texte dépasse son format à sa taille naturelle : il peut défiler (#18671).
    var textScrolls: Bool {
        guard let rendered else { return false }
        return rendered.scrollContent > rendered.viewport + 1
    }

    /// En vidéo comme en GIF, un message long DÉFILE (#18671, #18806) — sauf un son,
    /// que sa propre animation montre.
    var scrollPlan: MessageCardScrollPlan? {
        guard output != .image, !paintedMedia.contains(where: { $0.kind == .audio }), let rendered else { return nil }
        return MessageCardScrollPlan.of(contentHeight: rendered.scrollContent, viewportHeight: rendered.viewport,
                                        speed: scrollSpeed, output: output)
    }

    /// L'extrait que l'aperçu montre — celui que la vidéo emportera.
    private var clipKey: String {
        motionPlan.map { "\($0.start)+\($0.duration)" } ?? ""
    }

    /// Les pistes à lire — une langue d'export qui sert une autre piste en fait charger une autre.
    private var soundsKey: String {
        subject.media.filter { $0.media.kind == .audio }.map(\.fileURL).joined(separator: "|")
    }

    private var title: String? {
        guard let trimmed = request.conversationTitle?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else { return nil }
        return trimmed
    }

    var renderKey: String { "\(format.serialized)|\(featuredMedia ?? "")|\(exportLanguage ?? "")|\(mediaVersion)|\(clipKey)|\(compositionKey)|\(chosenBackdrop?.key ?? "")|\(MessageCardCropRule.key(framings))" }
    var ready: Bool { rendered?.key == renderKey }
    private var isDefault: Bool { savedDefault == format }

    private var tabs: [MessageCardExportTab] {
        MessageCardExportTab.offered(hasMedia: !subject.media.isEmpty, languageCount: request.languages.count,
                                     offersContent: request.composition?.showsBar == true)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: MeeshySpacing.md) {
                stage
                notices
                MeeshyGlassGroup(spacing: 12) {
                    VStack(spacing: MeeshySpacing.md) {
                        tray
                        outputPicker
                        actions
                    }
                }
            }
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.bottom, MeeshySpacing.md)
            .background(ambient)
            .navigationTitle(MessageCardExportText.text("export.card.title", "Imager"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { toolbar }
        }
        .tint(accent)
        .onAppear(perform: load)
        .onDisappear {
            motionTask?.cancel()
            discardLead()
            chosenBackdrop?.discard()
        }
        .task(id: backdropItem) { await loadBackdrop() }
        // Une sortie que la carte n'offre plus (une seule photo choisie après « GIF ») retombe sur l'image (#9235).
        .adaptiveOnChange(of: offeredOutputs) { _, offered in
            if !offered.contains(output) { output = .image }
        }
        // Un texte qui dépasse son format part en vidéo qui défile plutôt qu'en image tronquée (#18806).
        .adaptiveOnChange(of: textScrolls) { _, scrolls in
            output = MessageCardOutput.preferred(current: output, scrolls: scrolls, offered: offeredOutputs, userChose: outputChosen)
        }
        // Une autre composition, un autre fond choisi : le cadrage repart du centre (#18805).
        .adaptiveOnChange(of: compositionKey) { _, _ in framings = [:] }
        .adaptiveOnChange(of: chosenBackdrop?.key) { _, _ in framings[MessageCardBackdrop.mediaID] = nil }
        .task(id: "\(loaded)|\(mediaAttempt)") { await settleLead() }
        .task(id: "\(loaded)|\(leadSettled)|\(lead?.fileURL ?? "")|\(mediaAttempt)|\(soundsKey)|\(compositionKey)") { await loadMedia() }
        .task(id: "\(loaded)|\(leadSettled)|\(renderKey)") { await render() }
        .sheet(isPresented: $galleryOpen) {
            MessageCardExportGallery(
                usage: usage,
                selected: format.template,
                source: thumbSource,
                onPick: { id in
                    format.template = id
                    if let model = currentModel, !model.accepts(id.link) { format.model = nil }
                    galleryOpen = false
                },
                onClose: { galleryOpen = false }
            )
        }
        .sheet(item: $sharePayload) { payload in
            ShareSheet(activityItems: payload.activityItems) { completed in
                sharePayload = nil
                finish(completed ? .shared : .cancelled)
            }
        }
    }

    // MARK: - En-tête

    @ToolbarContentBuilder
    private var toolbar: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) {
            Button(MessageCardExportText.text("common.cancel", "Annuler")) {
                motionTask?.cancel()
                onClose()
            }
        }
        ToolbarItemGroup(placement: .primaryAction) {
            Button {
                var next = MessageCardTemplates.random()
                if let model = currentModel, !model.accepts(next.link) {
                    next = MessageCardTemplateID(palette: next.palette, typeface: next.typeface, link: model.link)
                }
                format.template = next
            } label: {
                Image(systemName: "shuffle")
            }
            .accessibilityLabel(MessageCardExportText.text("export.card.random", "Au hasard"))
            Button {
                MessageCardFormat.writeDefault(format, to: store)
                savedDefault = format
                FeedbackToastManager.shared.showSuccess(MessageCardExportText.text("export.announce.defaultSaved", "Format par défaut enregistré"))
            } label: {
                Image(systemName: isDefault ? "bookmark.fill" : "bookmark")
            }
            .disabled(isDefault)
            .accessibilityLabel(isDefault
                ? MessageCardExportText.text("export.card.default.current", "Format par défaut")
                : MessageCardExportText.text("export.card.default.save", "Utiliser comme format par défaut"))
        }
    }

    // MARK: - Aperçu

    /// « Réduire les animations », du système ou de l'app : une seule lecture.
    var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// Le fond de la feuille : la carte elle-même, floutée — la scène prend la couleur du style choisi.
    private var ambient: some View {
        ZStack {
            Color(uiColor: .systemBackground)
            if let image = rendered?.image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFill()
                    .blur(radius: 48)
                    .opacity(0.5)
                    .animation(MeeshyMotion.animation(named: .reveal, reduce: reduceMotion), value: rendered?.key)
            }
        }
        .ignoresSafeArea()
        .accessibilityHidden(true)
    }

    private var stage: some View {
        GeometryReader { proxy in
            ZStack {
                if let rendered {
                    card(rendered, in: proxy.size)
                } else if failed {
                    Text(MessageCardExportText.text("export.announce.failed", "Impossible de créer l’image"))
                        .font(.footnote)
                        .foregroundStyle(MeeshyColors.error)
                } else {
                    VStack(spacing: MeeshySpacing.sm) {
                        ProgressView()
                        Text(MessageCardExportText.text("export.card.rendering", "Préparation de l’image…"))
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .overlay(alignment: .bottom) { hint }
    }

    @ViewBuilder
    private var hint: some View {
        if !cropping, !touched, rendered != nil {
            Label(MessageCardExportText.text("export.card.hint.pinch", "Touchez pour régler, pincez pour redimensionner"), systemImage: "hand.tap")
                .font(.footnote.weight(.semibold))
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.sm)
                .meeshyGlass(in: Capsule())
                .padding(.bottom, MeeshySpacing.smPlus)
                .allowsHitTesting(false)
                .transition(.opacity)
        }
    }

    @ViewBuilder
    private var notices: some View {
        if let notice {
            Text(notice)
                .font(.footnote)
                .foregroundStyle(MeeshyColors.error)
        } else if let failure = MessageCardExportText.mediaFailure(count: loadedMedia.failures(of: subject.media, output: output).count) {
            mediaFailure(failure)
        } else if ready, let rendered, rendered.truncated, scrollPlan == nil {
            Text(rendered.crowdedByMedia
                 ? MessageCardExportText.text("export.card.truncated.media", "Les médias prennent la place : la fin du texte est coupée.")
                 : offeredOutputs.contains(.video) && textScrolls
                    ? MessageCardExportText.text("export.card.truncated.scroll", "Message long : choisissez Vidéo pour le faire défiler en entier.")
                    : MessageCardExportText.text("export.card.truncated", "Message long : la fin est coupée sur l’image."))
                .font(.footnote)
                .foregroundStyle(.secondary)
        }
    }

    // MARK: - Plateau

    private var tray: some View {
        MessageCardExportTray(
            tabs: tabs,
            tab: tab,
            focus: focus,
            format: $format,
            stylesRow: stylesRow,
            links: currentModel?.offeredLinks ?? MessageCardLinkID.allCases,
            hasQuote: subject.quoted != nil,
            hasTitle: title != nil,
            hasHandles: subject.hasHandles,
            media: currentMedia,
            featuredMedia: $featuredMedia,
            hasMediaAuthors: subject.hasMediaAuthors,
            output: output,
            plan: motionPlan,
            clipQuarter: $clipQuarter,
            languages: request.languages,
            exportLanguage: $exportLanguage,
            thumbs: thumbSource,
            onTab: openTab,
            onExcerptStart: { clipStart = $0 },
            contentPanel: contentPanel,
            backdropPanel: backdropPanel
        )
    }

    var backdropPanel: MessageCardBackdropPanel {
        let crop: (() -> Void)? = backdropCrops ? { beginCrop() } : nil
        return MessageCardBackdropPanel(
            chosen: chosenBackdrop,
            loading: backdropLoading,
            item: $backdropItem,
            onVeil: { chosenBackdrop?.veil = $0 },
            onRemove: {
                chosenBackdrop?.discard()
                chosenBackdrop = nil
                backdropItem = nil
            },
            onCrop: crop
        )
    }

    /// Le fond choisi est peint et se recadre : le panneau du fond l'offre aussi (#18810).
    private var backdropCrops: Bool {
        guard let rendered else { return false }
        let backdrops = rendered.framedMedia.filter(\.isBackdrop)
        return chosenBackdrop != nil && MessageCardCropRule.offers(framed: backdrops, pictured: Set(paintedPictures.images.keys))
    }

    /// Toucher une partie de la carte ouvre l'onglet qui la règle.
    func pick(_ part: MessageCardPartID) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            touched = true
            focus = part
            tab = MessageCardExportTab.of(part)
        }
    }

    /// Choisir un onglet à la main désigne la partie qu'il règle.
    private func openTab(_ next: MessageCardExportTab) {
        let painted = Set(rendered?.regions.map(\.part) ?? [])
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            tab = next
            switch next {
            case .palette: focus = .background
            case .link: focus = subject.quoted == nil ? nil : .link
            case .typeface: focus = focus == .quote || focus == .reply ? focus : .reply
            case .frame: focus = painted.contains(.header) ? .header : nil
            case .media: focus = painted.contains(.media) ? .media : (painted.contains(.transcript) ? .transcript : nil)
            case .content, .styles, .format, .details, .language: focus = nil
            }
        }
    }

    // MARK: - Vignettes

    var thumbSource: MessageCardThumbSource {
        var neutral = format
        neutral.template = MessageCardTemplates.defaultID
        let state = "\(neutral.serialized)|\(featuredMedia ?? "")|\(exportLanguage ?? "")|\(mediaVersion)|\(clipKey)|\(compositionKey)|\(chosenBackdrop?.key ?? "")|\(MessageCardCropRule.key(framings))"
        let format = format
        return MessageCardThumbSource(
            store: thumbnails,
            keyOf: { "\($0.rawValue)|\(state)" },
            inputOf: { id in
                var styled = format
                styled.template = id
                return input(for: styled)
            },
            pictures: paintedPictures
        )
    }

    /// La maquette du format — celle par défaut tant qu'aucune n'est choisie.
    var currentModel: MessageCardModel? {
        MessageCardModels.model(id: format.model ?? MessageCardModels.defaultID)
    }

    /// Les maquettes, chacune peinte sur le message (#18673).
    var stylesRow: MessageCardModelRow {
        let neutral = MessageCardModels.model(id: MessageCardModels.defaultID)?.applied(to: format) ?? format
        let state = "\(neutral.serialized)|\(featuredMedia ?? "")|\(exportLanguage ?? "")|\(mediaVersion)|\(clipKey)|\(compositionKey)|\(chosenBackdrop?.key ?? "")|\(MessageCardCropRule.key(framings))"
        let format = format
        return MessageCardModelRow(
            models: MessageCardModels.builtIn,
            selectedID: format.model ?? MessageCardModels.defaultID,
            source: MessageCardModelThumbSource(
                store: thumbnails,
                keyOf: { "model:\($0.id)|\(state)" },
                inputOf: { input(for: $0.applied(to: format)) },
                pictures: paintedPictures
            ),
            onPick: { model in
                self.format = model.applied(to: self.format)
            },
            onCombinations: { galleryOpen = true }
        )
    }

    /// La carte telle qu'elle partira — animée, sur l'extrait que la vidéo emportera (#8979).
    func input(for format: MessageCardFormat) -> MessageCardInput {
        var card = MessageCardInput.of(
            subject: subject,
            format: painting(format),
            handle: request.handle,
            conversationTitle: title,
            anonymousLabel: MessageCardExportText.text("export.card.anonymous", "Anonyme"),
            formatDate: { Self.dateFormatter.string(from: $0) },
            formatTime: { Self.timeFormatter.string(from: $0) },
            media: currentMedia
        ).clipped(to: motionPlan?.clip)
        card.backdrop = chosenBackdrop?.backdrop
        card.framings = framings
        return card
    }

    // MARK: - Chargement et peinture

    private func load() {
        guard !loaded else { return }
        loaded = true
        let stored = MessageCardFormat.readDefault(from: store)
        savedDefault = stored
        format = stored ?? .initial
        usage = MessageCardUsage.read(from: store)
        if request.composition?.showsBar == true { tab = .content }
        if let composition = request.composition, let first = composition.modes.first {
            compositionMode = first
            showsPost = first.showsPostByDefault
            chosenReplies = composition.initialChoice
        }
    }

    /// « Un média n'a pas pu se charger » + « Réessayer » (#8901) — jamais un cadre muet.
    private func mediaFailure(_ message: String) -> some View {
        HStack(spacing: 12) {
            Label(message, systemImage: "exclamationmark.triangle")
                .font(.footnote)
                .foregroundStyle(MeeshyColors.error)
            Button(MessageCardExportText.text("export.card.media.retry", "Réessayer")) {
                mediaAttempt += 1
            }
            .font(.footnote.weight(.semibold))
            .frame(minHeight: 44)
        }
        .accessibilityElement(children: .contain)
    }

    /// Les pixels et l'onde réelle des médias, chargés HORS du MainActor —
    /// la carte est déjà peinte avec leurs couleurs d'attente. Rejoué par
    /// « Réessayer » (`mediaAttempt`), et par une langue d'export qui sert une
    /// autre piste : seul ce qui manque se charge.
    private func loadMedia() async {
        let items = subject.media
        let wanted = loadedMedia.missing(items)
        guard loaded, leadSettled, !wanted.isEmpty else { return }
        let result = await Task.detached(priority: .userInitiated) {
            await MessageCardMediaLoader.load(wanted)
        }.value
        guard !Task.isCancelled else { return }
        loadedMedia = loadedMedia.merging(result, for: items)
        mediaVersion += 1
    }

    /// Les pixels des médias sont là, et aucun n'a échoué : la carte montre ce qui partira.
    private var mediaArePainted: Bool {
        subject.media.isEmpty || (mediaVersion > 0 && loadedMedia.failed.isEmpty)
    }

    private func settleLead() async {
        guard loaded, lead == nil else { return }
        guard let pending = request.lead else {
            leadSettled = true
            return
        }
        let file = await pending.render()
        guard !Task.isCancelled else {
            if let file { Self.discard(file) }
            return
        }
        lead = file.map { pending.media(rendered: $0) }
        leadSettled = true
    }

    /// Le fond choisi se charge hors du MainActor ; l'ancien fichier part quand le nouveau arrive.
    private func loadBackdrop() async {
        guard let item = backdropItem else { return }
        backdropLoading = true
        let veil = chosenBackdrop?.veil ?? MessageCardBackdrop.defaultVeil
        let chosen = await Task(priority: .userInitiated) { @concurrent in await MessageCardBackdropLoader.load(item, veil: veil) }.value
        backdropLoading = false
        guard !Task.isCancelled else {
            chosen?.discard()
            return
        }
        guard let chosen else {
            notice = MessageCardExportText.text("export.card.backdrop.failed", "Impossible d’utiliser ce fond")
            return
        }
        chosenBackdrop?.discard()
        notice = nil
        chosenBackdrop = chosen
    }

    private func discardLead() {
        guard let file = lead.flatMap({ URL(string: $0.fileURL) }) else { return }
        Self.discard(file)
    }

    private static func discard(_ file: URL) {
        guard file.isFileURL else { return }
        try? FileManager.default.removeItem(at: file)
    }

    private func render() async {
        guard loaded, leadSettled else { return }
        let key = renderKey
        failed = false
        let input = input(for: format)
        let pictures = paintedPictures
        let (card, tall) = await Task(priority: .userInitiated) { @concurrent in
            (MessageCardRenderer.render(input, pictures: pictures), MessageCardRenderer.scrollLayout(input))
        }.value
        guard !Task.isCancelled, key == renderKey else { return }
        guard let card, let image = UIImage(data: card.png) else {
            failed = true
            return
        }
        rendered = Rendered(
            key: key,
            image: image,
            png: card.png,
            truncated: card.truncated,
            size: CGSize(width: card.width, height: card.height),
            regions: card.regions,
            crowdedByMedia: card.crowdedByMedia,
            mediaScaleLimit: card.mediaScaleLimit,
            scrollContent: tall.height,
            viewport: tall.viewportHeight ?? tall.height,
            framedMedia: card.framedMedia
        )
        // L'export rapide attend les pixels des médias : il ne part jamais
        // avec leurs couleurs d'attente.
        // Un média en échec retient l'export rapide : l'atelier le dit et attend « Réessayer ».
        if request.quick && !quickSent && mediaArePainted {
            quickSent = true
            save()
        }
        #if DEBUG
        if mediaArePainted { VitrineRendu.shared.signaler(.imagine) }
        #endif
    }

    static let dateFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .long
        formatter.timeStyle = .none
        return formatter
    }()

    static let timeFormatter: DateFormatter = {
        let formatter = DateFormatter()
        formatter.dateStyle = .none
        formatter.timeStyle = .short
        return formatter
    }()
}

/// La progression d'une carte animée — écrite depuis l'encodeur, lue par le plateau.
final class MessageCardMotionProgress: ObservableObject {
    @Published var value: Double?
    /// Le bouton qui a lancé l'animation : seul lui porte l'avancement.
    @Published var destination: MessageCardExportSheet.Destination?

    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466) → double-free au démontage.
    // Garde : MainActorDeinitSourceGuardTests.
    nonisolated deinit {}
}
