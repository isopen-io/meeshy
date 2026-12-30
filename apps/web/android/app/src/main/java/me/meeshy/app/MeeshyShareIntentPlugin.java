package me.meeshy.app;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * L'entree systeme d'un PARTAGE (#8884). Les filtres {@code SEND} /
 * {@code SEND_MULTIPLE} de {@code AndroidManifest.xml} inscrivent Meeshy dans
 * la feuille de partage d'Android : une image, une video ou un lien partage
 * depuis une autre application arrive sur {@code MainActivity} (singleTask,
 * donc par {@code onNewIntent}). Ce pont le relaie a la feuille d'envoi du web
 * ({@code src/lib/share-incoming/native-inbox.ts}).
 *
 * Une WebView ne lit pas un {@code content://} d'une autre application, et la
 * permission de lecture que l'intent accorde n'est valable que le temps de la
 * tache : les contenus sont donc COPIES, des la reception, en fichiers
 * temporaires du cache de la coque (bornes : {@link ShareIntentRules}), hors
 * du fil principal. Le web les lit par l'adresse
 * locale de la WebView, comme le fait {@code @capacitor/camera} pour ses photos.
 *
 * Copier peut prendre des minutes : le web montre d'abord les fichiers, puis
 * les recoit (#26812). L'evenement {@code shareReceived} — RETENU jusqu'a ce que
 * le web s'abonne, comme {@code appUrlOpen} de {@link MeeshyLinksPlugin} — part
 * des la reception ; {@code announce} nomme les fichiers sans en lire un octet ;
 * {@code sharePiece} dit chacun des qu'il est copie ; {@code consume} rend le
 * partage entier UNE fois ; {@code release} efface les temporaires, separee pour
 * que rien ne soit supprime avant d'etre lu. Chaque partage a son lot
 * ({@link ShareBatches}) : un second n'efface pas les fichiers du premier.
 *
 * Non compile dans l'environnement qui a ecrit ce fichier : les regles pures
 * sont testees sur la JVM ({@code ShareIntentRulesTest}, {@code ShareBatchesTest}),
 * le reste suit le patron de {@link MeeshyClipboardPlugin} et
 * {@link MeeshyLinksPlugin}.
 */
@CapacitorPlugin(name = "MeeshyShareIntent")
public class MeeshyShareIntentPlugin extends Plugin {

    private static final String DIRECTORY = "share-incoming";
    private static final long ANSWER_TIMEOUT_MINUTES = 30;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final ExecutorService background = Executors.newCachedThreadPool();

    private final ShareBatches<Future<JSObject>> batches = new ShareBatches<>();

    /** Un contenu partage, et ce qu'on en sait avant d'en copier un octet. */
    private static final class Piece {

        final int rank;
        final Uri uri;
        final String name;
        final String mimeType;
        final long size;

        Piece(int rank, Uri uri, String name, String mimeType, long size) {
            this.rank = rank;
            this.uri = uri;
            this.name = name;
            this.mimeType = mimeType;
            this.size = size;
        }

        JSObject described(long bytes) {
            JSObject file = new JSObject();
            file.put("rank", rank);
            file.put("name", name);
            file.put("mimeType", mimeType);
            file.put("size", bytes);
            return file;
        }
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (intent == null || !ShareIntentRules.isShareAction(intent.getAction())) {
            return;
        }
        final List<Uri> streams = streamsOf(intent);
        final String intentType = intent.getType();
        final String text = ShareIntentRules.boundedText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT));
        final String subject = ShareIntentRules.boundedText(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT));
        // L'intent de lancement est rejoue si l'activite est recreee (reprise du
        // moteur de rendu, changement de configuration) : une fois lu, il n'est
        // plus un partage, sans quoi le meme partage s'ouvrirait deux fois.
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_STREAM);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.setClipData(null);

        final File batch = new File(incomingDirectory(), Long.toString(System.nanoTime()));
        FutureTask<List<Piece>> pieces = new FutureTask<>(() -> piecesOf(streams, intentType));
        FutureTask<JSObject> announcement = new FutureTask<>(() -> announcementOf(batch, pieces.get(), text, subject));
        FutureTask<JSObject> copy = new FutureTask<>(() -> copied(batch, pieces.get(), text, subject));
        // Publie AVANT de reveiller le web : il reagit en appelant `announce` puis
        // `consume`, qui doivent deja trouver le partage en attente.
        batches.open(batch.getName(), announcement, copy);
        background.execute(() -> {
            pieces.run();
            announcement.run();
        });
        executor.execute(copy);
        getBridge().execute(() -> notifyListeners("shareReceived", new JSObject(), true));
    }

    /** Les fichiers du partage en attente, nommes avant leur copie ; un objet vide quand il n'y en a pas. */
    @PluginMethod
    public void announce(PluginCall call) {
        resolveWith(call, batches.announce());
    }

    /** Le partage que {@code batch} nomme, une seule fois, ou celui qui attend ; un objet vide quand il n'y en a pas. */
    @PluginMethod
    public void consume(PluginCall call) {
        resolveWith(call, batches.consume(call.getString("batch")));
    }

    /** Attend HORS du fil des appels : il est commun a tous les ponts, une copie de plusieurs minutes les figerait tous. */
    private void resolveWith(PluginCall call, Future<JSObject> answer) {
        background.execute(() -> {
            try {
                call.resolve(answer == null ? new JSObject() : answer.get(ANSWER_TIMEOUT_MINUTES, TimeUnit.MINUTES));
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.resolve(new JSObject());
            } catch (Exception e) {
                call.resolve(new JSObject());
            }
        });
    }

    /** Efface les temporaires du partage que {@code batch} nomme ; sans nom, ceux de tous les partages deja pris. */
    @PluginMethod
    public void release(PluginCall call) {
        batches.release(call.getString("batch"));
        executor.execute(() -> {
            deleteLeftovers();
            call.resolve();
        });
    }

    private File incomingDirectory() {
        return new File(getContext().getCacheDir(), DIRECTORY);
    }

    private static List<Uri> streamsOf(Intent intent) {
        List<Uri> uris = new ArrayList<>();
        List<Uri> many = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        if (many != null) {
            uris.addAll(many);
        }
        Uri one = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        if (one != null) {
            uris.add(one);
        }
        ClipData clip = intent.getClipData();
        if (uris.isEmpty() && clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) {
                    uris.add(uri);
                }
            }
        }
        return uris;
    }

    private List<Piece> piecesOf(List<Uri> streams, String intentType) {
        ContentResolver resolver = getContext().getContentResolver();
        String ownPackage = getContext().getPackageName();
        List<Piece> pieces = new ArrayList<>();
        for (Uri uri : streams) {
            if (ShareIntentRules.isForeignContent(uri.getScheme(), uri.getAuthority(), ownPackage)) {
                pieces.add(pieceOf(resolver, uri, intentType, pieces.size()));
            }
        }
        return pieces;
    }

    private static Piece pieceOf(ContentResolver resolver, Uri uri, String intentType, int rank) {
        String mimeType = intentType;
        String displayName = null;
        long size = 0;
        try {
            String declared = resolver.getType(uri);
            mimeType = declared == null ? intentType : declared;
            String[] columns = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            try (Cursor cursor = resolver.query(uri, columns, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    displayName = displayNameOf(cursor);
                    size = sizeOf(cursor);
                }
            }
        } catch (RuntimeException e) {
            // Un fournisseur qui refuse la requete : le fichier sera numerote.
        }
        return new Piece(rank, uri, ShareIntentRules.fileNameFor(displayName, mimeType, rank), mimeType, size);
    }

    private static JSObject announcementOf(File batch, List<Piece> pieces, String text, String subject) {
        JSArray files = new JSArray();
        for (Piece piece : pieces) {
            files.put(piece.described(piece.size));
        }
        JSObject announcement = new JSObject();
        announcement.put("batch", batch.getName());
        announcement.put("files", files);
        announcement.put("text", text);
        announcement.put("subject", subject);
        return announcement;
    }

    private JSObject copied(File batch, List<Piece> pieces, String text, String subject) {
        deleteLeftovers();
        batch.mkdirs();
        ContentResolver resolver = getContext().getContentResolver();
        JSArray files = new JSArray();
        long used = 0;
        for (int i = 0; i < pieces.size() && files.length() < ShareIntentRules.MAX_FILES; i++) {
            Piece piece = pieces.get(i);
            if (!ShareIntentRules.isAcceptedMime(piece.mimeType)) {
                continue;
            }
            File target = new File(batch, piece.rank + "-" + piece.name);
            long size = copyCapped(resolver, piece.uri, target, ShareIntentRules.remainingBytes(used));
            ShareIntentRules.CopyVerdict verdict = ShareIntentRules.verdictOf(size);
            if (verdict == ShareIntentRules.CopyVerdict.STOP) {
                break;
            }
            if (verdict == ShareIntentRules.CopyVerdict.SKIP) {
                continue;
            }
            used += size;
            JSObject file = piece.described(size);
            file.put("path", target.getAbsolutePath());
            files.put(file);
            sayCopied(batch, file);
        }
        JSObject share = new JSObject();
        share.put("files", files);
        share.put("text", text);
        share.put("subject", subject);
        return share;
    }

    /** RETENU jusqu'a l'abonnement : les premiers fichiers sont souvent copies avant que le web n'ecoute. */
    private void sayCopied(File batch, JSObject file) {
        JSObject event = new JSObject();
        event.put("batch", batch.getName());
        event.put("file", file);
        getBridge().execute(() -> notifyListeners("sharePiece", event, true));
    }

    private static String displayNameOf(Cursor cursor) {
        int column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
        return column < 0 || cursor.isNull(column) ? null : cursor.getString(column);
    }

    private static long sizeOf(Cursor cursor) {
        int column = cursor.getColumnIndex(OpenableColumns.SIZE);
        return column < 0 || cursor.isNull(column) ? 0 : cursor.getLong(column);
    }

    /**
     * Copie {@code uri} dans {@code target} ; {@link ShareIntentRules#OVER_BUDGET}
     * s'il depasse {@code limit}, {@link ShareIntentRules#UNREADABLE} s'il est
     * illisible. Seule une copie non vide reste sur le disque.
     */
    private static long copyCapped(ContentResolver resolver, Uri uri, File target, long limit) {
        long copied = 0;
        try (InputStream input = resolver.openInputStream(uri); OutputStream output = new FileOutputStream(target)) {
            if (input == null) {
                target.delete();
                return ShareIntentRules.UNREADABLE;
            }
            byte[] buffer = new byte[8192];
            int read;
            while ((read = input.read(buffer)) != -1) {
                copied += read;
                if (copied > limit) {
                    target.delete();
                    return ShareIntentRules.OVER_BUDGET;
                }
                output.write(buffer, 0, read);
            }
            if (copied == 0) {
                target.delete();
            }
            return copied;
        } catch (IOException | RuntimeException e) {
            // Une URI revoquee ou un fournisseur en panne : le fichier est ecarte, les autres partent.
            target.delete();
            return ShareIntentRules.UNREADABLE;
        }
    }

    /** Tout ce qui n'est pas un lot encore utile : les partages lus, et ceux d'un processus qui n'est plus. */
    private void deleteLeftovers() {
        File[] children = incomingDirectory().listFiles();
        if (children == null) {
            return;
        }
        Set<String> alive = batches.alive();
        for (File child : children) {
            if (!alive.contains(child.getName())) {
                deleteTree(child);
            }
        }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                deleteTree(child);
            }
        }
        file.delete();
    }
}
