package me.meeshy.core.kernel.service

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import me.meeshy.core.kernel.kept.KernelKept
import me.meeshy.core.kernel.scenes.KernelSceneMediaProviding
import me.meeshy.core.kernel.scenes.SceneKind
import me.meeshy.core.kernel.scenes.SceneLibraryAbsent
import me.meeshy.core.kernel.scenes.SceneMedia
import me.meeshy.core.kernel.scenes.ScenePage
import me.meeshy.core.kernel.screen.KernelCodeKind

/** Les appels du Kernel dont l'orchestration de l'app a besoin ; ses témoins en injectent une doublure. */
public interface KernelServiceProviding {
    public suspend fun status(): KernelStatus
    public suspend fun setupStart(registrationRequest: String): KernelSetupStarted
    /** L'ouverture d'essai (#26067) : rien n'est posé ni compté. `null` : cette passerelle ne la connaît pas encore. */
    public suspend fun setupTrial(proposal: KernelSetupProposal, startLoginRequest: String): KernelCodeTrial?
    /** `recoveryKey` : la copie de la clé du dossier sous la clé maîtresse (#26902), la même à l'essai et à la fin. Absente, la passerelle efface l'ancienne. */
    public suspend fun codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String, startLoginRequest: String, session: String, recoveryKey: String? = null): KernelCodeTrial?
    /** `proof` : le code a ouvert une fois ; `null` face à une passerelle qui ne sait pas l'essayer. */
    public suspend fun setupFinish(proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?): KernelSessionGrant
    public suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted
    /** `position` : pour l'alerte, quand le propriétaire l'a accepté (#22777). `recover` : le dossier au code oublié dont ce code du Kernel demande la clé (#26902). */
    public suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition? = null, recover: String? = null): KernelSessionGrant
    public suspend fun unlockAbort(loginId: String, position: KernelAlertPosition? = null): KernelServiceError
    public suspend fun setAlertPosition(enabled: Boolean, session: String): KernelStatus
    public suspend fun lock(session: String)
    public suspend fun codeStart(target: String, registrationRequest: String, session: String): String
    /** `codeKind` : la forme du nouveau code du coffre (#22929) ; absente, la passerelle oublie l'ancienne. `null` pour un dossier. */
    public suspend fun codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind? = null, recoveryKey: String? = null): KernelStatus
    /** La copie d'un dossier qui n'en avait pas ; `wrappedKey` : la clé que cette ouverture a servie, telle qu'elle doit encore être. */
    public suspend fun keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String)
    public suspend fun createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String, cipherSize: Long, partCount: Int, session: String): KernelService.CreatedItem
    public suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String)
    public suspend fun commitItem(itemId: String, session: String)
    public suspend fun items(category: KernelCategory, cursor: String?, session: String): KernelService.ItemPage
    public suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray
    public suspend fun deleteItem(itemId: String, session: String)
    public suspend fun attempts(session: String): List<KernelAttemptRow>
    public suspend fun destroy(accountPassword: String)
}

/**
 * Les appels de `/me/kernel` et `/me/media-library`, sans décision produit — miroir de `KernelService.swift`. Un
 * refus devient un [KernelServiceError] typé, lu dans le corps servi, dans le même ordre qu'iOS.
 */
