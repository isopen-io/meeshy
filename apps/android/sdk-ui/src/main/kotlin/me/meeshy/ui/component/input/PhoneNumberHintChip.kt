package me.meeshy.ui.component.input

import android.app.Activity
import android.content.Context
import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import com.google.android.gms.auth.api.identity.GetPhoneNumberHintIntentRequest
import com.google.android.gms.auth.api.identity.Identity
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import kotlin.coroutines.resume
import kotlinx.coroutines.suspendCancellableCoroutine
import me.meeshy.ui.R
import me.meeshy.ui.component.kit.MeeshyChip
import me.meeshy.ui.component.kit.MeeshyChipKind
import me.meeshy.ui.component.kit.MeeshyChipRow
import me.meeshy.ui.component.kit.MeeshyChipRowMode
import me.meeshy.ui.component.kit.MeeshyChipRowSurface
import me.meeshy.ui.icons.MeeshyIcons

public const val PHONE_NUMBER_HINT_CHIP_TAG: String = "phone.number.hint.chip"

/**
 * Ce que le système rend d'une proposition de numéro : le numéro tel quel, sans ses blancs de bord, s'il porte au
 * moins six chiffres ; rien sinon. Le champ hôte garde sa propre épuration (indicatif, pays).
 */
public object PhoneNumberHint {
    private const val MIN_DIGITS = 6

    public fun accepted(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        return trimmed.takeIf { it.count(Char::isDigit) >= MIN_DIGITS && it.all { c -> c.isDigit() || c in "+ ()-." } }
    }
}

/**
 * **« Utiliser le numéro de ce téléphone »** (#21160) : une puce qui ouvre la feuille Phone Number Hint de Google
 * Play services, où l'utilisateur choisit l'un des numéros des SIM du téléphone, double SIM comprise. Aucune
 * permission n'est demandée et rien n'est lu sans ce choix.
 *
 * La puce n'existe que si le système a une proposition à faire : sans Google Play services, ou sans numéro
 * proposable, elle est absente, jamais grisée. Annuler la feuille ne change rien au champ. Le numéro choisi n'est pas
 * vérifié : la vérification par SMS de l'hôte reste la seule preuve.
 */
@Composable
public fun PhoneNumberHintChip(onNumber: (String) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val currentOnNumber by rememberUpdatedState(onNumber)
    var request by remember { mutableStateOf<IntentSenderRequest?>(null) }
    var round by remember { mutableIntStateOf(0) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK) numberFrom(context, result.data)?.let(currentOnNumber)
        round++
    }
    LaunchedEffect(round) { request = hintRequest(context) }
    PhoneNumberHintChipContent(
        isAvailable = request != null,
        onUse = { request?.let(launcher::launch) },
        modifier = modifier,
    )
}

@Composable
internal fun PhoneNumberHintChipContent(isAvailable: Boolean, onUse: () -> Unit, modifier: Modifier = Modifier) {
    if (!isAvailable) return
    val title = stringResource(R.string.phone_number_hint_use_this_phone)
    MeeshyChipRow(
        chips = listOf(MeeshyChip(id = Unit, title = title, icon = MeeshyIcons.Smartphone, kind = MeeshyChipKind.Action)),
        selection = emptySet(),
        label = title,
        onChange = { _, _ -> },
        onAction = { onUse() },
        mode = MeeshyChipRowMode.Actions,
        surface = MeeshyChipRowSurface.Theme,
        modifier = modifier.testTag(PHONE_NUMBER_HINT_CHIP_TAG),
    )
}

private suspend fun hintRequest(context: Context): IntentSenderRequest? {
    val services = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    if (services != ConnectionResult.SUCCESS) return null
    return suspendCancellableCoroutine { continuation ->
        runCatching {
            Identity.getSignInClient(context)
                .getPhoneNumberHintIntent(GetPhoneNumberHintIntentRequest.builder().build())
                .addOnSuccessListener { pending -> continuation.resume(IntentSenderRequest.Builder(pending).build()) }
                .addOnFailureListener { continuation.resume(null) }
        }.onFailure { continuation.resume(null) }
    }
}

private fun numberFrom(context: Context, data: Intent?): String? =
    runCatching { Identity.getSignInClient(context).getPhoneNumberFromIntent(data) }.getOrNull().let(PhoneNumberHint::accepted)
