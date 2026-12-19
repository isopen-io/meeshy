import AVFoundation
import Foundation
import MeeshySDK
import MeeshyUI
import os

private extension Logger {
    nonisolated static let talkiePlayer = MeeshyLog.logger(.audioPlayback)
}

/// La voix d'un talkie, fragment par fragment (#16673). Chaque fragment AAC ADTS se décode EN MÉMOIRE par le décodeur
/// de sa prise de parole (`TalkieAdtsStreamDecoder`), qui garde son état d'un fragment à l'autre, et se planifie À LA
/// SUITE du précédent sur le nœud de sa prise de parole, derrière un court tampon de gigue. Le lecteur des vocaux lit
/// des fichiers entiers ; celui-ci joue dès le premier fragment.
///
/// - La sortie se prépare dès l'ANNONCE (`prepare`, #17094) : session et moteur sont prêts quand le premier fragment
///   arrive, au lieu de se lever devant lui. Rien n'enregistre : c'est la sortie seule.
/// - Sur la sortie intégrée, la voix sort sur le HAUT-PARLEUR ; avec des écouteurs, un casque ou des AirPods, sans
///   redirection (#17087, `TalkieOutputPlan`). Un changement de sortie en pleine prise de parole réapplique la règle.
/// - Chaque fragment décodé passe par le gain de SA voix, au réglage de réception (−16 / −1 dBFS), avant d'être planifié
///   (#20531, `TalkieVoiceProcessor`) : là où il est décodé, sur l'acteur principal, sans transformée de Fourier.
///   L'analyse se fait pendant que la voix SONNE, par un tap posé sur le nœud de la voix : chaque tampon du tap est
///   découpé en fenêtres de 1024 échantillons datées à l'horloge hôte, qui vont au registre sous l'expéditeur. Le tap date ce que le moteur REND : chaque fenêtre est reportée du retard de
///   sortie de la route (latence + tampon d'entrée-sortie, relu à chaque changement de sortie), pour que la bulle
///   suive ce qu'on ENTEND, Bluetooth compris.
/// - Ce qu'on écoutait se tait pendant la voix, puis reprend (#18820, `TalkieListeningHold`) : les lecteurs Meeshy se
///   mettent en pause, la musique d'une autre app s'interrompt (session sans mélange, `InterruptingVoiceSessionLaw`) ;
///   la voix finie, la session se rend en prévenant les autres apps et les lecteurs Meeshy reprennent. Quand rien ne
///   joue, la session est `.soloAmbient` : le bouton silencieux reste respecté.
/// - Pendant que mon micro est ouvert sur le haut-parleur ou l'écouteur de l'iPhone, les voix reçues se taisent — le
///   micro les renverrait — et leur spectre continue ; elles se réentendent quand il se ferme (#20579,
///   `TalkieMicSessionLaw.incomingAudible`). Avec des écouteurs, elles sonnent pendant qu'on parle.
/// - Pendant un appel, rien ne sort : la passerelle coupe déjà (`cut`), et la session reste à l'appel.
@MainActor
final class TalkieVoicePlayer: TalkieSink {

    /// PushToTalk (#17143) : iOS a activé lui-même la session audio pour une voix qui réveille l'app. Le lecteur ne la
    /// reconfigure ni ne la relâche : il joue dedans, puis le dit au canal (`onSystemSessionIdle`) une fois silencieux.
    static var systemActivatedSession = false
    static var onSystemSessionIdle: (() -> Void)?

    /// Le tampon de gigue avant le premier fragment : assez pour que le second arrive avant la fin du premier.
    private static let jitter: TimeInterval = 0.08

    private struct Voice {
        let node: AVAudioPlayerNode
        let decoder: TalkieAdtsStreamDecoder
        let format: AVAudioFormat
        /// Le gain et l'analyseur de cette voix ; `nil` quand l'expéditeur n'a pas été annoncé.
        let processor: TalkieVoiceProcessor?
        let fromUserId: String?
        var pending = 0
        /// Le tap d'analyse est posé sur le nœud : il se retire avant que le nœud ne se détache.
        var tapped = false
        /// Rien de plus n'arrivera : la file finit de sonner, puis se libère.
        var released = false
    }

