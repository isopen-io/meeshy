import Foundation
import os
import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - StorySaveProgressMapper

/// Découpage de l'anneau affiché sur la ligne « Mes stories ».
///
/// Le bake MP4 occupe 0…90 %, l'écriture dans la photothèque les 10 %
/// restants. Sans ce découpage, l'anneau atteindrait 100 % à la fin du
/// bake — soit avant que la vidéo n'existe dans Photos — et l'utilisateur
/// croirait à tort que l'enregistrement est terminé.
enum StorySaveProgressMapper {

    /// Part de l'anneau attribuée au bake.
    static let bakeShare: Double = 0.9

    /// Mappe une fraction de bake `0…1` (bornée) sur `0…bakeShare`.
    static func bake(_ fraction: Double) -> Double {
        min(max(fraction, 0), 1) * bakeShare
    }
}

// MARK: - StoryRenderedShare

/// Le fichier d'une story rendue pour la feuille du système (#22722).
struct StoryRenderedShare: Identifiable, Equatable {
    let id = UUID()
    let storyId: String
    let url: URL
}

// MARK: - StoryPhotoSaveService

/// Sauvegardes de stories vers la photothèque actuellement en vol.
///
/// Singleton et NON `@StateObject` d'une vue : `MyStoriesView` est une sheet,
/// et sa fermeture détruirait un état de vue — le `Task` du bake garde
/// `[weak self]`, donc le résultat tardif partirait à la poubelle en silence.
/// L'anneau doit survivre à la fermeture de la sheet et à la navigation, donc
/// l'état vit ici. Même patron que `StoryPublishService.shared`.
///
/// Orchestration app-side (SDK purity) : le SDK bake, ce service décide de
/// l'enchaînement bake → Photos → toast et de ce qui s'affiche.
@MainActor
final class StoryPhotoSaveService: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}

    static let shared = StoryPhotoSaveService()

    /// `storyId → progression 0…1`. L'absence de clé signifie « aucune
    /// sauvegarde en vol pour cette story » : c'est ce que la ligne lit pour
    /// choisir entre le glyphe `⋯` et l'anneau.
    @Published private(set) var jobs: [String: Double] = [:]

    /// Stories dont l'écriture dans la photothèque a COMMENCÉ — donc plus
    /// annulables (voir `isCancellable(storyId:)`). `@Published` parce que
    /// c'est ce qui rend l'anneau non tappable sur les deux surfaces : sans
    /// republication, la ligne et le rail ne réévalueraient pas leur `.disabled`.
    @Published private(set) var uncancellableJobs: Set<String> = []

    private var tasks: [String: Task<Void, Never>] = [:]

    private let exporter: StoryVideoExportServiceProviding
    private let photoSaver: PhotoLibrarySaving
    private let toasts: FeedbackToastSurfacing
    private let preferredLanguages: @MainActor () -> [String]
    /// L'habillage se résout ICI et nulle part ailleurs (`StoryExportDressing`,
    /// #10536) : interlude, carte de fin, pseudo du filigrane. Borné dans le
    /// temps — voir `BoundedAsyncResolution.resolve(_:timeout:)`.
    private let dressings: StoryExportDressingResolver

    /// Tentative courante par story : incrémentée à chaque `save()` ET à
    /// chaque `cancel()` — c'est la SEULE source de vérité sur « quelle
    /// tentative est la bonne », jamais dérivée de `jobs`/`tasks`. Une
    /// tentative annulée continue de baker en tâche de fond (`AVAssetWriter`
    /// ignore `Task.isCancelled`) ; sans ce jeton intrinsèque, ses écritures
    /// post-suspension (progression, `jobs`/`tasks`) pourraient s'appliquer
    /// PENDANT ou APRÈS qu'une tentative relancée pour la même story soit en
    /// cours — voir `isCurrent(_:for:)`.
    private var generations: [String: Int] = [:]

    /// Met bout à bout les scènes rendues d'une publication à plusieurs scènes.
    private let concatenate: @MainActor ([URL], URL) async -> Bool

    /// **Le filigrane nomme l'AUTEUR de l'œuvre, jamais celui qui l'enregistre**
    /// (recette #9681): un réel de @demo-test-staging enregistré par
    /// @atabeth sortait signé « @atabeth ».
    private let watermark: @MainActor (String?) -> StoryExportWatermark?

    /// L'image tirée du MP4 d'une scène fixe et muette (#13871) — `StoryExportStill`.
    typealias StillFrame = @MainActor (URL) async -> URL?
    private let stillFrame: StillFrame

    init(
        exporter: StoryVideoExportServiceProviding? = nil,
        photoSaver: PhotoLibrarySaving = PhotoLibraryManagerAdapter(),
        toasts: FeedbackToastSurfacing? = nil,
        preferredLanguages: (@MainActor () -> [String])? = nil,
        introTimeout: Duration = BoundedAsyncResolution.defaultTimeout,
        intro: StoryExportDressingResolver.ViewerIntro? = nil,
        authorIntro: StoryExportDressingResolver.AuthorIntro? = nil,
        concatenate: (@MainActor ([URL], URL) async -> Bool)? = nil,
        watermark: (@MainActor (String?) -> StoryExportWatermark?)? = nil,
        stillFrame: StillFrame? = nil
    ) {
        self.stillFrame = stillFrame ?? { @MainActor video in await StoryExportStill.frame(ofVideoAt: video) }
        // `StoryVideoExportService.shared` et `FeedbackToastManager.shared`
        // sont `@MainActor`-isolés : impossible en expression de valeur par
        // défaut, résolus ici.
        self.exporter = exporter ?? StoryVideoExportService.shared
        self.photoSaver = photoSaver
        self.toasts = toasts ?? FeedbackToastManager.shared
        self.preferredLanguages = preferredLanguages
            // Une copie sort comme la story se lit : l'original, sauf réglage contraire (#26318).
            ?? { ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .story) }
        self.dressings = StoryExportDressingResolver(viewerIntro: intro, authorIntro: authorIntro,
                                                     timeout: introTimeout)
        self.watermark = watermark ?? { @MainActor handle in MeeshyExportWatermark.make(username: handle) }
        self.concatenate = concatenate ?? { @MainActor parts, output in
            await StoryExportSequence.concatenate(parts, to: output)
        }
    }

    // MARK: - Lecture

    /// Progression `0…1` de la sauvegarde en vol, `nil` si aucune.
    func progress(for storyId: String) -> Double? { jobs[storyId] }

    /// Vrai tant que taper l'anneau peut RÉELLEMENT annuler quelque chose.
    ///
    /// Faux dès que `PHPhotoLibrary.performChanges` a démarré : cette écriture
    /// n'est pas annulable. Auparavant l'anneau restait tappable pendant tout
    /// le palier à 90 %, et taper affichait « Export annulé » alors que la
    /// vidéo finissait quand même d'atterrir dans la photothèque — puis la
    /// garde `isCurrent` faisait retourner la méthode en silence, sans toast
    /// de succès. L'utilisateur croyait avoir annulé et se retrouvait avec un
    /// doublon invisible.
    ///
    /// Choix retenu : rendre l'annulation IMPOSSIBLE sur cette dernière étape
    /// plutôt que d'inventer un troisième message. On ne peut pas rendre vrai
    /// le mot « annulé » — l'écriture est irréversible — et un message honnête
    /// (« trop tard pour annuler ») décrirait un état sur lequel l'utilisateur
    /// n'a de toute façon aucune prise. Le contrat « taper l'anneau annule »
    /// reste tenu sur TOUT le bake, c'est-à-dire sur `0…bakeShare` (90 %) de
    /// l'anneau, là où passe l'essentiel du temps.
    func isCancellable(storyId: String) -> Bool {
        jobs[storyId] != nil && !uncancellableJobs.contains(storyId)
    }

    // MARK: - Actions

    /// Bake la story en MP4 puis l'écrit dans la photothèque, en publiant la
    /// progression sur `jobs[story.id]`. Idempotent : un second appel pendant
    /// qu'un job tourne pour la même story est ignoré (le menu reste
    /// atteignable via le long-press pendant l'export).
    /// - Parameter author: l'AUTEUR de la story. Une story sort TOUJOURS avec
    ///   son prélude et sa carte de fin (#10536) ; l'interlude présente
    ///   l'auteur — jamais le lecteur qui enregistre la story d'un autre
    ///   (#9953) — et le filigrane le nomme. `nil` : l'utilisateur connecté est
    ///   l'auteur.
    func save(story: StoryItem, author: StoryExportAuthor?) {
        let languages = exportLanguages(of: story)
        bakeThenSave(jobKey: story.id,
                     slides: [story.toRenderableSlide(preferredLanguages: languages)],
                     languages: languages,
                     stickerMedia: story.media,
                     dressing: .forStory(of: author, viewer: .current))
    }

    /// SA propre story (« Mes stories », rail de l'auteur) : l'utilisateur
    /// connecté EST l'auteur — son pseudo au filigrane, son interlude devant.
    func save(story: StoryItem) {
        save(story: story, author: nil)
    }

    /// **UNE SCÈNE DE POST S'ENREGISTRE COMME UNE STORY** (#7052) — même bake,
    /// même anneau, même annulation, même nettoyage.
    ///
    /// Deux différences :
    ///
    /// - la slide est celle de la scène OUVERTE (`renderableSlide`), et non la
    ///   scène 0 que le porteur du post rendrait (#7043) ;
    /// - l'habillage `.signedWork` — pas d'interlude, mais la carte de fin de
    ///   l'AUTEUR du post, avatar, pseudo et signature sonore (décision porteur
    ///   (#22721, qui remplace l'œuvre seule de #7052).
    ///
    /// Un second chemin qui réimplémenterait le jeton de génération, la
    /// coupure d'avant-bake, `uncancellableJobs` ou le nettoyage du MP4
    /// périmé serait faux — et faux d'une façon qui ne se voit qu'en
    /// production. D'où le passage par le MÊME corps.
    func save(scene: GallerySceneItem) {
        let languages = preferredLanguages()
        bakeThenSave(jobKey: scene.id,
                     slides: [scene.renderableSlide(preferredLanguages: languages)],
                     languages: languages,
                     // Les images des stickers vivent sur le média du POST,
                     // que le porteur transporte (#4852) : sans cet index,
                     // Photos recevrait 🖼️ à leur place.
                     stickerMedia: scene.carrier.media,
                     dressing: .forWork(of: scene.author, viewer: .current))
    }

    /// **UN RÉEL (OU UN POST COMPOSÉ) S'ENREGISTRE COMME UNE STORY** (#9681) —
    /// même bake, même anneau, même annulation, clé de job = l'id du post.
    ///
    /// La scène rendue est celle que le lecteur de réels rejoue
    /// (`ReelSceneRouting.sceneDocument`, scène 0), son de fond compris ; sans
    /// document `canvasV3`, les effets de story du post tels quels. Comme une
    /// scène de post : pas d'interlude, la carte de fin de son auteur (#22721).
    func save(post: FeedPost) {
        let languages = preferredLanguages()
        bakeThenSave(jobKey: post.id,
                     slides: Self.renderableSlides(of: post, preferredLanguages: languages),
                     languages: languages,
                     stickerMedia: post.media,
                     dressing: .forWork(of: post.savedWorkAuthor, viewer: .current))
    }

    // MARK: - « Enregistrer » du menu de la story : la feuille du système (#22722)

    /// Le fichier rendu que la feuille du système doit présenter, `nil` sinon.
    /// Publié APRÈS la fin du rendu ; la visionneuse le présente aussitôt.
    @Published private(set) var renderedShare: StoryRenderedShare?

    /// Rend la story HABILLÉE — prélude et générique de fin (#10536, #22721) —
    /// dans la langue par défaut, sous le même anneau annulable que « Enregistrer
    /// dans Photos », puis publie le fichier pour la feuille du système : c'est
    /// l'activité choisie (Enregistrer la vidéo, Messages, AirDrop…) qui l'emporte.
    func renderForSharing(story: StoryItem, author: StoryExportAuthor?) {
        let languages = exportLanguages(of: story)
        runJob(jobKey: story.id,
               slides: [story.toRenderableSlide(preferredLanguages: languages)],
               languages: languages,
               stickerMedia: story.media,
               dressing: .forStory(of: author, viewer: .current)) { [weak self] work, _ in
            self?.handOff(work, storyId: story.id)
        }
    }

    /// La feuille du système s'est refermée : le fichier temporaire part.
    func finishSharing() {
        guard let shared = renderedShare else { return }
        renderedShare = nil
        exporter.cleanupExport(at: shared.url)
    }

    /// Le fichier est publié AVANT que le job ne se retire : qui observe `jobs`
    /// lit déjà la feuille à présenter.
    private func handOff(_ work: RenderedWork, storyId: String) {
        if let previous = renderedShare { exporter.cleanupExport(at: previous.url) }
        renderedShare = StoryRenderedShare(storyId: storyId, url: work.url)
        jobs[storyId] = 1
        finish(storyId: storyId)
    }

    // MARK: - Une scène fixe sort en image (#13871)

    /// Ce que la feuille de partage annonce AVANT le rendu : une image ou une vidéo.
    func exportsStill(story: StoryItem) -> Bool {
        StoryExportStill.isStill([story.toRenderableSlide(preferredLanguages: exportLanguages(of: story))])
    }

    func exportsStill(post: FeedPost) -> Bool {
        StoryExportStill.isStill(Self.renderableSlides(of: post, preferredLanguages: preferredLanguages()))
    }

    /// Ce que le rendu laisse : une vidéo, ou l'image d'une scène fixe et muette.
    private struct RenderedWork {
        let url: URL
        let isStill: Bool

        /// Une image entre dans Photos comme une PHOTO, une vidéo comme une vidéo.
        func save(with photos: PhotoLibrarySaving) async throws {
            if isStill {
                try await photos.saveImageFile(at: url, moveFile: true)
            } else {
                try await photos.saveVideo(at: url)
            }
        }

        var savedMessage: String {
            isStill
                ? String(localized: "story.mine.save.imageSuccess", defaultValue: "Image enregistrée dans Photos")
                : String(localized: "story.mine.save.success", defaultValue: "Vidéo enregistrée dans Photos")
        }
    }

    /// **Le seul aiguillage vidéo / image.** Une scène fixe et muette se rend en
    /// une seconde, sans prélude ni carte de fin — une image ne se déroule pas —,
    /// filigrane compris ; son image est tirée du MP4, qui ne reste pas.
    private func render(slides: [StorySlide], languages: [String], stickerMedia: [FeedMedia],
                        plan: StoryExportDressingPlan,
                        onProgress: ((Double) -> Void)? = nil) async -> RenderedWork? {
        guard StoryExportStill.isStill(slides), let slide = slides.first else {
            return await bake(slides: slides, languages: languages, stickerMedia: stickerMedia,
                              plan: plan, onProgress: onProgress).map { RenderedWork(url: $0, isStill: false) }
        }
        let still = StoryExportDressingPlan(intro: nil, outro: nil, appendsBrandOutro: false,
                                            watermarkHandle: plan.watermarkHandle)
        guard let video = await bake(slides: [StoryExportStill.pinned(slide)], languages: languages,
                                     stickerMedia: stickerMedia, plan: still, onProgress: onProgress) else { return nil }
        let image = await stillFrame(video)
        exporter.cleanupExport(at: video)
        return image.map { RenderedWork(url: $0, isStill: true) }
    }

    /// **Le MP4 de la scène d'un post, rendu À LA DEMANDE pour la feuille de partage**
    /// (#9682) — le même rendu que `save(post:)`, sans anneau ni Photos : c'est
    /// l'activité choisie (Enregistrer la vidéo, Fichiers, AirDrop) qui l'emporte,
    /// carte de fin de l'auteur comprise (#22721). L'appelant possède le fichier
    /// temporaire et le jette après usage.
    func renderSceneFile(of post: FeedPost) async -> URL? {
        await renderPost(post, dressing: .forWork(of: post.savedWorkAuthor, viewer: .current))
    }

    // MARK: - La tête d'une carte Imager porte aussi le générique (#16393, #22721)

    /// Les rendus ci-dessous deviennent la vidéo de tête d'une carte Imager. Le
    /// porteur l'a tranché (#22721) : elle finit, comme toute vidéo qui
    /// sort, sur la carte de son auteur — sans interlude, la carte présentant
    /// déjà l'œuvre.
    func renderSceneFile(of scene: GallerySceneItem) async -> URL? {
        let languages = preferredLanguages()
        return await render(slides: [scene.renderableSlide(preferredLanguages: languages)],
                            languages: languages, stickerMedia: scene.carrier.media,
                            plan: await dressings.plan(for: .forWork(of: scene.author, viewer: .current)))?.url
    }

    func renderStoryWorkFile(of story: StoryItem, author: StoryExportAuthor?) async -> URL? {
        let languages = exportLanguages(of: story)
        return await render(slides: [story.toRenderableSlide(preferredLanguages: languages)],
                            languages: languages, stickerMedia: story.media,
                            plan: await dressings.plan(for: .forWork(of: author, viewer: .current)))?.url
    }

    /// Efface un fichier rendu ici, une fois lu (#22821).
    func discardRendered(_ file: URL) { exporter.cleanupExport(at: file) }

    private func renderPost(_ post: FeedPost, dressing: StoryExportDressing) async -> URL? {
        let languages = preferredLanguages()
        return await render(slides: Self.renderableSlides(of: post, preferredLanguages: languages),
                            languages: languages, stickerMedia: post.media,
                            plan: await dressings.plan(for: dressing))?.url
    }

    /// Le MP4 d'une story pour la feuille de partage (#9682) — le MÊME
    /// habillage que `save(story:author:)` : prélude d'identité et carte de fin
    /// (#10536). Ce chemin passait `intro: nil` : « Enregistrer la vidéo »,
    /// Fichiers et AirDrop sortaient une story sans prélude, comme un réel. La
    /// résolution d'identité reste bornée — la feuille n'attend pas un avatar
    /// qui ne revient pas.
    func renderStoryFile(of story: StoryItem, author: StoryExportAuthor?) async -> URL? {
        let languages = exportLanguages(of: story)
        return await render(slides: [story.toRenderableSlide(preferredLanguages: languages)],
                            languages: languages, stickerMedia: story.media,
                            plan: await dressings.plan(for: .forStory(of: author, viewer: .current)))?.url
    }

    /// **Le rendu d'une ou plusieurs slides en UN MP4** (#9681). Une slide : un
    /// seul passage du moteur, comme toujours. Plusieurs (un réel à N scènes) :
    /// chaque scène se rend à son tour — l'interlude sur la première, la carte de
    /// fin sur la dernière —, puis les morceaux s'enchaînent dans l'ordre du
    /// document, comme le lecteur les enchaîne (#6763). La progression couvre la
    /// suite entière ; une annulation arrête avant la scène suivante.
    private func bake(slides: [StorySlide], languages: [String], stickerMedia: [FeedMedia],
                      plan: StoryExportDressingPlan,
                      onProgress: ((Double) -> Void)? = nil) async -> URL? {
        let watermark = self.watermark(plan.watermarkHandle)
        var parts: [URL] = []
        for (index, slide) in slides.enumerated() {
            guard !Task.isCancelled else { break }
            let part = await exporter.prepareExport(
                slide: slide,
                languages: languages,
                watermark: watermark,
                intro: index == 0 ? plan.intro : nil,
                outro: index == slides.count - 1 ? plan.outro : nil,
                inputs: StoryExportInputs(stickerImageSources: StoryExporter.stickerImageSources(
                    for: slide.effects.stickerObjects, media: stickerMedia)),
                appendsBrandOutro: plan.appendsBrandOutro && index == slides.count - 1,
                onProgress: onProgress.map { report in
                    { fraction in report((Double(index) + fraction) / Double(slides.count)) }
                },
                onPhaseChange: nil
            )
            guard let part else { break }
            parts.append(part)
        }
        guard parts.count == slides.count, !slides.isEmpty else {
            parts.forEach(exporter.cleanupExport(at:))
            return nil
        }
        guard parts.count > 1 else { return parts.first }
        let output = FileManager.default.temporaryDirectory
            .appendingPathComponent("meeshy-scenes-\(UUID().uuidString).mp4")
        let joined = await concatenate(parts, output)
        parts.forEach(exporter.cleanupExport(at:))
        return joined ? output : nil
    }

    private func exportLanguages(of story: StoryItem) -> [String] {
        let available = StoryExportLanguageResolver.availableLanguages(story: story)
        let language = StoryExportLanguageResolver.defaultLanguage(available: available, preferred: preferredLanguages())
        return language.map { [$0] } ?? []
    }

    /// Une slide par scène du document, dans l'ordre ; sans document `canvasV3`,
    /// la seule slide des effets du post.
    static func renderableSlides(of post: FeedPost, preferredLanguages: [String]) -> [StorySlide] {
        let slide = { (effects: StoryEffects?) in
            StoryItem(id: post.id, content: post.content, media: post.media,
                      storyEffects: effects, createdAt: post.timestamp)
                .toRenderableSlide(preferredLanguages: preferredLanguages)
        }
        guard let document = ReelSceneRouting.sceneDocument(for: post) else { return [slide(post.storyEffects)] }
        return document.scenes.indices.map { slide(StoryEffects(rendering: document, sceneIndex: $0)) }
    }

    /// Le corps PARTAGÉ des entrées ci-dessus : bake, écriture Photos,
    /// anneau, annulation, nettoyage. Ce qui varie est passé en paramètre —
    /// dont l'HABILLAGE, que l'entrée déclare et que ce corps ne choisit pas ;
    /// tout le reste — et c'est l'essentiel — ne se duplique pas.
    private func bakeThenSave(jobKey storyId: String,
                              slides: [StorySlide],
                              languages: [String],
                              stickerMedia: [FeedMedia],
                              dressing: StoryExportDressing) {
        runJob(jobKey: storyId, slides: slides, languages: languages, stickerMedia: stickerMedia,
               dressing: dressing) { [weak self] work, generation in
            await self?.writeToPhotos(work, storyId: storyId, generation: generation)
        }
    }

    /// Le rendu sous l'anneau, puis `deliver` — appelé SEULEMENT pour la
    /// tentative encore courante, avec un fichier rendu.
    private func runJob(jobKey storyId: String,
                        slides: [StorySlide],
                        languages: [String],
                        stickerMedia: [FeedMedia],
                        dressing: StoryExportDressing,
                        deliver: @escaping @MainActor (RenderedWork, Int) async -> Void) {
        guard jobs[storyId] == nil else { return }

        // Nouvelle tentative pour cette story : voir la doc de `generations`.
        let generation = (generations[storyId] ?? 0) + 1
        generations[storyId] = generation

        jobs[storyId] = 0

        let task = Task { [weak self] in
            guard let self else { return }
            // Résolu DANS le Task (async), BORNÉ dans le temps : l'identité
            // (avatar / fond / mood) se charge depuis le cache, réseau si
            // absent — voir `StoryExportDressingResolver.plan(for:)`. Les
            // closures d'identité sont celles injectées à l'init, pas le
            // singleton — l'injection en test reste honorée.
            let plan = await self.dressings.plan(for: dressing)
            // Tentative déjà périmée AVANT même que le bake ne démarre : la
            // résolution d'identité court jusqu'à `introTimeout` (4 s), et un
            // toucher de l'anneau pendant ce temps ne doit pas laisser partir
            // un bake de 10 à 60 s. Garde ancrée sur le JETON DE GÉNÉRATION,
            // pas sur `Task.isCancelled` : fausse dès que la tentative est
            // périmée pour N'IMPORTE QUELLE raison (annulée OU relancée). Rien
            // à nettoyer : aucun MP4 n'existe encore, `cancel()` a posé son toast.
            guard self.isCurrent(generation, for: storyId) else { return }
            let work = await self.render(
                slides: slides,
                languages: languages,
                stickerMedia: stickerMedia,
                plan: plan,
                onProgress: { [weak self] fraction in
                    guard let self, self.isCurrent(generation, for: storyId) else { return }
                    self.jobs[storyId] = StorySaveProgressMapper.bake(fraction)
                }
            )

            // Tentative périmée : annulée OU remplacée pendant que CE bake
            // tournait (`AVAssetWriter` n'observe pas `Task.isCancelled`). On
            // nettoie le MP4 sans toucher à `jobs`/`tasks` — qui appartiennent
            // à la tentative courante — et sans second toast.
            guard self.isCurrent(generation, for: storyId) else {
                if let work { self.exporter.cleanupExport(at: work.url) }
                return
            }

            guard let work else {
                self.finish(storyId: storyId)
                self.toasts.showError(String(
                    localized: "story.mine.save.failed",
                    defaultValue: "L'export de la story a échoué. Réessayez."
                ))
                return
            }
            await deliver(work, generation)
        }
        tasks[storyId] = task
    }

    /// L'écriture dans la photothèque, dernière étape de « Enregistrer dans Photos ».
    private func writeToPhotos(_ work: RenderedWork, storyId: String, generation: Int) async {
        jobs[storyId] = StorySaveProgressMapper.bakeShare
        // Point de non-retour : `PHPhotoLibrary.performChanges` n'est pas
        // annulable — voir `isCancellable(storyId:)`. Posé AVANT le
        // `await`, sinon la fenêtre qu'on ferme resterait ouverte.
        uncancellableJobs.insert(storyId)

        let url = work.url
        do {
            try await work.save(with: photoSaver)
            // La tentative a pu être annulée-puis-relancée PENDANT l'écriture
            // Photos : le fichier temporaire est nettoyé dans tous les cas ;
            // `jobs`/`tasks` et le toast n'appartiennent qu'à la tentative courante.
            exporter.cleanupExport(at: url)
            guard isCurrent(generation, for: storyId) else { return }
            jobs[storyId] = 1
            finish(storyId: storyId)
            HapticFeedback.medium()
            toasts.showSuccess(work.savedMessage)
        } catch {
            Logger.stories.error(
                "story save to photos failed for \(storyId, privacy: .public): \(error.localizedDescription, privacy: .public)")
            exporter.cleanupExport(at: url)
            guard isCurrent(generation, for: storyId) else { return }
            finish(storyId: storyId)
            toasts.showError(String(
                localized: "story.mine.save.photosDenied",
                defaultValue: "Impossible d'enregistrer dans Photos. Vérifie l'autorisation Photos de Meeshy dans Réglages."
            ))
        }
    }

    /// Annule la sauvegarde en vol : la ligne retrouve son `⋯` immédiatement.
    /// Le MP4 déjà baké (s'il arrive après coup) est nettoyé par le `Task`.
    ///
    /// Sans effet une fois l'écriture photothèque commencée — voir
    /// `isCancellable(storyId:)`. Les deux surfaces désactivent alors leur
    /// anneau, donc ce chemin n'est atteignable que par une course (tap
    /// exactement au moment du basculement) : il retourne en silence plutôt
    /// que d'afficher « Export annulé » sur une écriture qui aboutira.
    func cancel(storyId: String) {
        guard isCancellable(storyId: storyId) else { return }
        tasks[storyId]?.cancel()
        // Avance la génération AVANT `finish` : c'est ce qui invalide
        // intrinsèquement et DÉFINITIVEMENT la tentative annulée — que
        // l'utilisateur relance ou non ensuite. `jobs[storyId]` seul ne
        // suffit pas comme marqueur (voir `isCurrent`) : n'importe quelle
        // tentative peut le repeupler via un `save()` relancé.
        generations[storyId] = (generations[storyId] ?? 0) + 1
        finish(storyId: storyId)
        toasts.showSuccess(String(
            localized: "story.mine.save.cancelled",
            defaultValue: "Export annulé"
        ))
    }

    // MARK: - Privé

    private func finish(storyId: String) {
        jobs[storyId] = nil
        tasks[storyId] = nil
        uncancellableJobs.remove(storyId)
    }

    /// Vrai si `generation` est toujours la tentative courante pour `storyId`.
    ///
    /// Comparaison **intrinsèque**, contre `generations[storyId]` UNIQUEMENT
    /// — jamais contre `jobs[storyId] != nil`. `jobs`/`tasks` sont un état
    /// PARTAGÉ que `finish(storyId:)` efface sans discernement ; une
    /// tentative périmée qui s'en servirait comme marqueur d'identité
    /// pourrait voir une tentative B, fraîchement relancée, repeupler
    /// `jobs[storyId]` et se faire passer — à tort — pour périmée dès que A
    /// appelle `finish` après elle (régression du round précédent : A
    /// ressort de `saveVideo` après le relancement de B, écrit
    /// `jobs[storyId] = 1` puis `finish()`, qui efface la RÉFÉRENCE DE B —
    /// B se croit alors périmé et jette son propre MP4 sans jamais écrire
    /// dans Photos, en silence).
    ///
    /// `generations[storyId]` n'est JAMAIS réinitialisé, seulement avancé —
    /// par `save()` (nouvelle tentative) ET par `cancel()` (invalide
    /// intrinsèquement et définitivement la tentative annulée, que
    /// l'utilisateur relance ou non ensuite). Le token qu'une tentative
    /// capture à son lancement ne peut donc plus jamais redevenir courant
    /// une fois dépassé, indépendamment de ce que d'autres tentatives font
    /// de `jobs`/`tasks` entre-temps.
    private func isCurrent(_ generation: Int, for storyId: String) -> Bool {
        generations[storyId] == generation
    }
}
