## La passerelle lit l'aperçu d'un site externe, sous garde SSRF

**Date** : 2026-12-23 · **Issue** : #25968 · **Dimensions** : 1 (Sécurité), 2 (Performance)

### Contexte

Le navigateur ne peut pas lire la page d'une autre origine : sans relais, le web
n'affiche aucun aperçu d'un lien externe. Le porteur a accepté que la passerelle
le lise. Elle demande alors une adresse choisie par un inconnu, depuis le réseau
où vivent la base, Redis et les métadonnées de l'hôte.

### Décision

`GET /api/v1/link-preview?url=` rend titre, description, nom du site et une image
ré-encodée, ou `null`. Le code vit dans `src/services/linkPreview/`.

- **Une adresse IPv6 est refusée sauf dans l'unicast global `2000::/3`**, moins ses
  plages réservées. Les formes qui enveloppent une IPv4 (mappée, compatible,
  NAT64) tombent hors du préfixe : aucune énumération à tenir. L'IPv4 suit une
  liste de plages réservées. UNE adresse non publique refuse le nom entier.
- **La connexion est épinglée** : son `lookup` rend les adresses déjà vérifiées et
  ne résout rien. Un agent par requête, fermé après elle.
- **Chaque redirection repasse par la garde**, trois au plus, jamais de https vers
  http. Une image annoncée en http par une page https se demande en https.
- **La résolution passe par c-ares**, pas par `dns.lookup`, qu'un DNS muet ferait
  tenir un fil du pool libuv partagé par toute la passerelle.
- **`null` ne dit jamais pourquoi** : un refus, un délai et un site muet se
  ressemblent. Seule une adresse mal formée rend 400.
- **Les bornes** : 512 Ko de HTML et 5 Mo d'image, comptés décompressés ; 16 Mpx ;
  6 s pour l'ensemble ; 30 demandes par minute et par compte ; 8 lectures à la
  fois dont 2 par compte ; 2 images transcodées à la fois, une par compte ; image servie de 256 Ko
  au plus.
- **L'adresse ne s'écrit nulle part** : la clé de cache est une empreinte, et
  `redactReaderFileUrl` tait la chaîne de requête de la route dans les journaux.
- **`linkPreviewEnabled` coupé, ou illisible, ne fait partir aucune requête.**

### Alternatives écartées

- **Étendre `agent-illustration.ts`.** Sa garde compte en liste noire (NAT64, 6to4
  et les plages de documentation y passent), et il ne borne pas le corps en flux.
  Il gagnerait à adopter `safeFetch.ts` ; c'est un lot distinct.
- **Servir l'adresse de l'image.** Le navigateur du lecteur l'aurait demandée au
  site, avec son adresse IP.
- **Un cache par compte.** Un lien partagé dans un groupe ferait une requête par
  membre. Le cache est commun, dix minutes ; un compte qui connaît déjà l'adresse
  exacte peut déduire de la vitesse de réponse qu'un autre l'a demandée.

### Conséquences

- **Conversation chiffrée de bout en bout** : demander un aperçu donne à la
  passerelle une adresse tirée du message. Elle ne peut pas le savoir ; c'est au
  client de ne pas appeler la route pour un message chiffré.
- **Le journal d'accès de Traefik** écrirait la chaîne de requête : la route a son
  routeur propre, sans journal, en production, en staging et sur le repli de la
  passerelle absente (`gateway-link-preview`, `gateway-staging-link-preview`).
- **Une image se compte avant de se décoder** (audit du 2026-12-23) : un JPEG
  progressif de 2 647 passes et 176 Ko tenait un cœur 14,6 s sans que le délai de
  `sharp` le voie. Au-delà de 64 passes, il est refusé sur ses octets ; un compte
  ne tient qu'un transcodage et deux lectures à la fois.
- **Un échec passager ne se retient pas** : place refusée ou délai dépassé ne disent
  rien du site, donc n'entrent pas au cache commun.