    private let voicesMixer = AVAudioMixerNode()
    /// Monté à la première voix, jamais au lancement (#24180) : `TalkieCenter.shared` naît dans le `body` de
    /// `OverlayHost`, et brancher le graphe d'`AVAudioEngine` y coûtait ~10 ms de fil principal à chaque
    /// démarrage à froid (iPhone, build Release) pour un talkie que la plupart des sessions n'entendent pas.
    private lazy var engine: AVAudioEngine = {
        let engine = AVAudioEngine()
        engine.attach(voicesMixer)
        engine.connect(voicesMixer, to: engine.mainMixerNode, format: nil)
        return engine
    }()
    private var voices: [String: Voice] = [:]
    /// Les prises de parole annoncées dont aucun fragment n'a encore sonné : elles tiennent la sortie prête.
    private var announced: Set<String> = []
    /// L'expéditeur de chaque prise de parole annoncée, sous qui sa voix s'inscrit au registre.
    private var senders: [String: String] = [:]
    private var observers: [NSObjectProtocol] = []
    private let isInCall: () -> Bool
    private let stage: any TalkieVoiceStageProviding
    private let stageSubscription = UUID()
    /// Mon micro est ouvert : les voix reçues se taisent sur une sortie qu'il entend.
    private var micOpen = false

    nonisolated deinit {
        stage.unsubscribe(stageSubscription)
    }

    /// Ce qu'on écoutait, mis en pause pendant la voix et rendu à sa fin (#18820).
    private let listening: TalkieListeningHold

    init(
        isInCall: @escaping () -> Bool = { CallManager.isCallActiveFlag },
        listening: TalkieListeningHold = TalkieListeningHold(session: TalkieCoordinatorVoiceSession(), listening: MeeshyListeningPause()),
        stage: any TalkieVoiceStageProviding = TalkieVoiceStage.shared
    ) {
        self.isInCall = isInCall
        self.listening = listening
        self.stage = stage
        stage.subscribe(stageSubscription) { [weak self] cast in
            let open = TalkieMicSessionLaw.micOpen(cast.voices)
            Task { @MainActor in self?.micChanged(open: open) }
        }
    }

    func prepare(_ talkieId: String, fromUserId: String) {
        guard !isInCall() else { return }
        if isIdle { prepareOutput() }
        announced.insert(talkieId)
        senders[talkieId] = fromUserId
        _ = startEngineIfNeeded()
    }

