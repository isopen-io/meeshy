## 2026-12-10 : Un sticker est une référence à un item de pack, dans l'un de deux formats (#23141)

**Statut** : Accepté par le porteur le 2026-12-10 (milestone #336) ; les quatre points ouverts sont tranchés aux §§ 4 et 8.

**Contexte** : le relevé du 2026-12-09 compte SEPT identités de sticker concurrentes (`emoji`, gabarit nu, `mee.<id>`, `cat.<dossier>.<nom>`, `pack.<slug>.<clé>`, `stickerId` de « Mes stickers », rien pour KLIPY), cinq formats de fichier (PNG, APNG, GIF, SVG, `.lottie`) et un envoi qui téléverse une image PNG de 512 px à CHAQUE sticker. Le porteur a tranché le 2026-12-10 :
- Mee, Meo et Mee & Meo sont des PACKS, pas des types ; « instant », « duo »… sont des choses qu'un pack contient.
- Chaque élément a une sémantique claire, et un tiers doit pouvoir produire tout ce que Meeshy produit.
- Tous les packs sont, pour le moment, publiés par l'éditeur Meeshy et gratuits, comme les packs de décoration.
- Tout se ramène à DEUX formats de base, et l'on communique par RÉFÉRENCE, y compris pour les stickers du clavier.

### 1. Le vocabulaire — un mot, un sens

| mot | ce que c'est | ce que ce n'est pas |
|---|---|---|
| **Éditeur** | qui publie un pack (`PackPublisherRef`, `pack-publisher.ts`). Aujourd'hui : Meeshy pour tous les packs, plus chaque utilisateur pour son pack personnel. | un format, un genre |
| **Pack** | un ensemble d'items d'un éditeur, dans le domaine `sticker` du moteur des packs (`content-pack.ts`) : slug, noms en sept langues, prix (`null` = gratuit), statut. | une famille de sticker. Mee, Meo, Mee & Meo et chaque dossier du catalogue sont des packs Meeshy comme les autres. Un Instant Mee est un item du pack `mee` (ou `meo`) à zones de texte, un duo est un item du pack `mee-et-meo` combinable. |
| **Item** | un sticker d'un pack : clé, titre, emoji de repli, sens (humeur, mots-clés), UN actif, et ses capacités. | |
| **Actif** | le fichier qui dessine l'item, dans l'un des deux formats, adressé par son SHA-256 (`/api/v1/pack-assets/<sha16>.<ext>`), immuable, mis en cache pour toujours. | une URL, un chemin |
| **Capacité** | ce qu'un item SAIT faire, propriétés indépendantes et cumulables : **animé** (lu dans l'actif, jamais déclaré), **à zones de texte** (0 à 3 zones que l'expéditeur remplit : c'est ce qu'on appelait un « Instant » ou un « gabarit »), **combinable** (une table de partenaires et de fusions : c'est ce qu'on appelait un « duo »). | un type exclusif. Un « Mee instant » est un item du pack Mee à zones de texte ; un duo de tiers est un item combinable d'un pack de tiers. |
| **Référence** (`StickerRef`) | ce qu'un message, une scène ou une réaction transporte : `{ pack, key, sha256, slots? }`. | l'image |

### 2. Deux formats de base, et rien d'autre de stocké ni de transmis

| format | pour quoi | qui le produit |
|---|---|---|
| **`.lottie`** (dotLottie) | tout ce qui est DESSINÉ : vectoriel, fixe ou animé, avec zones de texte remplaçables | Meeshy (Mee, Meo, Mee & Meo et leurs Instants, catalogue, gabarits) et les illustrateurs tiers |
| **`.webp`** | tout ce qui est une IMAGE : fixe ou animée, avec transparence | les photos, « Mes stickers », les stickers et Genmoji du clavier, les packs raster de tiers. Un PNG, GIF, APNG, HEIC ou JPEG reçu est converti en WebP à l'ingestion, une fois. |

Deux références n'ont AUCUN fichier, et ne sont donc pas un troisième format :
- **l'emoji** : pack `emoji`, clé = ses points de code en hexadécimal minuscule séparés par « - » (`1f44d-1f3fd`) ; le glyphe du système le dessine ;
- **KLIPY** : pack `klipy`, clé = l'identifiant KLIPY. Le fichier reste chez KLIPY, qui exige d'être appelé par le client et interdit le réhébergement (#22989).

Disparaissent : le PNG stocké, l'APNG, le GIF stocké, le SVG (voir § 8 pour la transition des 407 stickers du catalogue) et le dessin par le code des gabarits (voir § 8).

### 3. La référence

```ts
type StickerRef = {
  pack: string;        // slug du pack : 'mee', 'meo', 'mee-et-meo', 'meeshy-instants', 'meeshy-fait-main'…, 'user', 'emoji', 'klipy', ou le slug d'un tiers
  key: string;         // clé de l'item dans son pack
  sha256?: string;     // empreinte de l'actif — OBLIGATOIRE dès que l'item a un fichier, posée par la PASSERELLE à l'admission (jamais par le client)
  slots?: Record<string, string>; // les textes des zones, si l'item en a
};
```

- **Les slugs de pack sont ceux du moteur des packs**, déjà uniques et sans point (`PACK_SLUG_PATTERN`). `user`, `emoji` et `klipy` deviennent des slugs réservés (`PACK_ROUTE_SEGMENTS` ou équivalent) : aucun tiers ne peut les prendre.
- **La clé** suit `STICKER_ITEM_KEY_PATTERN`, élargi aux points pour les clés de gabarit (`location.pill`) et à la casse pour KLIPY. Aucune clé ne contient `/`, `..`, ni ne commence par `.`.
- **L'empreinte fige l'item** : un éditeur qui remplace un actif approuvé ne change aucun message déjà envoyé. Le client vérifie l'empreinte de ce qu'il télécharge, et rejette un actif qui ne la tient pas.
- **Aucune autre clé ne passe** : un champ voisin (`fileUrl`, `width`…) est retiré à l'admission, jamais servi.
- Le mouvement de décoration (`pulse`, `float`…) n'est pas dans la référence : c'est une propriété de l'objet POSÉ sur une scène, pas du sticker.

### 4. « Mes stickers » et les stickers du clavier

- Chaque utilisateur a UN pack personnel, publié par lui, privé, slug `user`. La clé d'un item est formée des 32 premiers caractères de son empreinte : la référence ne contient aucun identifiant d'auteur, donc un sticker personnel transféré ne révèle pas son créateur.
- **Un sticker du clavier (Genmoji, Memoji, sticker de Photos sur iOS ; `commitContent` sur Android) devient un item de ce pack** : converti en WebP, empreinte calculée par le client, actif téléversé UNE fois (la passerelle répond « déjà là » si l'empreinte existe), puis envoyé par référence. Le même Genmoji renvoyé dix fois ne téléverse rien après le premier envoi. Le HEIC d'origine reste sur l'iPhone pour qu'on puisse le recopier dans le clavier ; un « Copier » vers une autre app produit un PNG local, jamais stocké.
- **Un Genmoji tapé au milieu d'une phrase part en message à part** (décision porteur du 2026-12-10) : le texte part en message texte, chaque sticker du clavier en message sticker par référence, dans l'ordre de la saisie. Aucune marque de position dans le texte.
- L'inverse — retrouver les packs Meeshy dans le clavier du système, hors de Meeshy — est un lot séparé (#23186).
- Un destinataire peut ajouter un sticker reçu à son propre pack : l'actif est le même (même empreinte), donc rien n'est retéléversé.

### 5. Le message

- Un message sticker est de type `sticker` : il porte UNE `StickerRef` et AUCUNE pièce jointe. Aucun octet n'est téléversé à l'envoi d'un sticker d'un pack.
- La passerelle ADMET la référence : le pack existe et l'expéditeur le possède (gratuit ⇒ tout compte inscrit), l'item existe, et elle pose `sha256` depuis son index. Pour le pack `user`, l'actif doit déjà être dans le magasin. Toute autre forme est refusée.
- Les textes des zones et la description d'un Genmoji sont recopiés dans `content` (hors E2EE) : ils sont traduits (Prisme), cherchables, résumés dans la notification et signalables.
- **E2EE** : la référence voyage dans la charge chiffrée. Un item d'un pack PUBLIC (Meeshy, tiers, emoji, KLIPY) se télécharge par son empreinte, sans rien révéler de plus que le téléchargement lui-même. Un item du pack `user` dans une conversation chiffrée voyage comme une pièce jointe chiffrée : le serveur ne voit jamais l'image en clair.
- Les clients mettent en cache les actifs par empreinte, sans expiration. Les packs « embarqués » (Mee, Meo, Mee & Meo) sont un cache PRÉ-REMPLI à l'installation de l'app, et non une autre sorte de pack.

### 6. Ce qu'un tiers peut produire

Le manifeste de proposition (`sticker-pack.ts`) exprime tout ce qu'un pack Meeshy exprime : actifs `.lottie` ou `.webp`, zones de texte (`StickerTextZone`, mises en page par `layoutStickerText`), combinaisons, sens (humeur, mots-clés en sept langues). Un pack Meeshy n'a aucun pouvoir qu'un tiers n'aurait pas. Seuls l'éditeur et le prix les distinguent, et aujourd'hui tous les packs sont publiés par Meeshy et gratuits.

### 7. Une seule source, trois miroirs

- `packages/shared/types/sticker-ref.ts` : le type, `parseStickerRef`, la clé d'un emoji, la liste des slugs réservés.
- `packages/shared/fixtures/sticker-ref/` : des vecteurs écrits à la main (lecture, refus, clé d'emoji dans les deux sens), rejoués à l'identique par le web, `MeeshySDK` et `apps/android`.
- La table de correspondance des anciennes identités sert à la SEULE migration, côté passerelle. Aucun client n'en a de copie.

### 8. Transition et migration

- **Les gabarits** (`StickerTemplateCatalog`, 12 entrées) deviennent des items `.lottie` à zones de texte du pack `meeshy-gabarits`. C'est la condition des deux formats : le texte y est mis en page par `layoutStickerText`, la même loi que pour les Instants.
- **Les 407 stickers du catalogue sans film** (#22870–#22872) sont servis en `.webp` rendu depuis leur SVG jusqu'à ce qu'ils aient leur film. Le SVG ne voyage plus.
- **Migration** : UNE migration réécrit `Message.metadata.sticker` en `StickerRef` (`mee.mee-coucou` → `{ pack: 'mee', key: 'mee-coucou' }` ; `mee.instant-soleil` → le pack, `mee` ou `meo`, dont le dossier du catalogue contient `instant-soleil` ; `cat.<dossier>.<nom>` → le pack de ce dossier, gabarit nu → `meeshy-gabarits`, `emoji` → `emoji`, `stickerId` → `user` + empreinte de son fichier). Elle est idempotente, refuse en le comptant ce qu'elle ne sait pas réécrire (jamais en silence), et se joue en staging d'abord. En PRODUCTION, elle attend le feu vert du porteur et une sauvegarde vérifiée.
- Pas de rétrocompatibilité côté client (décision porteur du 2026-12-09) : une version minimale invite à mettre à jour.

**Conséquences** : un sticker envoyé coûte quelques dizaines d'octets au lieu d'un PNG de 512 px. Un actif se télécharge une fois par appareil, quel que soit le nombre de messages qui le citent. L'image web et la coque perdent les 141 Mo du catalogue (#23145). Un tiers produit avec le même format que Meeshy.
