package me.meeshy.sdk.net

import android.util.Log
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent
import dagger.multibindings.IntoSet
import me.meeshy.sdk.model.media.MediaClientRole
import me.meeshy.sdk.model.net.CertificatePinDecision
import me.meeshy.sdk.model.net.CertificatePinEvaluator
import me.meeshy.sdk.model.net.CertificatePinMode
import me.meeshy.sdk.model.net.CertificatePinPolicy
import okhttp3.CertificatePinner
import okhttp3.Interceptor
import okhttp3.Response
import java.security.cert.X509Certificate
import java.util.concurrent.atomic.AtomicBoolean
import javax.net.ssl.SSLPeerUnverifiedException

/** Destination du journal d'épinglage : un hôte et des compteurs, JAMAIS la chaîne de certificats. */
fun interface PinLogSink {
    fun log(message: String)
}

internal object LogcatPinLogSink : PinLogSink {
    override fun log(message: String) {
        Log.w("MeeshyPin", message)
    }
}

/** Un refus déjà écrit au journal. Il ne dit que l'hôte demandé : le message natif d'OkHttp recopie la chaîne du serveur. */
internal class CertificatePinRefusal(host: String) : SSLPeerUnverifiedException("Unverified server for $host")

/**
 * Les empreintes que la politique exige à l'instant [now], sous la forme qu'OkHttp vérifie à la poignée de main TLS de
 * TOUTE connexion, WebSocket compris. Hors pin-set ou expirée, la politique ne pose rien : la validation système seule.
 */
private fun CertificatePinPolicy.nativePinner(now: Long): CertificatePinner = CertificatePinner.Builder().apply {
    pinnedHosts.forEach { host ->
        val mode = modeFor(host, now)
        if (mode is CertificatePinMode.Enforced) mode.pins.forEach { pin -> add(host, "sha256/$pin") }
    }
}.build()

private fun CertificatePinPolicy.isEnforcing(now: Long): Boolean =
    pinnedHosts.any { modeFor(it, now) is CertificatePinMode.Enforced }

/**
 * Vérifie qu'un certificat de la chaîne d'un hôte épinglé porte une empreinte SPKI attendue (courante ou de secours).
 * Posé aux DEUX étages du client PARTAGÉ, à côté de [nativePinner] :
 * - à l'OUVERTURE (intercepteur d'application), le seul étage qu'un WebSocket traverse : un hôte épinglé ne se joint pas
 *   en clair, et le refus natif s'écrit au journal, puis remonte, sans la chaîne du serveur, même quand l'appel était
 *   parti vers un autre hôte. Cet étage ne voit que l'adresse demandée : un WebSocket ne suit donc aucune redirection ;
 * - sur la CONNEXION (intercepteur réseau), pour chaque saut d'un appel REST ou du long-polling.
 *
 * Aucune requête, donc aucun jeton, ne part vers un serveur non conforme.
 */
class CertificatePinInterceptor(
    private val policy: CertificatePinPolicy,
    private val clock: () -> Long = System::currentTimeMillis,
    private val sink: PinLogSink = LogcatPinLogSink,
) : Interceptor {

    private val warnedExpired = AtomicBoolean(false)

    override fun intercept(chain: Interceptor.Chain): Response {
        val host = chain.request().url.host
        val now = clock()
        val mode = policy.modeFor(host, now)
        if (mode == CertificatePinMode.Expired) warnExpiredOnce()
        if (chain.connection() == null) return ask(chain, host, mode, enforcing = policy.isEnforcing(now))
        if (mode is CertificatePinMode.Enforced) enforce(chain, host, mode.pins)
        return chain.proceed(chain.request())
    }

    private fun ask(chain: Interceptor.Chain, host: String, mode: CertificatePinMode, enforcing: Boolean): Response {
        if (mode is CertificatePinMode.Enforced && !chain.request().isHttps) {
            refuse(host, "Pinned host $host asked without TLS — refused")
        }
        return try {
            chain.proceed(chain.request())
        } catch (refusal: SSLPeerUnverifiedException) {
            if (!enforcing || refusal is CertificatePinRefusal) throw refusal
            refuse(host, "TLS peer unverified for a request to $host — refused")
        }
    }

    private fun enforce(chain: Interceptor.Chain, host: String, pins: Set<String>) {
        val certificates = chain.connection()?.handshake()?.peerCertificates.orEmpty()
        val hashes = certificates.map { (it as? X509Certificate)?.let(CertificatePinning::spkiSha256Base64) }
        val decision = CertificatePinEvaluator.evaluate(hashes, pins)
        if (decision.isAllowed) return
        refuse(
            host,
            when (decision) {
                CertificatePinDecision.ChainUnreadable -> "SPKI pin check could not read chain for $host — refused"
                else -> "SPKI pin mismatch for $host — refused (${pins.size} pins)"
            },
        )
    }

    private fun refuse(host: String, reason: String): Nothing {
        sink.log(reason)
        throw CertificatePinRefusal(host)
    }

    private fun warnExpiredOnce() {
        if (warnedExpired.compareAndSet(false, true)) {
            sink.log("TLS pin-set expired — system chain validation only; rotate the pins (decisions.md)")
        }
    }
}

object CertificatePinnerContributor {
    const val ID = "certificate-pinning"

    /** Au plus près du réseau : même le journal des requêtes ne voit qu'un refus qui tait la chaîne du serveur. */
    const val PRIORITY = HttpPriority.LOGGING + 1_000

    /**
     * L'échéance se lit UNE fois, à la construction du client : les trois vérifications en tirent le même mode, et un
     * pin-set qui expire en cours de route reste exigé jusqu'au prochain démarrage.
     */
    fun of(
        policy: CertificatePinPolicy = GatewayPins.POLICY,
        clock: () -> Long = System::currentTimeMillis,
        sink: PinLogSink = LogcatPinLogSink,
    ): HttpClientContributor = HttpClientContributor.granted(ID, PRIORITY, MediaClientRole.CERTIFICATE_PINNING) {
        val builtAt = clock()
        val interceptor = CertificatePinInterceptor(policy, { builtAt }, sink)
        it.certificatePinner(policy.nativePinner(builtAt))
            .addInterceptor(interceptor)
            .addNetworkInterceptor(interceptor)
    }
}

@Module
@InstallIn(SingletonComponent::class)
internal object CertificatePinningModule {
    @Provides
    @IntoSet
    fun providesCertificatePinning(): HttpClientContributor = CertificatePinnerContributor.of()
}
