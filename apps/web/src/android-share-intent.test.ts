import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SHARE_LIMITS } from '@meeshy/shared/utils/share-limits';
import { describe, expect, test } from 'bun:test';

import { PONT_PARTAGE } from '@/lib/share-incoming/native-inbox';

import { auditShareIntentFilters } from '../scripts/check-android-manifest.mjs';

/**
 * UN CONTENU PARTAGÉ DEPUIS UNE AUTRE APPLICATION ARRIVE DANS LA COQUE ANDROID
 * (#8884).
 *
 * Le manifeste inscrit Meeshy dans la feuille de partage (`SEND`,
 * `SEND_MULTIPLE` — gardé par `scripts/check-android-manifest.mjs`), le pont
 * `MeeshyShareIntentPlugin` copie les contenus et les remet au web
 * (`lib/share-incoming/native-inbox.ts`). La coque ne se compile pas ici : ce
 * témoin lit le Java comme du texte, et garde les noms que les deux moitiés
 * doivent se partager — un nom de méthode qui diverge ne casse rien avant le
 * premier partage, sur un appareil.
 */
const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
const JAVA = join(APP, 'android', 'app', 'src', 'main', 'java', 'me', 'meeshy', 'app');
const lire = (chemin: string) => readFileSync(chemin, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

describe('la coque Android reçoit un partage (#8884)', () => {
  const plugin = lire(join(JAVA, 'MeeshyShareIntentPlugin.java'));

  test('le pont est enregistré avant la construction du pont Capacitor', () => {
    const activite = lire(join(JAVA, 'MainActivity.java'));
    const enregistrement = activite.indexOf('registerPlugin(MeeshyShareIntentPlugin.class)');
    expect(enregistrement).toBeGreaterThan(-1);
    expect(activite.indexOf('super.onCreate(savedInstanceState)')).toBeGreaterThan(enregistrement);
  });

  test('le plugin porte le nom que le web appelle, et ses deux méthodes', () => {
    expect(plugin).toContain(`@CapacitorPlugin(name = "${PONT_PARTAGE}")`);
    expect(plugin).toMatch(/@PluginMethod\s+public void consume\(\s*PluginCall \w+\s*\)/);
    expect(plugin).toMatch(/@PluginMethod\s+public void release\(\s*PluginCall \w+\s*\)/);
  });

  test('il annonce les fichiers AVANT leur copie, et dit chacun dès qu’il est copié (#26812)', () => {
    const intake = plugin.slice(plugin.indexOf('protected void handleOnNewIntent('), plugin.indexOf('public void announce('));
    expect(plugin).toMatch(/@PluginMethod\s+public void announce\(\s*PluginCall \w+\s*\)/);
    expect(intake.indexOf('notifyListeners("shareReceived"')).toBeGreaterThan(intake.indexOf('batches.open('));
    expect(intake).not.toMatch(/copied\([^}]*notifyListeners\("shareReceived"/);
    for (const cle of ['batch', 'files', 'text', 'subject']) expect(plugin).toContain(`announcement.put("${cle}"`);
    expect(plugin).toMatch(/notifyListeners\("sharePiece", \w+, true\)/);
    for (const cle of ['batch', 'file']) expect(plugin).toContain(`event.put("${cle}"`);
    expect(plugin).toContain('file.put("rank"');
    expect(readFileSync(join(APP, 'src', 'lib', 'share-incoming', 'native-inbox.ts'), 'utf8')).toContain("const PIECE_COPIEE = 'sharePiece'");
  });

  test('aucun appel n’attend la copie sur le fil commun des ponts, qu’elle figerait tous (#26812)', () => {
    for (const method of ['announce', 'consume']) {
      const body = plugin.slice(plugin.indexOf(`public void ${method}(`)).split(/@PluginMethod|private void resolveWith/)[0] ?? '';
      expect(body).toContain('resolveWith(');
      expect(body).not.toContain('.get(');
    }
    expect(plugin).toMatch(/private void resolveWith\([^)]*\) \{\s*background\.execute\(/);
  });

  test('#26814 — chaque partage a son lot : `consume` rend celui qu’on lui nomme, `release` n’efface que celui-là, une copie ne supprime que les restes', () => {
    expect(plugin).toContain('batches.consume(call.getString("batch"))');
    expect(plugin).toContain('batches.release(call.getString("batch"))');
    const suppression = plugin.slice(plugin.indexOf('private void deleteLeftovers()'), plugin.indexOf('private static void deleteTree('));
    expect(suppression).toContain('batches.alive()');
    expect(plugin.match(/deleteTree\(/g)).toHaveLength(3);
  });

  test('il réveille le web par l’événement que le web écoute, retenu jusqu’à l’abonnement', () => {
    expect(plugin).toMatch(/notifyListeners\(\s*"shareReceived"\s*,\s*new JSObject\(\)\s*,\s*true\s*\)/);
    expect(readFileSync(join(APP, 'src', 'lib', 'share-incoming', 'native-inbox.ts'), 'utf8')).toContain("const EVENEMENT = 'shareReceived'");
  });

  test('il reçoit l’intent par onNewIntent, ne garde que SEND / SEND_MULTIPLE et neutralise l’intent lu', () => {
    expect(plugin).toMatch(/protected void handleOnNewIntent\(Intent \w+\)/);
    expect(plugin).toContain('ShareIntentRules.isShareAction(');
    expect(plugin).toContain('intent.setAction(Intent.ACTION_MAIN)');
    expect(plugin).toContain('intent.removeExtra(Intent.EXTRA_STREAM)');
  });

  test('il copie hors du fil principal, avec les bornes des règles pures', () => {
    expect(plugin).toContain('executor.execute(copy)');
    expect(plugin).toContain('ShareIntentRules.remainingBytes(');
    expect(plugin).toContain('ShareIntentRules.MAX_FILES');
    expect(plugin).toContain('ShareIntentRules.isAcceptedMime(');
    expect(plugin).toContain('ShareIntentRules.fileNameFor(');
  });

  test('un fichier vide n’occupe pas de place et le premier qui dépasse arrête le partage, comme la PWA (#11142)', () => {
    const copie = plugin.slice(plugin.indexOf('private JSObject copied('), plugin.indexOf('private static String displayNameOf('));
    expect(copie).toContain('ShareIntentRules.verdictOf(size)');
    expect(copie).toMatch(/CopyVerdict\.STOP\)\s*\{\s*break;/);
    expect(copie).toMatch(/CopyVerdict\.SKIP\)\s*\{\s*continue;/);
    expect(readFileSync(join(APP, 'public', 'sw-share-target.js'), 'utf8')).toContain('total + value.size > SHARE_MAX_TOTAL_BYTES) break;');
  });

  test('le partage en attente est publié AVANT que la copie ne réveille le web', () => {
    expect(plugin.indexOf('batches.open(')).toBeGreaterThan(-1);
    expect(plugin.indexOf('batches.open(')).toBeLessThan(plugin.indexOf('executor.execute(copy)'));
  });

  test('la forme remise est celle que le web lit : files[{path,name,mimeType,size}], text, subject', () => {
    for (const cle of ['path', 'name', 'mimeType', 'size']) expect(plugin).toContain(`file.put("${cle}"`);
    expect(plugin).toContain('share.put("files"');
    expect(plugin).toContain('share.put("text"');
    expect(plugin).toContain('share.put("subject"');
  });

  test('les bornes du pont sont celles du service worker de la PWA ET les plafonds communs (D10)', () => {
    const regles = lire(join(JAVA, 'ShareIntentRules.java'));
    const worker = readFileSync(join(APP, 'public', 'sw-share-target.js'), 'utf8');
    const gibibytes = SHARE_LIMITS.maxTotalBytes / (1024 * 1024 * 1024);
    expect(regles).toContain(`MAX_FILES = ${SHARE_LIMITS.maxFiles};`);
    expect(worker).toContain(`SHARE_MAX_FILES = ${SHARE_LIMITS.maxFiles};`);
    expect(regles).toContain(`MAX_TOTAL_BYTES = ${gibibytes}L * 1024 * 1024 * 1024;`);
    expect(worker).toContain(`SHARE_MAX_TOTAL_BYTES = ${gibibytes} * 1024 * 1024 * 1024;`);
  });

  test('le manifeste COMMITÉ inscrit l’app aux partages — la garde du gate, rejouée sur le vrai fichier', () => {
    const manifeste = readFileSync(join(APP, 'android', 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    expect(auditShareIntentFilters({ manifest: manifeste })).toEqual([]);
  });
});