    func play(_ talkieId: String, _ data: Data) {
        guard !isInCall() else { return }
        let startedAt = Date()
        let pristine = voices[talkieId] == nil
        let decoder = voices[talkieId]?.decoder ?? TalkieAdtsStreamDecoder()
        guard let buffer = decoder.pcm(data) else { return }
        let wasWarm = !isIdle && engine.isRunning
        if isIdle { prepareOutput() }
        guard startEngineIfNeeded() else { return }
        var voice = voices[talkieId] ?? attachVoice(format: buffer.format, decoder: decoder, fromUserId: senders[talkieId])
        guard !voice.released, Self.mayPlay(buffer.format, on: voice.format) else { return }
        if pristine, let fromUserId = voice.fromUserId {
            stage.begin(userId: fromUserId, direction: .incoming, at: Date())
            voice.processor?.updateOutputDelay(Self.outputDelay())
            if let processor = voice.processor { voice.tapped = listen(to: voice.node, through: processor) }
        }
        voice.processor?.level(buffer)
        voice.pending += 1
        voices[talkieId] = voice
        announced.remove(talkieId)
        let finished: @Sendable (AVAudioPlayerNodeCompletionCallbackType) -> Void = { [weak self] _ in
            Task { @MainActor in self?.finished(talkieId) }
        }
        voice.node.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack, completionHandler: finished)
        if !voice.node.isPlaying {
            voice.node.play(at: AVAudioTime(hostTime: mach_absolute_time() + AVAudioTime.hostTime(forSeconds: Self.jitter)))
        }
        guard pristine else { return }
        let elapsed = Int((Date().timeIntervalSince(startedAt) * 1000).rounded())
        Logger.talkiePlayer.info("talkie · réception · premier fragment planifié en \(elapsed) ms, sortie \(wasWarm ? "prête" : "levée", privacy: .public)")
    }

    func silence(_ talkieId: String) {
        announced.remove(talkieId)
        senders.removeValue(forKey: talkieId)
        if let voice = voices.removeValue(forKey: talkieId) { detach(voice) }
        releaseOutputIfIdle()
    }

    func release(_ talkieId: String) {
        guard var voice = voices[talkieId] else {
            announced.remove(talkieId)
            senders.removeValue(forKey: talkieId)
            releaseOutputIfIdle()
            return
        }
        voice.released = true
        voices[talkieId] = voice
        if voice.pending == 0 { drain(talkieId) }
    }

    // MARK: - Voix

    private func attachVoice(format: AVAudioFormat, decoder: TalkieAdtsStreamDecoder, fromUserId: String?) -> Voice {
        let node = AVAudioPlayerNode()
        engine.attach(node)
        engine.connect(node, to: voicesMixer, format: format)
        let processor = fromUserId.map { TalkieVoiceProcessor(userId: $0, direction: .incoming, sampleRate: format.sampleRate, stage: stage) }
        return Voice(node: node, decoder: decoder, format: format, processor: processor, fromUserId: fromUserId)
    }

    /// Un nœud ne joue que le format auquel il est relié : un fragment qui change de format en pleine prise de parole
    /// lèverait une exception d'AVAudioPlayerNode — il est ignoré.
    nonisolated static func mayPlay(_ format: AVAudioFormat, on connected: AVAudioFormat) -> Bool {
        format == connected
    }

    private func finished(_ talkieId: String) {
        guard var voice = voices[talkieId] else { return }
        voice.pending = max(0, voice.pending - 1)
        voices[talkieId] = voice
        if voice.released, voice.pending == 0 { drain(talkieId) }
    }

    private var isIdle: Bool { voices.isEmpty && announced.isEmpty }

    private func drain(_ talkieId: String) {
        senders.removeValue(forKey: talkieId)
        guard let voice = voices.removeValue(forKey: talkieId) else { return }
        detach(voice)
        releaseOutputIfIdle()
    }

    private func detach(_ voice: Voice) {
        voice.node.stop()
        if voice.tapped { voice.node.removeTap(onBus: 0) }
        engine.detach(voice.node)
        if let fromUserId = voice.fromUserId { stage.end(userId: fromUserId, direction: .incoming) }
    }

    /// Le tap du nœud d'une voix : il voit le son tel qu'il sort, après le gain, et l'analyse sur le fil de rendu.
    private func listen(to node: AVAudioPlayerNode, through processor: TalkieVoiceProcessor) -> Bool {
        let format = node.outputFormat(forBus: 0)
        guard AudioTapFormatReadiness.mayInstall(sampleRate: format.sampleRate, channelCount: format.channelCount) else { return false }
        let firstBuffer = OSAllocatedUnfairLock(initialState: true)
        let tap: @Sendable (AVAudioPCMBuffer, AVAudioTime) -> Void = { buffer, when in
            if firstBuffer.withLock({ first in defer { first = false }; return first }) {
                Logger.talkiePlayer.info("talkie · réception · tap de la voix, premier tampon \(buffer.frameLength) trames à \(Int(buffer.format.sampleRate)) Hz")
            }
            processor.publish(buffer, at: TalkieVoiceStage.seconds(of: when))
        }
        node.installTap(onBus: 0, bufferSize: 1024, format: format, block: tap)
        return true
    }

    // MARK: - Sortie

    private func prepareOutput() {
        listening.begin(systemSession: Self.systemActivatedSession)
        applyOutputPlan()
        observeOutputChanges()
        applyDuplex()
    }

    private func micChanged(open: Bool) {
        guard open != micOpen else { return }
        micOpen = open
        applyDuplex()
    }

    private func applyDuplex() {
        let outputs = AVAudioSession.sharedInstance().currentRoute.outputs.map(\.portType)
        voicesMixer.outputVolume = TalkieMicSessionLaw.incomingAudible(micOpen: micOpen, outputs: outputs) ? 1 : 0
    }

    private func applyOutputPlan() {
        let session = AVAudioSession.sharedInstance()
        let plan = TalkieOutputPlan.decide(outputs: session.currentRoute.outputs.map(\.portType))
        if plan.routesToSpeaker, session.category == .playAndRecord {
            try? session.overrideOutputAudioPort(.speaker)
        }
    }

    private func startEngineIfNeeded() -> Bool {
        guard !engine.isRunning else { return true }
        engine.prepare()
        return (try? engine.start()) != nil
    }

    private func observeOutputChanges() {
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        let reapply: @Sendable (Notification) -> Void = { [weak self] _ in
            Task { @MainActor in self?.outputChanged() }
        }
        observers = [
            center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: nil, using: reapply),
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil, using: reapply),
        ]
    }

    private func outputChanged() {
        guard !isIdle else { return }
        applyOutputPlan()
        applyDuplex()
        _ = startEngineIfNeeded()
        let delay = Self.outputDelay()
        voices.values.forEach { $0.processor?.updateOutputDelay(delay) }
    }

    /// Le retard de sortie de la route courante (latence + tampon d'entrée-sortie), lu sur l'acteur principal.
    private static func outputDelay() -> TimeInterval {
        let session = AVAudioSession.sharedInstance()
        return TalkieVoiceProcessor.outputDelay(outputLatency: session.outputLatency, ioBufferDuration: session.ioBufferDuration)
    }

    private func releaseOutputIfIdle() {
        guard isIdle, engine.isRunning || !observers.isEmpty else { return }
        engine.stop()
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        let systemSession = Self.systemActivatedSession
        listening.end(systemSession: systemSession)
        guard systemSession else { return }
        Self.onSystemSessionIdle?()
    }
}

