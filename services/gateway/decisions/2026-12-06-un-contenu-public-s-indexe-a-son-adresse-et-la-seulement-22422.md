## Un contenu public s'indexe à son adresse, et là seulement (2026-12-06, #22422, directive #21168)

### Contexte

La directive #21168 (2026-11-30) a ouvert les contenus publics aux moteurs : `robots.txt` autorise `/post`, `/feeds/post`, `/reel`, `/story`, `/mood` à tous les robots et garde `/l/` fermé. Mais rien ne s'indexait. Un moteur recevait la coquille de l'application, sans texte : les routeurs Traefik `*-content-unfurl` et le relais nginx ne connaissaient que les robots d'aperçu des messageries. Et la page de la passerelle (`GET /posts/:postId/og`, décision du 2026-11-17, #3673) portait `noindex, nofollow` en balise et en en-tête pour toute page, contenu public compris, sans adresse canonique ni donnée structurée.

### Décision

1. **Qui est indexé.** La page d'un contenu que la loi de lecture anonyme sert (`isServableToAnonymous` : public, vivant, auteur actif, original public), servie à SON adresse (`GET /posts/:postId/og`, donc `/post|reel|story|mood/<id>` et les formes anciennes, qui désignent toutes l'adresse canonique), sur un déploiement indexable. Elle dit `index, follow, max-image-preview:large`.
2. **Qui ne l'est pas.** Tout le reste garde `noindex, nofollow` :
   - un contenu non servable, inconnu ou illisible : la page générique, la même pour tous, sans adresse canonique ni donnée structurée ;
   - toute page servie à `/l/<jeton>` (`GET /tracking-links/:token/og`), même vers un contenu public : un lien suivi compte ses ouvertures. Elle garde `og:url` = `/l/<jeton>` et désigne le contenu par `<link rel="canonical">` ;
   - l'invitation `/chat/<lien>`, l'affiliation, la fiche `/u/<pseudo>` ;
   - tout le staging et tout déploiement local.
3. **Une décision, un champ, un endroit.** `LinkUnfurl.indexable` est fail-closed : seul `true` ouvre la page, un champ absent la ferme. `unfurlRobotsDirective` en tire la balise `robots` ET l'en-tête `X-Robots-Tag` de la même page (`pageHeaders`, `routes/links/unfurl.ts`). `atTrackingAddress` le remet à `false` pour toute page servie à l'adresse suivie.
4. **Un déploiement est indexable** quand son origine publique (`FRONTEND_URL`) est en `https`, n'est ni locale ni un hôte `staging.…`, et que `MEESHY_ENV` ne vaut pas `staging` (`contentIndexingEnabled`). Aucune variable nouvelle : le compose de production de l'hôte ne se resynchronise pas (#10196), et un drapeau à poser n'y arriverait pas. Le staging porte déjà `MEESHY_ENV=staging` et son hôte.
5. **Ce que la page indexable dit de plus, et rien d'autre.** `<link rel="canonical">` ; `article:published_time` et `article:author` pour un `og:type=article` ; une seconde `og:image` carrée 1200 × 1200 (`og.png?…&f=square`) après la large ; un bloc `application/ld+json` : `SocialMediaPosting` (post, story, humeur) ou `VideoObject` quand le premier média qui se montre est une vidéo. Le bloc redit ce que la carte sert déjà (titre, texte servi par le Prisme du robot, auteur, images, `og:video`). `contentUrl` n'existe que si `og:video` est émis. Aucun compteur, commentaire, audience ni coordonnée : `structuredData.ts` n'a pas de champ pour eux. Le JSON est échappé (`<`, `>`, `&`, U+2028, U+2029) : un texte ne referme pas la balise.
6. **Deux données nouvelles quittent la passerelle** : la date de publication (`Post.createdAt`, chargée par le `select` de l'aperçu) et l'adresse de la fiche de l'auteur (`/u/<pseudo>`). La lecture anonyme `GET /posts/:postId` sert déjà les deux.

> **Date retirée par décision porteur du 2026-12-06 (#22628).** La page publique d'un contenu et son image d'aperçu ne montrent PAS la date : `article:published_time`, `datePublished` (`SocialMediaPosting`) et `uploadDate` (`VideoObject`) ne sont plus émis, et `Post.createdAt` n'est plus chargé par le `select` de l'aperçu — la seule donnée nouvelle qui quitte la passerelle au titre du § 5–6 est l'adresse de la fiche de l'auteur. Google recommande `uploadDate` pour une `VideoObject` ; on l'enlève quand même, c'est la décision (la vidéo peut perdre son éligibilité aux résultats enrichis vidéo, pas son indexation). À la place, la page et l'image montrent l'AUTEUR — son avatar, sa décoration d'avatar, la pastille de son humeur publique et vivante, son nom — et aucun compteur ni bouton d'action.
7. **L'image composée suit la page.** `GET /posts/:postId/og.png` ne porte plus `X-Robots-Tag: noindex` sur un déploiement indexable : un `noindex` la retirerait de `max-image-preview` et des résultats enrichis. Elle le garde ailleurs.
8. **Le routage : deux listes nommées.** Les robots d'aperçu (`SHARE_PREVIEW_BOT_AGENTS`) sur tous les routeurs `*-unfurl`. Les moteurs (`SEARCH_ENGINE_BOT_AGENTS` : googlebot, google-inspectiontool, bingbot, applebot, duckduckbot, yandexbot, baiduspider) sur le SEUL routeur `*-content-unfurl` et le seul relais nginx des adresses de contenu. Un moteur ne reçoit jamais la page d'une invitation, d'un lien suivi, d'une affiliation ou d'une fiche. Les noms sont ceux de robots : `yandexbot`, pas `yandex`, pour laisser le navigateur et l'application Yandex à l'application.

### Conséquences

- Un moteur et un humain reçoivent deux documents à la même adresse (rendu dynamique). La réponse porte `Vary: User-Agent` et un cache partagé d'une minute (#20211) : un contenu passé en privé sort de la page à la requête suivante, et de l'index au prochain passage du moteur, qui lit alors `noindex`.
- Une story indexée expire : sa page redevient générique et `noindex`. Tant qu'elle vit, sa directive annonce sa fin (`unavailable_after: <expiration ISO 8601>`, décision porteur du 2026-12-18, #22435). Aucun compte X de la marque n'est annoncé (`twitter:site` absent) tant qu'il n'existe pas.
- `twitter:site` n'est pas émis : le dépôt ne déclare aucun compte de marque. `hreflang` non plus : la langue de la page se lit sur `Accept-Language` à une seule adresse.
- Aucun sitemap ne liste les contenus : un moteur les découvre par les liens. C'est un lot à part.

### Alternatives écartées

- **Un drapeau d'environnement `CONTENT_UNFURL_INDEXABLE=true`** posé dans le compose de production : plus strictement fail-closed, mais muet tant que le compose de l'hôte n'est pas resynchronisé à la main (#10196).
- **Indexer la page servie à `/l/<jeton>`** : un moteur ouvrirait le lien et compterait des clics ; `robots.txt` le ferme déjà.
- **Donner les moteurs à tous les routeurs `*-unfurl`** : la page d'une invitation ou d'une fiche est `noindex`, un moteur n'y gagnerait rien et y perdrait l'application.
