package me.meeshy.sdk.e2ee.libsignal

import android.content.Context
import dagger.hilt.android.qualifiers.ApplicationContext
import java.io.File
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import me.meeshy.core.e2ee.attachment.E2eeAttachmentSecret
import me.meeshy.core.e2ee.content.E2eeContent
import me.meeshy.core.e2ee.content.E2eeSignal
import me.meeshy.core.e2ee.content.E2eeSignalAction
import me.meeshy.core.e2ee.device.E2eeDeviceRegistrar
import me.meeshy.core.e2ee.linking.E2eeOwnDeviceLinking
import me.meeshy.core.e2ee.linking.E2eeOwnDeviceStatus
import me.meeshy.core.e2ee.linking.E2eePairingCandidate
import me.meeshy.core.e2ee.linking.E2eePairingCode
import me.meeshy.core.e2ee.open.E2eeEnvelopeOpener
import me.meeshy.core.e2ee.open.E2eeOpenOutcome
import me.meeshy.core.e2ee.safety.E2eeSafetyNumbers
import me.meeshy.core.e2ee.seal.E2eeMessageSealer
import me.meeshy.core.e2ee.session.E2eeSessionCipher
import me.meeshy.core.e2ee.signal.E2eeDeletionIntent
import me.meeshy.core.e2ee.signal.E2eeDeletionIntents
import me.meeshy.core.e2ee.signal.E2eeSignalInbox
import me.meeshy.core.e2ee.store.E2eeEnrollmentRecords
import me.meeshy.core.e2ee.store.E2eeIdentityChange
import me.meeshy.core.e2ee.store.E2eeIdentityChanges
import me.meeshy.core.e2ee.store.E2eeKnownPeers
import me.meeshy.core.e2ee.store.E2eeLocalDevice
import me.meeshy.core.e2ee.store.E2eePlaintextEntry
import me.meeshy.core.e2ee.store.E2eePlaintextVault
import me.meeshy.core.e2ee.store.E2eeReceivedSignal
import me.meeshy.core.e2ee.store.isSameAccount
import me.meeshy.core.e2ee.vault.RecordSealer
import me.meeshy.core.e2ee.vault.RecordVault
import me.meeshy.core.e2ee.vault.SealedRecordBackend
import me.meeshy.core.e2ee.vault.TransactionalRecordVault
import me.meeshy.core.e2ee.wire.E2eeErrorCode
import me.meeshy.core.e2ee.wire.E2eePlatform
import me.meeshy.core.e2ee.wire.E2eeRemoteException
import me.meeshy.core.e2ee.wire.E2eeServedEnvelope
import me.meeshy.core.e2ee.wire.E2eeSignalReceipt
import me.meeshy.core.e2ee.wire.E2eeSignalRequest
import me.meeshy.core.e2ee.wire.LibsignalSendRequest
import me.meeshy.sdk.e2ee.piece.EndToEndPieceStore
import me.meeshy.sdk.model.ApiMessage
import me.meeshy.sdk.model.MessageEffects
import me.meeshy.sdk.model.e2ee.SafetyNumber
import me.meeshy.sdk.model.e2ee.SafetyNumberScan
import timber.log.Timber

/**
 * L'E2EE libsignal de l'app (#14591, miroir de `EndToEndMessagingRuntime`, iOS) vu par ses consommateurs : l'envoi d'une
 * conversation chiffrée, qui scelle pour chaque appareil de la directe, et le fil, qui lit le clair que CET appareil a
 * déchiffré ou envoyé. Le serveur ne voit jamais ce clair : il ne vit que dans le coffre scellé.
 *
 * Une installation se prépare une fois par compte (enrôlement ou relecture du stock de pré-clés), sous un verrou : deux
 * préparations concurrentes ne tirent jamais deux identités. Tout le travail cryptographique et disque se fait sur IO.
 * Journal : jamais de clair, de clé ni d'identifiant de message — des classes d'erreur et des compteurs.
 */