/// La session de la voix, posée par le coordinateur de l'app (#18820).
@MainActor
final class TalkieCoordinatorVoiceSession: TalkieVoiceSessionProviding {
    nonisolated deinit {}

    func activateVoice() { MediaSessionCoordinator.shared.activateInterruptingVoicePlayback() }

    func releaseVoice() { MediaSessionCoordinator.shared.releaseInterruptingVoicePlayback() }
}

/// Les lecteurs Meeshy reçoivent le signal d'une interruption — ceux qui jouent se mettent en pause, et reprennent à sa
/// fin s'ils n'ont pas été mis en pause entre-temps (`InterruptionResumeLedger`) ; les lecteurs à timeline (story) et la
/// séance Ensemble suivent `PlaybackInterruption`. Un appel qui a pris la main garde l'interruption à son compte.
@MainActor
final class MeeshyListeningPause: MeeshyListeningProviding {
    nonisolated deinit {}

    func pauseListening() {
        PlaybackInterruption.shared.begin()
        MediaSessionCoordinator.shared.interruptMeeshyPlayback()
    }

    func resumeListening() {
        guard !CallManager.isCallActiveFlag else { return }
        MediaSessionCoordinator.shared.resumeMeeshyPlayback()
        PlaybackInterruption.shared.end()
    }
}