public class KernelService(
    private val transport: KernelTransport,
    private val openings: KernelOpenings = KernelOpenings(),
    private val account: () -> String? = { null },
    /** Une session du Kernel n'a pas pu être révoquée : elle s'éteindra seule. Ne reçoit que si la passerelle a répondu. */
    private val onUnrevoked: (gatewayAnswered: Boolean) -> Unit = {},
    private val now: () -> Long = System::currentTimeMillis,
    private val replayPause: suspend (Long) -> Unit = { delay(it) },
) : KernelServiceProviding, KernelKeptServiceProviding, KernelDepositServiceProviding, KernelDepositingServiceProviding, KernelSceneMediaProviding {

    /** L'élément que la passerelle tient pour ce `clientItemId` : le dépôt est IDEMPOTENT. */
    public data class CreatedItem(val id: String, val isCommitted: Boolean)

    public data class ItemPage(val items: List<KernelItemRow>, val nextCursor: String?)

    override suspend fun status(): KernelStatus = status(exchange("GET", KernelRoute.STATUS.path()))

    override suspend fun setupStart(registrationRequest: String): KernelSetupStarted =
        data(KernelSetupStarted.serializer(), send("POST", KernelRoute.SETUP_START.path(), json = obj("registrationRequest" to registrationRequest)))

    override suspend fun setupFinish(proposal: KernelSetupProposal, origin: String?, proof: KernelCodeProof?): KernelSessionGrant {
        val body = json.encodeToString(SetupFinishBody.serializer(), SetupFinishBody(proposal.registrationRecord, proposal.wrappedMasterKey, proposal.categories, origin, proposal.epoch, proof, proposal.codeKind))
        // Un coffre neuf n'a aucune session à refermer, mais la sienne compte : l'ouverture suivante ne la coupe pas.
        return openings.opening(account()) { grant(exchange("POST", KernelRoute.SETUP_FINISH.path(), json = body)) }
    }

    override suspend fun setupTrial(proposal: KernelSetupProposal, startLoginRequest: String): KernelCodeTrial? {
        val body = SetupTrialBody(proposal.registrationRecord, proposal.wrappedMasterKey, proposal.categories, proposal.epoch, startLoginRequest)
        return trial(KernelRoute.SETUP_TRIAL, json.encodeToString(SetupTrialBody.serializer(), body), session = null)
    }

    override suspend fun codeTrial(target: String, mode: KernelCategoryMode, registrationRecord: String, wrappedKey: String, startLoginRequest: String, session: String, recoveryKey: String?): KernelCodeTrial? {
        val body = CodeTrialBody(target, mode.name, registrationRecord, wrappedKey, startLoginRequest, recoveryKey)
        return trial(KernelRoute.CODE_TRIAL, json.encodeToString(CodeTrialBody.serializer(), body), session)
    }

    /** Une route absente se lit ici AVANT [send] : il la confondrait avec une panne passagère, qui sauterait alors l'essai. */
    private suspend fun trial(route: KernelRoute, body: String, session: String?): KernelCodeTrial? {
        val response = transport.send(KernelRequest("POST", route.path(), json = body, session = session))
        if (isRouteAbsent(response)) return null
        if (response.status !in 200..299) throw refusal(response, route.path())
        return data(KernelCodeTrial.serializer(), response.body)
    }

    override suspend fun unlockStart(target: String, startLoginRequest: String, session: String?): KernelUnlockStarted =
        data(KernelUnlockStarted.serializer(), verified(KernelRoute.UNLOCK_START, obj("target" to target, "startLoginRequest" to startLoginRequest), session).body)

    override suspend fun unlockFinish(loginId: String, finishLoginRequest: String, session: String?, position: KernelAlertPosition?, recover: String?): KernelSessionGrant {
        // Un dossier, ou son code oublié, se traite sous une session déjà tenue : seule l'ouverture du coffre en pose une.
        if (session != null) return finishUnlock(UnlockFinishBody(loginId, finishLoginRequest, position, recover = recover), session)
        return openings.opening(account()) { first -> finishUnlock(UnlockFinishBody(loginId, finishLoginRequest, position, firstSinceLaunch = true.takeIf { first }), session = null) }
    }

    private suspend fun finishUnlock(body: UnlockFinishBody, session: String?): KernelSessionGrant =
        grant(verified(KernelRoute.UNLOCK_FINISH, json.encodeToString(UnlockFinishBody.serializer(), body), session))

    /** Le code est faux (vu localement) : l'échec est compté tout de suite. Rend toujours une erreur typée. */
    override suspend fun unlockAbort(loginId: String, position: KernelAlertPosition?): KernelServiceError = try {
        verified(KernelRoute.UNLOCK_ABORT, json.encodeToString(UnlockAbortBody.serializer(), UnlockAbortBody(loginId, position)), session = null)
        KernelServiceError.Server(200)
    } catch (error: KernelServiceError) {
        error
    }

    /**
     * La base a manqué pendant l'ouverture : la passerelle dit quand refaire la MÊME demande, et garde l'essai déjà posé (#26665).
     * Un essai qu'elle ne connaît plus ensuite ne dit rien du code.
     */
    private suspend fun verified(route: KernelRoute, body: String, session: String?): KernelResponse {
        val request = KernelRequest("POST", route.path(), json = body, session = session, replaysItself = true)
        var replays = 0
        while (true) {
            try {
                return answered(request)
            } catch (silent: KernelServiceError.ServerSilent) {
                val pause = silent.retryAfterMs?.takeIf { replays < REPLAYS && it <= LONGEST_REPLAY_PAUSE_MS } ?: throw silent
                replayPause(pause)
                replays += 1
            } catch (refused: KernelServiceError.Server) {
                throw if (refused.status == 409 && replays > 0) KernelServiceError.ServerSilent(retryAfterMs = null) else refused
            }
        }
    }

    override suspend fun setAlertPosition(enabled: Boolean, session: String): KernelStatus =
        status(exchange("PUT", KernelRoute.ALERT_POSITION.path(), json = json.encodeToString(AlertPositionBody.serializer(), AlertPositionBody(enabled)), session = session))

    override suspend fun lock(session: String) {
        try {
            send("POST", KernelRoute.LOCK.path(), json = "{}", session = session)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: KernelServiceError.SessionRequired) {
            // Déjà éteinte côté serveur.
        } catch (error: Exception) {
            onUnrevoked(error is KernelServiceError)
        }
    }

    override suspend fun codeStart(target: String, registrationRequest: String, session: String): String =
        data(RegistrationResponse.serializer(), send("POST", KernelRoute.CODE_START.path(), json = obj("target" to target, "registrationRequest" to registrationRequest), session = session)).registrationResponse

    override suspend fun codeFinish(target: String, mode: KernelCategoryMode, registrationRecord: String?, wrappedKey: String, session: String, origin: String?, proof: KernelCodeProof?, codeKind: KernelCodeKind?, recoveryKey: String?): KernelStatus {
        val body = json.encodeToString(CodeFinishBody.serializer(), CodeFinishBody(target, mode.name, registrationRecord, wrappedKey, origin, proof, codeKind, recoveryKey))
        return status(exchange("POST", KernelRoute.CODE_FINISH.path(), json = body, session = session))
    }

    override suspend fun keepRecoveryKey(folder: String, wrappedKey: String, recoveryKey: String, session: String) {
        send("POST", KernelRoute.FOLDERS_RECOVERY.path(), json = obj("folder" to folder, "wrappedKey" to wrappedKey, "recoveryKey" to recoveryKey), session = session)
    }

    override suspend fun createItem(clientItemId: String, category: KernelCategory, encryptedManifest: String, wrappedDek: String, cipherSize: Long, partCount: Int, session: String): CreatedItem {
        val body = json.encodeToString(CreateItemBody.serializer(), CreateItemBody(clientItemId, category, encryptedManifest, wrappedDek, cipherSize, partCount))
        val out = data(CreatedItemWire.serializer(), send("POST", KernelRoute.ITEMS.path(), json = body, session = session))
        return CreatedItem(id = out.id, isCommitted = out.state in KEPT_STATES)
    }

    override suspend fun uploadPart(itemId: String, index: Int, bytes: ByteArray, session: String) {
        send("PUT", KernelRoute.ITEM_PART.path("id" to itemId, "n" to index.toString()), raw = bytes, session = session)
    }

    override suspend fun commitItem(itemId: String, session: String) {
        send("POST", KernelRoute.ITEM_COMMIT.path("id" to itemId), json = "{}", session = session)
    }

    override suspend fun items(category: KernelCategory, cursor: String?, session: String): ItemPage {
        val query = listOfNotNull("category" to category.name, "limit" to PAGE_SIZE.toString(), cursor?.let { "cursor" to it })
        val page = decode(ItemPageWire.serializer(), send("GET", KernelRoute.ITEMS.path(), query = query, session = session))
        return ItemPage(page.data, page.pagination?.nextCursor)
    }

    override suspend fun downloadPart(itemId: String, index: Int, session: String): ByteArray =
        send("GET", KernelRoute.ITEM_PART.path("id" to itemId, "n" to index.toString()), session = session)

    override suspend fun deleteItem(itemId: String, session: String) {
        send("DELETE", KernelRoute.ITEM.path("id" to itemId), session = session)
    }

    override suspend fun attempts(session: String): List<KernelAttemptRow> =
        data(ListSerializer(KernelAttemptRow.serializer()), send("GET", KernelRoute.ATTEMPTS.path(), query = listOf("all" to "1"), session = session))

    override suspend fun destroy(accountPassword: String) {
        send("POST", KernelRoute.DESTROY.path(), json = obj("password" to accountPassword))
    }

    public suspend fun confirmDestroy(emailToken: String, accountPassword: String) {
        send("POST", KernelRoute.DESTROY_CONFIRM.path(), json = obj("token" to emailToken, "password" to accountPassword))
    }

    // Dossier des éléments gardés (`KEPT`, #26055)

    override suspend fun ensureKeptFolder(wrappedKey: String, session: String): String =
        data(KeptFolderWire.serializer(), send("POST", KernelRoute.FOLDERS.path(), json = obj("folder" to KernelKept.FOLDER, "wrappedKey" to wrappedKey), session = session)).wrappedKey

    override suspend fun createKeptItem(item: KernelKeptDeposit, session: String): KernelKeptCreated {
        val body = json.encodeToString(CreateKeptBody.serializer(), CreateKeptBody(item.clientItemId, KernelKept.FOLDER, item.encryptedManifest, item.wrappedDek, item.cipherSize, item.partCount))
        val out = data(CreatedKeptWire.serializer(), send("POST", KernelRoute.ITEMS.path(), json = body, session = session))
        return KernelKeptCreated(out.id, isCommitted = out.state in KEPT_STATES, wrappedDek = out.wrappedDek)
    }

    override suspend fun ensureSeparateFolder(folder: String, wrappedKey: String, session: String): String? =
        data(SeparateFolderWire.serializer(), send("POST", KernelRoute.FOLDERS.path(), json = obj("folder" to folder, "wrappedKey" to wrappedKey), session = session)).wrappedKey

    override suspend fun moveKeptItems(items: List<KernelKeptMove>, from: String, to: String, session: String): List<String> {
        val body = json.encodeToString(MoveBody.serializer(), MoveBody(from, to, items))
        val out = data(MovedWire.serializer(), send("POST", KernelRoute.ITEMS_MOVE.path(), json = body, session = session))
        return out.moved + out.already
    }

    override suspend fun keptItems(cursor: String?, session: String): KernelKeptPage = keptItems(KernelKept.FOLDER, cursor, session)

    override suspend fun keptItems(folder: String, cursor: String?, session: String): KernelKeptPage {
        val query = listOfNotNull("category" to folder, "limit" to PAGE_SIZE.toString(), cursor?.let { "cursor" to it })
        val page = decode(KeptPageWire.serializer(), send("GET", KernelRoute.ITEMS.path(), query = query, session = session))
        return KernelKeptPage(page.data, page.pagination?.nextCursor)
    }

    override suspend fun keptItem(itemId: String, session: String): KernelKeptRow =
        data(KernelKeptRow.serializer(), send("GET", KernelRoute.ITEM.path("id" to itemId), session = session))

    // Ajout sans code (#25158)

    override suspend fun postDepositKey(folder: String, publicKey: String, sealedPrivateKey: String, session: String): KernelDepositPair =
        data(
            KernelDepositPair.serializer(),
            send("POST", KernelRoute.DEPOSIT_KEYS.path(), json = obj("folder" to folder, "publicKey" to publicKey, "sealedPrivateKey" to sealedPrivateKey), session = session),
        )

    override suspend fun putDepositSetting(requiresCode: Boolean, settingSeal: String, version: Int, session: String, origin: String): KernelDepositSettingReply {
        val body = json.encodeToString(DepositSettingBody.serializer(), DepositSettingBody(requiresCode, settingSeal, version, origin))
        return data(KernelDepositSettingReply.serializer(), send("PUT", KernelRoute.DEPOSIT_SETTING.path(), json = body, session = session))
    }

    override suspend fun unconvertedDeposits(after: String?, session: String): List<KernelUnconvertedDeposit> {
        val query = listOfNotNull("limit" to KernelDepositServiceProviding.BATCH.toString(), after?.let { "after" to it })
        return data(ListSerializer(KernelUnconvertedDeposit.serializer()), send("GET", KernelRoute.DEPOSITS_UNCONVERTED.path(), query = query, session = session))
    }

    override suspend fun convertDeposits(items: List<KernelDepositConversion>, unreadable: List<String>, session: String) {
        send("POST", KernelRoute.DEPOSITS_CONVERT.path(), json = json.encodeToString(ConvertBody.serializer(), ConvertBody(items, unreadable)), session = session)
    }

    override suspend fun discardDeposits(ids: List<String>, session: String): List<String> =
        data(DiscardedWire.serializer(), send("POST", KernelRoute.DEPOSITS_DISCARD.path(), json = json.encodeToString(DiscardBody.serializer(), DiscardBody(ids)), session = session)).discarded

    override suspend fun startDeposit(deposit: KernelSealedDeposit): KernelDepositStarted {
        val out = data(StartedDepositWire.serializer(), send("POST", KernelRoute.DEPOSITS.path(), json = json.encodeToString(KernelSealedDeposit.serializer(), deposit)))
        if (out.state in KEPT_STATES) return KernelDepositStarted(out.id, token = null)
        return KernelDepositStarted(out.id, out.depositToken ?: throw KernelServiceError.Invalid("DECODE"))
    }

    override suspend fun uploadDepositPart(itemId: String, index: Int, bytes: ByteArray, token: String) {
        send("PUT", KernelRoute.DEPOSIT_PART.path("id" to itemId, "n" to index.toString()), raw = bytes, deposit = token)
    }

    override suspend fun commitDeposit(itemId: String, token: String) {
        val out = data(StartedDepositWire.serializer(), send("POST", KernelRoute.DEPOSIT_COMMIT.path("id" to itemId), json = "{}", deposit = token))
        if (out.state !in KEPT_STATES) throw KernelServiceError.Invalid("DECODE")
    }

    override suspend fun abandonDeposit(itemId: String, token: String) {
        send("DELETE", KernelRoute.DEPOSIT.path("id" to itemId), deposit = token)
    }

    // Source « Scènes »

    /** Une page de MES scènes d'un genre ; la recherche taillée ne part que non vide (écran P4). */
    override suspend fun sceneMedia(kind: SceneKind, cursor: String?, query: String?): ScenePage {
        val needle = query?.trim()?.takeIf { it.isNotEmpty() }
        val params = listOfNotNull("kind" to kind.wire, cursor?.let { "cursor" to it }, needle?.let { "q" to it })
        val request = KernelRequest("GET", KernelRoute.MEDIA_LIBRARY.path(), params)
        val page = decode(ScenePageWire.serializer(), answered(request, whenAbsent = SceneLibraryAbsent).body)
        return ScenePage(page.data, page.pagination?.nextCursor)
    }

    // Transport

    private suspend fun send(
        method: String,
        path: String,
        query: List<Pair<String, String>> = emptyList(),
        json: String? = null,
        raw: ByteArray? = null,
        session: String? = null,
        deposit: String? = null,
    ): ByteArray = answered(KernelRequest(method, path, query, json, raw, session, deposit)).body

    /** Comme [send], pour une réponse qui porte une échéance : sa date dit de combien l'appareil avance. */
    private suspend fun exchange(method: String, path: String, json: String? = null, session: String? = null): KernelResponse =
        answered(KernelRequest(method, path, json = json, session = session))

    private suspend fun answered(request: KernelRequest, whenAbsent: Exception = KernelServiceError.Unavailable): KernelResponse {
        val response = transport.send(request)
        if (isRouteAbsent(response)) throw whenAbsent
        if (response.status !in 200..299) throw refusal(response, request.path)
        return response
    }

    private fun leadMs(response: KernelResponse): Long = KernelServerClock.leadMs(response.date, now())

    private fun status(response: KernelResponse): KernelStatus = data(KernelStatus.serializer(), response.body).onDeviceClock(leadMs(response))

    private fun grant(response: KernelResponse): KernelSessionGrant = data(KernelSessionGrant.serializer(), response.body).onDeviceClock(leadMs(response))

    private fun refusal(response: KernelResponse, path: String): KernelServiceError {
        val status = response.status
        val leadMs = leadMs(response)
        val err = runCatching { json.decodeFromString(ErrorBody.serializer(), response.body.decodeToString()) }.getOrNull()
        val code = err?.code
        val lockedUntil = KernelServerClock.onDevice(err?.lockedUntil, leadMs)
        // Sans délai, c'est le Kernel fermé, pas une panne.
        if (status == 503 && path in VERIFYING) replayDelayMs(response)?.let { return KernelServiceError.ServerSilent(it) }
        return when {
            status == 401 -> KernelServiceError.AccountSessionExpired
            code == "KERNEL_DESTROY_UNAVAILABLE" -> KernelServiceError.Server(status)
            status == 503 -> KernelServiceError.Unavailable
            code == "KERNEL_NO_VAULT" -> KernelServiceError.NoVault
            code == "KERNEL_VAULT_EXISTS" -> KernelServiceError.AlreadyExists
            code == "KERNEL_VAULT_DESTROYED" || status == 410 -> KernelServiceError.Destroyed
            code == "KERNEL_LOCKED" || status == 423 -> KernelServiceError.Locked(lockedUntil, err?.consecutiveFailures ?: 0)
            code == "KERNEL_ATTEMPT_IN_PROGRESS" -> KernelServiceError.AttemptInProgress(
                interrupted = err?.reason == "interrupted", until = KernelServerClock.onDevice(err?.retryAt, leadMs),
            )
            code == "KERNEL_SESSION_REQUIRED" -> KernelServiceError.SessionRequired
            code == "KERNEL_QUOTA_EXCEEDED" -> KernelServiceError.VaultFull
            code == "KERNEL_DEPOSIT_SETTING_CONFLICT" -> KernelServiceError.DepositSettingConflict(
                KernelDepositSettingReply(err.requiresCode ?: true, err.settingSeal, err.settingVersion ?: 0),
            )
            code == "KERNEL_DEPOSIT_CODE_REQUIRED" -> KernelServiceError.DepositCodeRequired
            code == "KERNEL_DEPOSIT_TOKEN_INVALID" -> KernelServiceError.DepositTokenInvalid
            code == "INVALID_PASSWORD" || code == "PASSWORD_REQUIRED" -> KernelServiceError.InvalidPassword
            code == "PASSWORD_NOT_SET" -> KernelServiceError.PasswordNotSet
            status == 429 && path in ERASING -> KernelServiceError.TooManyAttempts
            code == "KERNEL_TOO_MANY_CODE_CHANGES" -> KernelServiceError.TooManyCodeChanges
            code == "KERNEL_WRONG_CODE" -> KernelServiceError.WrongCode(
                KernelUnlockFailure(
                    consecutiveFailures = err.consecutiveFailures ?: 0,
                    lockedUntil = lockedUntil,
                    destroyed = err.destroyed ?: false,
                    attemptsBeforeNextConsequence = err.attemptsBeforeNextConsequence ?: 0,
                    nextFailureDestroys = err.nextFailureDestroys ?: false,
                ),
            )
            status == 400 -> KernelServiceError.Invalid(code, err?.reason)
            else -> KernelServiceError.Server(status)
        }
    }

    private fun replayDelayMs(response: KernelResponse): Long? =
        response.retryAfter?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it >= 0 }?.let { (it * 1_000).toLong() }

    /** Le 404 de Fastify pour une route que cette passerelle ne connaît pas encore (miroir de `GatewayRouteAbsence`). */
    private fun isRouteAbsent(response: KernelResponse): Boolean {
        if (response.status != 404) return false
        val body = runCatching { json.decodeFromString(FastifyNotFound.serializer(), response.body.decodeToString()) }.getOrNull() ?: return false
        return body.statusCode == 404 && body.message.startsWith("Route ") && body.message.endsWith(" not found")
    }

    private fun <T> data(serializer: KSerializer<T>, body: ByteArray): T = decode(Envelope.serializer(serializer), body).data

    private fun <T> decode(serializer: KSerializer<T>, body: ByteArray): T = try {
        json.decodeFromString(serializer, body.decodeToString())
    } catch (_: SerializationException) {
        throw KernelServiceError.Invalid("DECODE")
    } catch (_: IllegalArgumentException) {
        throw KernelServiceError.Invalid("DECODE")
    }

    private fun obj(vararg fields: Pair<String, String>): String =
        buildJsonObject { fields.forEach { (key, value) -> put(key, value) } }.toString()

    @Serializable private data class Envelope<T>(val data: T)
    @Serializable private data class RegistrationResponse(val registrationResponse: String)
    @Serializable private data class CreatedItemWire(val id: String, val state: String? = null)
    @Serializable private data class Pagination(val nextCursor: String? = null)
    @Serializable private data class ItemPageWire(val data: List<KernelItemRow>, val pagination: Pagination? = null)
    @Serializable private data class KeptFolderWire(val wrappedKey: String)
    @Serializable private data class SeparateFolderWire(val wrappedKey: String? = null)
    @Serializable private data class MoveBody(val from: String, val to: String, val items: List<KernelKeptMove>)
    @Serializable private data class MovedWire(val moved: List<String> = emptyList(), val already: List<String> = emptyList())
    @Serializable private data class CreatedKeptWire(val id: String, val state: String? = null, val wrappedDek: String = "")
    @Serializable private data class KeptPageWire(val data: List<KernelKeptRow>, val pagination: Pagination? = null)
    @Serializable private data class CreateKeptBody(val clientItemId: String, val category: String, val encryptedManifest: String, val wrappedDek: String, val cipherSize: Long, val partCount: Int)
    @Serializable private data class StartedDepositWire(val id: String, val state: String? = null, val depositToken: String? = null)
    @Serializable private data class DepositSettingBody(val requiresCode: Boolean, val settingSeal: String, val version: Int, val origin: String)
    @Serializable private data class ConvertBody(val items: List<KernelDepositConversion>, val unreadable: List<String>)
    @Serializable private data class DiscardBody(val ids: List<String>)
    @Serializable private data class DiscardedWire(val discarded: List<String>)
    @Serializable private data class ScenePageWire(val data: List<SceneMedia>, val pagination: Pagination? = null)
    @Serializable private data class FastifyNotFound(val statusCode: Int, val message: String)

    @Serializable
    private data class ErrorBody(
        val code: String? = null,
        val lockedUntil: String? = null,
        val retryAt: String? = null,
        val consecutiveFailures: Int? = null,
        val destroyed: Boolean? = null,
        val attemptsBeforeNextConsequence: Int? = null,
        val nextFailureDestroys: Boolean? = null,
        val reason: String? = null,
        val requiresCode: Boolean? = null,
        val settingSeal: String? = null,
        val settingVersion: Int? = null,
    )

    /** `origin` : le jeton aléatoire de l'action, que la passerelle rend dans `kernel:state` (écho reconnu). */
    @Serializable
    private data class SetupFinishBody(val registrationRecord: String, val wrappedMasterKey: String, val categories: List<KernelWrappedCategory>, val origin: String?, val epoch: Int?, val proof: KernelCodeProof? = null, val codeKind: KernelCodeKind? = null)

    @Serializable
    private data class CodeFinishBody(val target: String, val mode: String, val registrationRecord: String?, val wrappedKey: String, val origin: String?, val proof: KernelCodeProof? = null, val codeKind: KernelCodeKind? = null, val recoveryKey: String? = null)

    @Serializable
    private data class UnlockAbortBody(val loginId: String, val position: KernelAlertPosition?)

    @Serializable private data class AlertPositionBody(val enabled: Boolean)

    @Serializable
    private data class UnlockFinishBody(val loginId: String, val finishLoginRequest: String, val position: KernelAlertPosition?, val firstSinceLaunch: Boolean? = null, val recover: String? = null)

    @Serializable
    private data class SetupTrialBody(val registrationRecord: String, val wrappedMasterKey: String, val categories: List<KernelWrappedCategory>, val epoch: Int?, val startLoginRequest: String)

    @Serializable
    private data class CodeTrialBody(val target: String, val mode: String, val registrationRecord: String, val wrappedKey: String, val startLoginRequest: String, val recoveryKey: String? = null)

    @Serializable
    private data class CreateItemBody(val clientItemId: String, val category: KernelCategory, val encryptedManifest: String, val wrappedDek: String, val cipherSize: Long, val partCount: Int)

    private companion object {
        /** Un 429 n'y parle que des mots de passe essayés ; ailleurs, c'est la limite commune, d'une minute. */
        val ERASING = setOf(KernelRoute.DESTROY.path(), KernelRoute.DESTROY_CONFIRM.path())

        val VERIFYING = setOf(KernelRoute.UNLOCK_START.path(), KernelRoute.UNLOCK_FINISH.path(), KernelRoute.UNLOCK_ABORT.path())

        /** Trois demandes en tout, et jamais une longue attente : au-delà, la personne attendrait pour rien. */
        const val REPLAYS = 2
        const val LONGEST_REPLAY_PAUSE_MS = 5_000L

        /** Déposé sans code veut dire gardé, comme validé : il n'y a plus rien à envoyer. */
        val KEPT_STATES = setOf("COMMITTED", "DEPOSITED")

        const val PAGE_SIZE = 60
        val json = Json {
            ignoreUnknownKeys = true
            explicitNulls = false
            coerceInputValues = true
        }
    }
}
