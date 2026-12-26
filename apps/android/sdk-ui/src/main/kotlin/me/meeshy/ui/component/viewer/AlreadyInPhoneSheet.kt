package me.meeshy.ui.component.viewer

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import me.meeshy.sdk.media.AlreadyInPhonePrompt
import me.meeshy.sdk.media.AlreadyInPhoneRequest
import me.meeshy.ui.R
import me.meeshy.ui.component.presentation.MeeshyModalSheet
import me.meeshy.ui.component.presentation.MeeshySheetPresence
import me.meeshy.ui.theme.MeeshySpacing

/**
 * **La feuille « déjà dans votre téléphone »** (#25143), jumelle Android de celle d'iOS : un média que l'utilisateur
 * veut enregistrer et que la galerie a déjà ne devient pas un succès silencieux. Elle propose de le VOIR là où il est,
 * ou d'en enregistrer une COPIE — le seul chemin qui écrit un doublon. À monter une fois, à la racine.
 */
@Composable
public fun AlreadyInPhoneHost() {
    val pending by AlreadyInPhonePrompt.pending.collectAsState()
    // Celle de l'hôte : la feuille se referme avant la fin d'une longue copie, qui doit aboutir et se dire.
    val scope = rememberCoroutineScope()
    MeeshySheetPresence(pending) { request -> AlreadyInPhoneSheet(request, scope) }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AlreadyInPhoneSheet(request: AlreadyInPhoneRequest, scope: CoroutineScope) {
    val context = LocalContext.current
    val copySaved = stringResource(R.string.gallery_duplicate_copy_saved)
    val copyFailed = stringResource(R.string.gallery_duplicate_copy_failed)
    MeeshyModalSheet(onDismissRequest = AlreadyInPhonePrompt::dismiss) {
        val sheet = this
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(horizontal = MeeshySpacing.lg, vertical = MeeshySpacing.lg),
            verticalArrangement = Arrangement.spacedBy(MeeshySpacing.md),
        ) {
            Text(text = stringResource(R.string.gallery_duplicate_title), style = MaterialTheme.typography.titleMedium)
            val explained = if (request.count > 1) R.string.gallery_duplicate_message_several else R.string.gallery_duplicate_message
            Text(text = stringResource(explained), style = MaterialTheme.typography.bodyMedium)
            request.existingUri?.let { uri ->
                Button(
                    onClick = {
                        sheet.dismiss { AlreadyInPhonePrompt.dismiss() }
                        view(context, uri, request.mimeType)
                    },
                    modifier = Modifier.fillMaxWidth(),
                ) { Text(stringResource(R.string.gallery_duplicate_view)) }
            }
            OutlinedButton(
                onClick = {
                    sheet.dismiss { AlreadyInPhonePrompt.dismiss() }
                    scope.launch {
                        val message = if (request.saveCopy()) copySaved else copyFailed
                        Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text(stringResource(R.string.gallery_duplicate_copy)) }
        }
    }
}

private fun view(context: Context, uri: String, mimeType: String?) {
    val intent = Intent(Intent.ACTION_VIEW).apply {
        setDataAndType(Uri.parse(uri), mimeType)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
    }
    try {
        context.startActivity(intent)
    } catch (_: ActivityNotFoundException) {
        Unit
    }
}