@Singleton
public class EndToEndMessagingRuntime @Inject internal constructor(
    @ApplicationContext private val context: Context,
    private val directory: RetrofitE2eeDirectoryClient,
    private val knownPeers: E2eeKnownPeers,
    private val pieces: EndToEndPieceStore,
) : EndToEndSignaling, EndToEndDeletionJournal {
    private class Ready(
        val device: E2eeLocalDevice,
        val sealer: E2eeMessageSealer,
        val opener: E2eeEnvelopeOpener,
        val linking: E2eeOwnDeviceLinking,
        val safetyNumbers: E2eeSafetyNumbers,
    )

    private val preparation = Mutex()
    @Volatile private var ready: Ready? = null

    @Volatile private var vaultOpened = false

    /** Un coffre verrouillé (#14634) lève ici ; la prochaine lecture réessaie, rien n'est effacé. */
    private val vault: RecordVault by lazy(LazyThreadSafetyMode.SYNCHRONIZED) { openVault().also { vaultOpened = true } }

    private val _opened = MutableSharedFlow<E2eeOpenOutcome>(extraBufferCapacity = 64)

    /** Chaque enveloppe ouverte, par la socket ou le rattrapage. */
    public val opened: SharedFlow<E2eeOpenOutcome> = _opened.asSharedFlow()

    private val _plaintextVersion = MutableStateFlow(0L)

    /** Avance à chaque clair rangé au coffre : le fil relit sa projection. */
    public val plaintextVersion: StateFlow<Long> = _plaintextVersion.asStateFlow()

    /** Un envoi chiffré à la fois, dans l'ordre des gestes (iOS `E2EESealingQueue`) : deux premiers envois n'ouvrent pas deux sessions. */
    private val sealing = Mutex()

    private val _identityVersion = MutableStateFlow(0L)

    /**
     * Avance dès qu'une clé de contact a PU changer (envoi, réception), a été lue (#18982) ou vient d'être comparée
     * (#24451) : l'alerte du fil et les numéros de sécurité se relisent.
     */
    internal val identityVersion: StateFlow<Long> = _identityVersion.asStateFlow()

    /** L'installation de ce compte, enrôlée une fois ; celle d'un autre compte est oubliée. */
    private suspend fun ready(userId: String): Ready = preparation.withLock {
        ready?.takeIf { isSameAccount(it.device.userId, userId) }?.let { return@withLock it }
        withContext(Dispatchers.IO) {
            val registrar = E2eeDeviceRegistrar(vault, directory, knownPeers, E2eePlatform.ANDROID, label = DEVICE_LABEL)
            val enrolled = registrar.ensureEnrolled(userId)
            val cipher = E2eeSessionCipher(enrolled.device.address, enrolled.identity, vault, knownPeers)
            Ready(
                enrolled.device,
                E2eeMessageSealer(enrolled.device, cipher, directory, vault) {
                    Timber.w("e2ee peer devices not settled: %s", it.javaClass.simpleName)
                },
                E2eeEnvelopeOpener(enrolled.device, cipher, directory, vault),
                E2eeOwnDeviceLinking(enrolled, cipher, directory, vault),
                E2eeSafetyNumbers(enrolled, vault),
            ).also { ready = it }
        }
    }

    /** Prépare l'installation (enrôlement, réapprovisionnement) sans rien envoyer : à l'ouverture de session. */
    public suspend fun prepare(userId: String): Boolean = runCatching { ready(userId) }
        .onFailure { Timber.w("e2ee device not prepared: %s", it.javaClass.simpleName) }
        .isSuccess

    /**
     * Scelle [content] pour les appareils de [peerUserId] et mes appareils approuvés, puis le remet par l'envoi
     * libsignal ; un 409 Sesame rechiffre. Les blobs des pièces voyagent par identifiant et [effects] (éphémère, vue unique,
     * flou) à côté du chiffré : le serveur les applique sans lire le contenu. Le message servi ne porte que le littéral `[Encrypted]`.
     */
    public suspend fun deliver(
        userId: String,
        conversationId: String,
        peerUserId: String,
        content: E2eeContent,
        replyToId: String?,
        effects: MessageEffects = MessageEffects(),
    ): ApiMessage {
        val device = ready(userId)
        return try {
            sealing.withLock {
                withContext(Dispatchers.IO) {
                    device.sealer.sealAndDeliver(content, peerUserId) { sealed ->
                        directory.send(
                            conversationId,
                            LibsignalSendRequest.of(
                                content.clientMessageId.orEmpty(), sealed, replyToId,
                                attachmentIds = content.attachments.orEmpty().flatMap { it.blobIds }, effects = effects,
                            ),
                        )
                    }
                }
            }
        } catch (unbound: E2eeRemoteException) {
            if (unbound.code == E2eeErrorCode.DEVICE_NOT_BOUND) forgetDevice(userId)
            throw unbound
        } finally {
            _identityVersion.update { it + 1 }
        }
    }

    /**
     * Range le clair d'un message que J'AI écrit : l'enveloppe ne revient pas à l'appareil émetteur. Le coffre LOCAL suffit
     * (#18975) : un appareil déjà enrôlé pour ce compte garde le texte hors ligne, sans relire l'annuaire ; la préparation
     * réseau n'est demandée qu'à un coffre qui ne sert pas encore ce compte, et l'envoi, lui, attend dans la file.
     */
    public suspend fun remember(userId: String, content: E2eeContent, messageIds: Collection<String>): Boolean = runCatching {
        withContext(Dispatchers.IO) { E2eePlaintextVault(vault, owner = userId).keepMine(userId, content, messageIds) { ready(userId) } }
        _plaintextVersion.update { it + 1 }
    }.onFailure { Timber.e("e2ee own plaintext not stored: %s", it.javaClass.simpleName) }.isSuccess

    /** Ce que cet appareil sait de ces messages, pour [userId] seulement (#13000). */
    public override suspend fun plaintexts(userId: String, messageIds: Collection<String>): Map<String, E2eePlaintextEntry> {
        if (messageIds.isEmpty()) return emptyMap()
        return withContext(Dispatchers.IO) {
            runCatching { E2eePlaintextVault(vault, owner = userId).entries(messageIds) }
                .onFailure { Timber.e("e2ee plaintexts unreadable: %s", it.javaClass.simpleName) }
                .getOrDefault(emptyMap())
        }
    }

    /**
     * Retire du coffre le clair de messages supprimés, échus ou vus une fois (#14633), pour [userId] seulement. Un appareil
     * qui n'a jamais ouvert de coffre n'a rien à retirer : aucun coffre n'est créé pour cela.
     */
    public suspend fun erase(userId: String, messageIds: Collection<String>): Boolean {
        if (messageIds.isEmpty() || !holdsVault()) return true
        return runCatching {
            withContext(Dispatchers.IO) {
                val plaintexts = E2eePlaintextVault(vault, owner = userId)
                val held = secretsOf(plaintexts.entries(messageIds).values)
                plaintexts.remove(messageIds)
                pieces.forget(held)
            }
            _plaintextVersion.update { it + 1 }
        }.onFailure { Timber.w("e2ee plaintexts not erased: %s", it.javaClass.simpleName) }.isSuccess
    }

    /**
     * Retire du coffre le clair de chaque message de [conversationId] composé jusqu'à [composedUpTo] (#14655) : une
     * conversation supprimée ne laisse rien, même des messages que le cache n'a jamais tenus.
     */
    public suspend fun eraseConversation(userId: String, conversationId: String, composedUpTo: Long): Boolean {
        if (!holdsVault()) return true
        return runCatching {
            withContext(Dispatchers.IO) {
                E2eePlaintextVault(vault, owner = userId).removeConversation(conversationId, composedUpTo)
                pieces.forgetAll()
            }
            _plaintextVersion.update { it + 1 }
        }.onFailure { Timber.w("e2ee conversation plaintexts not erased: %s", it.javaClass.simpleName) }.isSuccess
    }

    /** Les clés des pièces que ces clairs décrivent, affiches comprises : elles partent avec le message (#13047). */
    private fun secretsOf(entries: Collection<E2eePlaintextEntry>): List<E2eeAttachmentSecret> =
        entries.filterIsInstance<E2eePlaintextEntry.Readable>().flatMap { it.content.attachments.orEmpty() }
            .flatMap { listOfNotNull(it.secret, it.thumbnail?.secret) }

    private fun holdsVault(): Boolean = vaultOpened || File(File(context.noBackupFilesDir, VAULT_DIRECTORY), VAULT_KEY_FILE).isFile

    /**
     * Le clair d'UN message à envoyer (#18977, audit de #19077 P6) : un coffre qui ne s'ouvre pas LÈVE ici, pour que l'envoi
     * dise pourquoi — jamais confondu avec un clair absent.
     */
    public suspend fun plaintext(userId: String, messageId: String): E2eePlaintextEntry? =
        withContext(Dispatchers.IO) { E2eePlaintextVault(vault, owner = userId).entry(messageId) }

    public suspend fun receive(userId: String, envelope: E2eeServedEnvelope) {
        val device = runCatching { ready(userId) }.getOrElse { return }
        val outcome = withContext(Dispatchers.IO) { device.opener.receive(envelope) }
        publish(listOf(outcome))
    }

    public suspend fun catchUp(userId: String) {
        val device = runCatching { ready(userId) }.getOrElse {
            Timber.w("e2ee catch-up skipped: %s", it.javaClass.simpleName)
            return
        }
        val outcomes = runCatching { withContext(Dispatchers.IO) { device.opener.catchUp() } }
            .onFailure { Timber.w("e2ee catch-up failed: %s", it.javaClass.simpleName) }
            .getOrDefault(emptyList())
        publish(outcomes)
    }

    /**
     * Les événements d'identité de [peerUserId] (clé remplacée, appareil ajouté) que [userId] n'a pas encore lus ; aucun
     * coffre n'est créé pour le savoir.
     */
    internal suspend fun unreadIdentityChanges(userId: String, peerUserId: String): List<E2eeIdentityChange> {
        if (!holdsVault()) return emptyList()
        return withContext(Dispatchers.IO) {
            runCatching {
                vault.read { reader ->
                    if (E2eeEnrollmentRecords.load(reader)?.isMe(userId) != true) emptyList() else E2eeIdentityChanges.of(peerUserId, reader)
                }
            }
                .onFailure { Timber.e("e2ee identity changes unreadable: %s", it.javaClass.simpleName) }
                .getOrDefault(emptyList())
        }
    }

    /**
     * `true` tant qu'un événement d'identité de [peerUserId] n'est pas lu — ou qu'on ne peut pas le savoir (coffre absent,
     * illisible, ou d'un autre compte) : ce qui détruit un clair sur la parole de ce contact attend (#24341).
     */
    internal suspend fun identityUnsettled(userId: String, peerUserId: String): Boolean {
        if (!holdsVault()) return true
        return withContext(Dispatchers.IO) {
            runCatching {
                vault.read { reader ->
                    E2eeEnrollmentRecords.load(reader)?.isMe(userId) != true || E2eeIdentityChanges.of(peerUserId, reader).isNotEmpty()
                }
            }
                .onFailure { Timber.e("e2ee identity standing unreadable: %s", it.javaClass.simpleName) }
                .getOrDefault(true)
        }
    }

    internal suspend fun acknowledgeIdentityChanges(userId: String, peerUserId: String, ids: Set<String>) {
        runCatching {
            withContext(Dispatchers.IO) {
                vault.write { transaction ->
                    if (E2eeEnrollmentRecords.load(transaction)?.isMe(userId) == true) E2eeIdentityChanges.acknowledge(peerUserId, ids, transaction)
                }
            }
        }.onFailure { Timber.w("e2ee identity changes not acknowledged: %s", it.javaClass.simpleName) }
        _identityVersion.update { it + 1 }
    }

    /**
     * Les numéros de sécurité de [peerUserId] (#12520, #24451), un par appareil avec lequel ce téléphone a une session,
     * calculés sur les clés du COFFRE. `null` : on ne peut pas le savoir (aucun coffre, coffre illisible ou d'un autre
     * compte, installation pas prête). Aucun coffre n'est créé pour le savoir.
     */
    internal suspend fun safetyNumbers(userId: String, peerUserId: String): List<SafetyNumber>? {
        if (!holdsVault()) return null
        return runCatching {
            val device = ready(userId)
            withContext(Dispatchers.IO) { device.safetyNumbers.numbers(peerUserId) }
        }.onFailure { Timber.w("e2ee safety numbers unreadable: %s", it.javaClass.simpleName) }.getOrNull()
    }

    /**
     * Compare le texte d'un QR lu aux numéros de [peerUserId] ; une correspondance marque l'appareil vérifié AU COFFRE, et
     * rien ne part au serveur. `null` : rien n'a été comparé. Journal : jamais le texte lu, une clé ni un numéro.
     */
    internal suspend fun verifySafetyNumber(userId: String, peerUserId: String, qrPayload: String): SafetyNumberScan? {
        if (!holdsVault()) return null
        return runCatching {
            val device = ready(userId)
            withContext(Dispatchers.IO) { device.safetyNumbers.verify(qrPayload, peerUserId) }
        }.onFailure { Timber.w("e2ee safety number not compared: %s", it.javaClass.simpleName) }
            .getOrNull()
            .also { _identityVersion.update { it + 1 } }
    }

    internal suspend fun ownDevices(userId: String): List<E2eeOwnDeviceStatus> = linking(userId) { it.ownDevices() }

    internal suspend fun pairingCode(userId: String, deviceId: Int): E2eePairingCode = linking(userId) { it.pairingCode(deviceId) }

    internal suspend fun pairingCandidate(userId: String, qrPayload: String): E2eePairingCandidate? =
        linking(userId) { it.candidate(qrPayload) }

    /**
     * Épingle l'appareil confirmé, puis relit les enveloppes en attente : celles qu'il avait chiffrées avant d'être approuvé
     * ont été différées, pas perdues — elles s'ouvrent maintenant.
     */
    internal suspend fun approveOwnDevice(userId: String, candidate: E2eePairingCandidate) {
        linking(userId) { it.approve(candidate) }
        catchUp(userId)
    }

    internal suspend fun revokeOwnDevice(userId: String, deviceId: Int): Unit = linking(userId) { it.revoke(deviceId) }

    private suspend fun <T> linking(userId: String, action: suspend (E2eeOwnDeviceLinking) -> T): T {
        val device = ready(userId)
        return withContext(Dispatchers.IO) { action(device.linking) }
    }

    /**
     * Scelle [action] pour les appareils de [peerUserId] et mes appareils approuvés, par la route unique des signaux ; un 409
     * Sesame rechiffre. Tout geste réveille, sauf la frappe : un réveil réservé à un geste le désignerait à la passerelle.
     */
    override suspend fun send(userId: String, conversationId: String, peerUserId: String, action: E2eeSignalAction): E2eeSignalReceipt {
        val device = ready(userId)
        val signal = E2eeSignal(conversationId, System.currentTimeMillis(), authorUserId = null, authorDeviceId = null, action = action)
        return try {
            sealing.withLock {
                withContext(Dispatchers.IO) {
                    device.sealer.sealAndDeliver(signal, peerUserId) { sealed ->
                        directory.sendSignal(conversationId, E2eeSignalRequest.of(sealed, wake = action !is E2eeSignalAction.Typing))
                    }
                }
            }
        } catch (unbound: E2eeRemoteException) {
            if (unbound.code == E2eeErrorCode.DEVICE_NOT_BOUND) forgetDevice(userId)
            throw unbound
        } finally {
            _identityVersion.update { it + 1 }
        }
    }

    override suspend fun pending(userId: String): List<E2eeReceivedSignal> {
        if (!holdsVault()) return emptyList()
        return withContext(Dispatchers.IO) {
            runCatching { E2eeSignalInbox(vault, owner = userId).pending() }
                .onFailure { Timber.w("e2ee signals unreadable: %s", it.javaClass.simpleName) }
                .getOrDefault(emptyList())
        }
    }

    override suspend fun settle(userId: String, signalIds: Collection<String>) {
        if (signalIds.isEmpty()) return
        runCatching { withContext(Dispatchers.IO) { E2eeSignalInbox(vault, owner = userId).settle(signalIds, System.currentTimeMillis()) } }
            .onFailure { Timber.w("e2ee signals not settled: %s", it.javaClass.simpleName) }
    }

    override suspend fun eraseDeleted(userId: String, signal: E2eeReceivedSignal): Boolean {
        val erased = withContext(Dispatchers.IO) {
            val target = (signal.signal.action as? E2eeSignalAction.DeleteForEveryone)?.target
            val vaultOfMine = E2eePlaintextVault(vault, owner = userId)
            val held = target?.let { secretsOf(vaultOfMine.entries(listOf(it)).values) }.orEmpty()
            E2eeSignalInbox(vault, owner = userId).eraseDeleted(signal, System.currentTimeMillis()).also {
                if (target != null && vaultOfMine.entries(listOf(target)).values.none { entry -> entry is E2eePlaintextEntry.Readable }) pieces.forget(held)
            }
        }
        _plaintextVersion.update { it + 1 }
        return erased
    }

    override suspend fun rememberDeleted(userId: String, conversationId: String, messageId: String) {
        withContext(Dispatchers.IO) {
            val plaintexts = E2eePlaintextVault(vault, owner = userId)
            val held = secretsOf(plaintexts.entries(listOf(messageId)).values)
            plaintexts.save(E2eePlaintextEntry.DeletedForEveryone(conversationId), listOf(messageId))
            pieces.forget(held)
        }
        _plaintextVersion.update { it + 1 }
    }

    /** #24343 — les suppressions pour tous en cours ; rien si le coffre n'est pas celui de [userId]. */
    override suspend fun pendingDeletions(userId: String): List<E2eeDeletionIntent> {
        if (!holdsVault()) return emptyList()
        return withContext(Dispatchers.IO) {
            runCatching { E2eeDeletionIntents(vault, owner = userId).pending() }
                .onFailure { Timber.w("e2ee deletion intents unreadable: %s", it.javaClass.simpleName) }
                .getOrDefault(emptyList())
        }
    }

    override suspend fun rememberDeletion(userId: String, intent: E2eeDeletionIntent) {
        withContext(Dispatchers.IO) { E2eeDeletionIntents(vault, owner = userId).remember(intent) }
    }

    override suspend fun forgetDeletion(userId: String, messageId: String) {
        withContext(Dispatchers.IO) { E2eeDeletionIntents(vault, owner = userId).forget(messageId) }
    }

    /** À la fermeture de session : l'installation se relira à la prochaine. Le coffre reste (même compte, même historique). */
    public fun forget() {
        ready = null
    }

    private fun forgetDevice(userId: String) {
        if (ready?.device?.let { isSameAccount(it.userId, userId) } == true) ready = null
    }

    /** Le fil relit sa projection dès qu'un clair, une version future, une pierre tombale ou un signal a été rangé. */
    private fun publish(outcomes: List<E2eeOpenOutcome>) {
        if (outcomes.any { it.acknowledges }) _plaintextVersion.update { it + 1 }
        if (outcomes.isNotEmpty()) _identityVersion.update { it + 1 }
        outcomes.forEach { _opened.tryEmit(it) }
    }

    /**
     * Le coffre : la clé enveloppée par le Keystore, la base dédiée ([EndToEndVaultOpening] dit quand on efface). Jamais de
     * coffre en mémoire (#18977) : sans coffre durable, rien ne s'enrôle et rien ne s'acquitte.
     */
    private fun openVault(): RecordVault {
        val directory = File(context.noBackupFilesDir, VAULT_DIRECTORY)
        val database = File(directory, VAULT_DATABASE)
        return EndToEndVaultOpening.open(
            key = { KeystoreVaultKey(directory).open() },
            wipe = { context.deleteDatabase(database.absolutePath) },
            sealed = { key -> TransactionalRecordVault(SealedRecordBackend(SqliteRecordBackend(context, database), RecordSealer(key))) },
        )
    }

    private companion object {
        /** La plateforme, jamais le modèle ni le nom de l'appareil (iOS : « iPhone », « iPad », « Mac »). */
        const val DEVICE_LABEL = "Android"
        const val VAULT_DIRECTORY = "e2ee"
        const val VAULT_DATABASE = "vault.db"
        const val VAULT_KEY_FILE = "vault.key"
    }
}
