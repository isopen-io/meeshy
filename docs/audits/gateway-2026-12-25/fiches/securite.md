# Sécurité applicative

1 fiches. Chaque fiche se suffit : preuve, étapes, code, témoin, risque.

## securite-4 · `GET /attachments/:attachmentId` rend un 500 mal formé, annoncé cachable un an, pour tout fichier dont le nom sort du latin-1

**Gravité** : majeur · **Effort** : S · **État au 2026-12-25** : corrigé (eba8f1224c6) · **Issue** : #26483

**Où** : `src/routes/attachments/download.ts:759`, `src/routes/attachments/download.ts:590`, `src/routes/attachments/download.ts:597`, `src/routes/attachments/download.ts:606`

**Vérifié dans le code** : services/gateway/src/routes/attachments/download.ts:597 et 765-767 : le nom de repli est en ASCII pur, le vrai nom part par filename*, SVG compris ; l.730 : une erreur de lecture passe en no-store.

### Preuve

CODE. Le commentaire l.757 dit « Keeps the result ASCII-only », mais l.761 fait `name.replace(/[\x00-\x1f\x7f"\\;]/g, '_')`. Tout caractère non ASCII passe donc dans `Content-Disposition: inline; filename="…"`. Node refuse un en-tête au-delà de U+00FF.

EXÉCUTION du vrai `registerDownloadRoutes` en HTTP (<banc>/securite/entete.ts, node v22.24.0) :
- `rapport.pdf` ⇒ 200 ;
- `résumé.pdf` ⇒ 200, nom ASCII de repli abîmé ;
- `文件.pdf` et `l’été.pdf` (apostrophe typographique) ⇒ `HTTP/1.1 500`, avec `cache-control: private, max-age=31536000, immutable`, `content-length: 7` et un corps JSON de 130 octets : `{"error":"Internal Server Error","message":"Invalid character in header content [\"content-disposition\"]","code":"ERR_INVALID_CHAR"}`.
La longueur annoncée ne correspond pas au corps, donc le client échoue à lire la réponse.

Le nom est stocké brut au dépôt (UploadProcessor.ts:448, `originalName: file.filename`).

CORRECTIF VÉRIFIÉ : avec la nouvelle expression, les six noms d'essai (accent, chinois, apostrophe typographique, guillemets, émoji) passent `http.validateHeaderValue`.

### Effet

Un fichier nommé en arabe, chinois, russe ou avec un émoji ne s'ouvre pas par cette adresse. Une capture d'écran macOS en français (« Capture d’écran … ») non plus. iOS l'appelle pour la composition de fichiers, le fond de conversation et le Kernel. L'erreur porte un cache d'un an et montre un message interne.

### Correctif

Une ligne, `src/routes/attachments/download.ts:759-762` :
```ts
// AVANT
function sanitizeAsciiFilename(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\x00-\x1f\x7f"\\;]/g, '_');
}
// APRÈS
function sanitizeAsciiFilename(name: string): string {
  return name.replace(/[^\x20-\x7e]|["\\;]/g, '_');
}
```
Le vrai nom reste servi : l.606 envoie déjà `filename*=UTF-8''…`. Pour la branche SVG (l.597), qui ne l'envoie pas, ajouter `; filename*=UTF-8''${utf8Filename}` à la fin de la valeur : sans cela, un SVG au nom non latin se téléchargerait sous « __.svg ».

### Pourquoi cette solution

L'expression autorise une plage au lieu d'énumérer des interdits : elle fait ce que le commentaire promet, pour tout nom. Même coût d'exécution. Écartés : renommer au dépôt, qui perd le nom affiché et ne répare pas les fichiers déjà stockés ; retirer `filename=`, qui casse les clients qui ignorent `filename*`.

### Témoin à écrire

`src/__tests__/unit/routes/attachments-by-id-stream.test.ts` : pour `文件’.pdf`, `GET /attachments/:id` ⇒ 200, `content-disposition` en ASCII pur, et `filename*=UTF-8''%E6%96%87…` présent. Rouge aujourd'hui (500). Le cas existant `filename="clip.mp4"` (l.193) reste vert. Rejouer aussi `attachments-download.test.ts`.

### Risque et compatibilité

Un client qui ne lit que `filename=` verra `r_sum_.pdf` au lieu de `résumé.pdf`. Les navigateurs courants et URLSession lisent `filename*`. Les réponses déjà en erreur dans un cache client expirent avec lui.