/// L'entrée que le décodeur réclame. Elle n'est pas `AVAudioConverterInputBlock` : sous Xcode 26 ce type est
/// `@Sendable`, et le décodeur d'une prise de parole lui fait capturer un curseur mutable.
typealias TalkieAacInputBlock = (AVAudioPacketCount, UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer?

/// Ce que le décodeur AAC → PCM sait faire : `AVAudioConverter`, ou une doublure qui en reproduit un comportement.
nonisolated protocol TalkieAacDecoding: AnyObject {
    func convert(to buffer: AVAudioBuffer, error: NSErrorPointer, withInputFrom block: @escaping TalkieAacInputBlock) -> AVAudioConverterOutputStatus
}

/// `AVAudioConverter` derrière le protocole : la signature importée de `convert(to:error:withInputFrom:)` change de
/// forme d'un SDK à l'autre (bloc `@escaping @Sendable` sous Xcode 26, non sous Xcode 27), une conformance directe ne
/// compile donc que sous l'un des deux. L'entrée passe au SDK sous `Locked`, qui la rend acceptable là où il exige un
/// bloc `@Sendable` ; le convertisseur l'appelle de façon synchrone pendant `convert`.
nonisolated final class TalkieSystemAacDecoder: TalkieAacDecoding {
    private let converter: AVAudioConverter

    init?(from input: AVAudioFormat, to output: AVAudioFormat) {
        guard let converter = AVAudioConverter(from: input, to: output) else { return nil }
        self.converter = converter
    }

    func convert(to buffer: AVAudioBuffer, error: NSErrorPointer, withInputFrom block: @escaping TalkieAacInputBlock) -> AVAudioConverterOutputStatus {
        let input = Locked(uncheckedState: block)
        return converter.convert(to: buffer, error: error) { count, status in input.mutateUnchecked { $0(count, status) } }
    }
}

/// Le décodeur d'UNE prise de parole (#17094) : les trames ADTS de chaque fragment entrent, en mémoire, dans un même
/// convertisseur AAC → PCM qui garde son état d'un fragment à l'autre. Un fragment décodé seul repartait d'un décodeur
/// vierge — un creux à chaque jointure — et passait par un fichier temporaire.
///
/// Les paquets entrent UN par demande, et la conversion se répète jusqu'à ce qu'ils soient tous sortis (#17255) : sur
/// iPhone réel, un talkie de six fragments d'une seconde rendait une copie de 128 ms — un paquet de 1024 échantillons
/// par fragment —, le décodeur s'arrêtant après un paquet là où celui du simulateur décode tout le tampon fourni.
nonisolated final class TalkieAdtsStreamDecoder {
    typealias ConverterFactory = (_ input: AVAudioFormat, _ output: AVAudioFormat) -> TalkieAacDecoding?

    private struct Stream {
        let converter: TalkieAacDecoding
        let input: AVAudioFormat
        let output: AVAudioFormat
        let layout: TalkieAdtsLayout
    }

    private static let framesPerPacket: AVAudioFrameCount = 1024
    private let makeConverter: ConverterFactory
    private var stream: Stream?

    init(makeConverter: @escaping ConverterFactory = TalkieAdtsStreamDecoder.systemConverter) {
        self.makeConverter = makeConverter
    }

    nonisolated deinit {}

    static func systemConverter(_ input: AVAudioFormat, _ output: AVAudioFormat) -> TalkieAacDecoding? {
        TalkieSystemAacDecoder(from: input, to: output)
    }

    func pcm(_ data: Data) -> AVAudioPCMBuffer? {
        let frames = TalkieAdtsFrame.split(data)
        guard let layout = frames.first?.layout, let stream = stream(for: layout) else { return nil }
        let packets = frames.filter { $0.layout == layout }.compactMap { Self.compressed([$0.payload], format: stream.input) }
        let capacity = Self.framesPerPacket * AVAudioFrameCount(packets.count)
        guard !packets.isEmpty, let out = AVAudioPCMBuffer(pcmFormat: stream.output, frameCapacity: capacity) else { return nil }
        var next = 0
        while out.frameLength < capacity {
            guard let chunk = AVAudioPCMBuffer(pcmFormat: stream.output, frameCapacity: capacity - out.frameLength) else { break }
            var error: NSError?
            let status = stream.converter.convert(to: chunk, error: &error) { _, inputStatus in
                guard next < packets.count else {
                    inputStatus.pointee = .noDataNow
                    return nil
                }
                defer { next += 1 }
                inputStatus.pointee = .haveData
                return packets[next]
            }
            guard error == nil else { return nil }
            Self.append(chunk, to: out)
            guard status == .haveData, chunk.frameLength > 0 else { break }
        }
        return out.frameLength > 0 ? out : nil
    }

    private static func append(_ chunk: AVAudioPCMBuffer, to out: AVAudioPCMBuffer) {
        guard let source = chunk.floatChannelData, let target = out.floatChannelData else { return }
        let count = Int(min(chunk.frameLength, out.frameCapacity - out.frameLength))
        (0..<Int(out.format.channelCount)).forEach { channel in
            target[channel].advanced(by: Int(out.frameLength)).update(from: source[channel], count: count)
        }
        out.frameLength += AVAudioFrameCount(count)
    }

    private func stream(for layout: TalkieAdtsLayout) -> Stream? {
        if let stream, stream.layout == layout { return stream }
        var description = AudioStreamBasicDescription(
            mSampleRate: layout.sampleRate,
            mFormatID: kAudioFormatMPEG4AAC,
            mFormatFlags: UInt32(MPEG4ObjectID.AAC_LC.rawValue),
            mBytesPerPacket: 0,
            mFramesPerPacket: Self.framesPerPacket,
            mBytesPerFrame: 0,
            mChannelsPerFrame: UInt32(layout.channels),
            mBitsPerChannel: 0,
            mReserved: 0
        )
        guard let input = AVAudioFormat(streamDescription: &description),
              let output = AVAudioFormat(standardFormatWithSampleRate: layout.sampleRate, channels: AVAudioChannelCount(layout.channels)),
              let converter = makeConverter(input, output) else { return nil }
        let fresh = Stream(converter: converter, input: input, output: output, layout: layout)
        stream = fresh
        return fresh
    }

    private static func compressed(_ packets: [Data], format: AVAudioFormat) -> AVAudioCompressedBuffer? {
        guard let largest = packets.map(\.count).max(), largest > 0 else { return nil }
        let buffer = AVAudioCompressedBuffer(format: format, packetCapacity: AVAudioPacketCount(packets.count), maximumPacketSize: largest)
        guard let descriptions = buffer.packetDescriptions else { return nil }
        var offset = 0
        for (index, packet) in packets.enumerated() {
            packet.withUnsafeBytes { bytes in
                guard let base = bytes.baseAddress else { return }
                buffer.data.advanced(by: offset).copyMemory(from: base, byteCount: packet.count)
            }
            descriptions[index] = AudioStreamPacketDescription(mStartOffset: Int64(offset), mVariableFramesInPacket: 0, mDataByteSize: UInt32(packet.count))
            offset += packet.count
        }
        buffer.packetCount = AVAudioPacketCount(packets.count)
        buffer.byteLength = UInt32(offset)
        return buffer
    }
}

/// Ce qu'un en-tête ADTS dit de son flux : sa fréquence et ses canaux.
nonisolated struct TalkieAdtsLayout: Equatable, Sendable {
    let sampleRate: Double
    let channels: Int
}

/// Une trame ADTS lue dans un fragment : son flux et sa charge AAC, en-tête retiré.
nonisolated struct TalkieAdtsFrame: Sendable {
    private static let sampleRates: [Double] = [
        96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350,
    ]

    let layout: TalkieAdtsLayout
    let payload: Data

    /// Les trames bout à bout d'un fragment ; la lecture s'arrête à la première trame illisible ou tronquée.
    static func split(_ data: Data) -> [TalkieAdtsFrame] {
        let bytes = [UInt8](data)
        var frames: [TalkieAdtsFrame] = []
        var offset = 0
        while let frame = read(bytes, at: offset) {
            frames.append(frame.frame)
            offset += frame.length
        }
        return frames
    }

    private static func read(_ bytes: [UInt8], at offset: Int) -> (frame: TalkieAdtsFrame, length: Int)? {
        guard offset + 7 <= bytes.count, bytes[offset] == 0xFF, bytes[offset + 1] & 0xF0 == 0xF0 else { return nil }
        let headerLength = bytes[offset + 1] & 0x01 == 1 ? 7 : 9
        let rateIndex = Int((bytes[offset + 2] >> 2) & 0x0F)
        let channels = Int((bytes[offset + 2] & 0x01) << 2 | bytes[offset + 3] >> 6)
        let length = Int(bytes[offset + 3] & 0x03) << 11 | Int(bytes[offset + 4]) << 3 | Int(bytes[offset + 5] >> 5)
        guard rateIndex < sampleRates.count, channels > 0, length > headerLength, offset + length <= bytes.count else { return nil }
        let payload = Data(bytes[(offset + headerLength)..<(offset + length)])
        return (TalkieAdtsFrame(layout: TalkieAdtsLayout(sampleRate: sampleRates[rateIndex], channels: channels), payload: payload), length)
    }
}
