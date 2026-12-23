# Imager, vue finale

Contrat commun d'iOS, d'Android et du web pour l'atelier « Imager » (#25964 ; iOS #25966, Android #25967, web #25965). Il dit ce que l'atelier montre, quand, et avec quels mots. L'état des tâches vit dans les issues.

**Principe.** L'atelier ne montre que les réglages utiles à la carte affichée, un à la fois. Aucune fonction n'est retirée : elle apparaît quand elle a un effet.

Les lois se rejouent sur les vecteurs partagés de `packages/shared/fixtures/imager/` :

| Fichier | Loi | Web | iOS (MeeshySDK) | Android (`:core:model`) |
|---|---|---|---|---|
| `facets.vectors.json` | sections, facettes, toucher | `lib/export/imager-facets.ts` | `ImagerFacets` | `ImagerFacets` |
| `parts.vectors.json` | exporter en tout ou partie | `lib/export/imager-parts.ts` | `ImagerParts` | `ImagerParts` |
| `link.vectors.json` | lien : détection, formes, texte | `lib/export/imager-link.ts` | `ImagerLink` | `ImagerLink` |
| `identity.vectors.json` | nommer un auteur, ou le taire | `lib/export/imager-identity.ts` | `ImagerIdentity` | `ImagerIdentity` |
| `kind.vectors.json` | type du contenu | `lib/export/imager-kind.ts` | `ImagerKind` | `ImagerKind` |
| `clip.vectors.json` | extrait d'un son ou d'une vidéo | `lib/export/imager-clip.ts` | `ImagerClipLaw` | `ImagerClipLaw` |
| `framing.vectors.json` | cadrage | `lib/export/message-card-framing.ts` | `MessageCardFraming` | `CardFraming` |

## 1. L'écran

De haut en bas, et rien d'autre :

1. **Barre** : fermer · au hasard · « ⋯ » (Tous les styles ; Utiliser comme format par défaut, seulement si le format diffère de celui enregistré).
2. **Aperçu** : il prend toute la place libre. Toucher une partie ouvre la facette qui la règle. Glisser et pincer un visuel le cadrent.
3. **Une rangée de réglages** : celle de la facette ouverte. Une seule, à défilement horizontal. Jamais deux rangées empilées.
4. **Une rangée de facettes** : des puces, celles de la section ouverte. Une section à une seule facette n'en montre pas.
5. **Barre de sections** : cinq au plus, glyphe et mot.
6. **Sortie** : Image · GIF · Vidéo (seulement si plus d'une sortie est offerte), Partager, Enregistrer.

À l'ouverture : section Style, facette Modèles. Rouvrir une section rend sa dernière facette, si elle est encore offerte. Changer de facette ne déplace jamais l'aperçu : la zone des réglages garde sa hauteur.

## 2. Sections et facettes

| Section | Facette | Réglages | Offerte si |
|---|---|---|---|
| Style | `models` | maquettes, « Combinaisons » en fin de rangée | toujours |
| | `palette` | couleurs | toujours |
| | `backdrop` | photo ou vidéo choisie : choisir, changer, recadrer, voile, retirer | toujours |
| | `typeface` | polices | toujours |
| | `connector` | liaisons (11) | une citation est peinte |
| | `decor` | centré, cadre, ornement | toujours |
| Contenu | `compose` | composition d'un commentaire (modes, réponses, tête) | la demande en porte une |
| | `parts` | citation, texte, médias, lien, puis titre, date, heures | toujours |
| | `kind` | type du contenu : rien, le mot, l'icône, les deux | la carte montre une publication ou un commentaire |
| | `names` | l'auteur de la réponse : nom, pseudo, Anonyme, flouté, barré, particules, sans auteur ; puis l'auteur du média | toujours |
| | `quotedName` | les mêmes sept traitements pour l'auteur cité | une citation est peinte |
| | `signature` | noms au-dessus ou à la fin | noms affichés |
| | `language` | comme je le lis, puis les langues | deux langues au moins |
| Médias | `mediaPlace` | au-dessus, en dessous, à gauche, à droite, en fond ; un son seul : au-dessus, en dessous, en fond | un visuel ou un son |
| | `arrangement` | mosaïque, une seule, vague, grande, zigzag | deux visuels gardés, hors fond |
| | `pick` | vignettes : garder ou retirer un visuel ; choisir celui qui se montre si la carte n'en montre qu'un | deux visuels, gardés ou retirés |
| | `framing` | curseur de zoom, recentrer ; l'aperçu passe en mode cadrage | un visuel recadré (pas un sticker) |
| | `sound` | style du son, transcription, minuteur, police de la transcription | un son |
| | `clip` | tout, une durée ou une part, et deux poignées sur la bande | sortie animée et un média |
| Lien | `linkForm` | contenu Meeshy (s'il en est un), dans le texte, pastille, carte, bannière, fond | un lien est peint |
| | `linkPlace` | au-dessus ou en dessous du texte | forme autre que « dans le texte » |
| Format | `aspect` | ajusté, story, portrait, carré, paysage | toujours |
| | `header` | sens du titre et de la date | titre ou date peints |
| | `tilt` | droit, penché à gauche, à droite | toujours |
| | `scroll` | vitesse et durée | le texte défile |

Les faits décrivent la carte **peinte**, éléments masqués déjà retirés. `visuals` compte les visuels gardés avec la réponse, `withdrawn` ceux que « Choix » a retirés ; le média de tête d'un commentaire se cadre, mais ne compte dans aucun des deux. Une facette qui n'est plus offerte cède à la première de sa section, puis aux modèles.

Une rangée qui porte plusieurs familles de réglages (son, décor, éléments) les sépare d'un trait vertical, sans titre intermédiaire. Un réglage sans effet dans l'état courant n'y figure pas.

## 3. Exporter en tout ou partie

Citation, texte, médias et lien se masquent d'un toucher. Il reste toujours un élément du corps (texte, média ou lien) : la puce du dernier est inerte et le dit au lecteur d'écran. Un texte seul n'offre rien à masquer. Ces choix valent pour l'ouverture en cours : ils n'entrent pas dans le format par défaut.

## 4. Lien

Le premier lien de la réponse s'image. Peint à part, il quitte le texte. Une seule règle de protection : celle du contenu qui le porte — un contenu qui ne s'image pas n'image pas son lien, et aucun aperçu n'est demandé.

L'aperçu (titre, résumé, image) d'un site externe se charge dès qu'il existe : `LinkPreviewStore` sur iOS et Android ; sur le web, la passerelle (`GET /link-preview`, #25968), jamais pour une conversation chiffrée de bout en bout ni quand `linkPreviewEnabled` est coupé. Un contenu Meeshy PUBLIC se lit par sa propre route. Il arrive **après** la première peinture et ne la retarde jamais ; un export demandé avant son arrivée l'attend 2 s au plus.

Cotes, en pixels d'une carte de 1080 de large. `W` = largeur de la colonne de la réponse. L'encre du titre est `replyInk`, celle des autres lignes `quoteInk`, le panneau `quotePanel`, l'accent `accent`. En arabe tout se retourne.

| Forme | Dessin |
|---|---|
| Contenu | la carte d'une conversation et d'une scène, largeur `W`, coins 32. Le visuel du contenu à son rapport (4:5 à 16:9 ; 2:3 pour un réel ou une story) ; voile du haut : avatar 56, nom 600/28, pastille du type (icône et mot) ; voile du bas : ♥ et favoris, chiffres seuls. Dessous, le texte servi 500/30 sur trois lignes, marge 28. Sans visuel : le bandeau de l'auteur, puis le texte sur six lignes, sur `quotePanel`. Le visuel ne prend jamais plus de 62 % de la hauteur utile. Une vidéo porte son triangle et sa durée, un son son lecteur |
| Pastille | hauteur 76, coins 38, marge 28 ; glyphe de chaîne 34 (accent), espace 16, une ligne 600/30 : titre d'aperçu, sinon adresse ; largeur au plus juste, bornée à `W` |
| Carte | hauteur 184, coins 32, largeur `W` ; carré de 184 au départ : image couvrante, sinon monogramme 800/72 sur l'accent ; marge 28 ; titre 700/34 sur deux lignes, puis détail 400/26 et hôte 600/26, une ligne chacun, tant qu'ils tiennent |
| Bannière | largeur `W`, coins 32 ; image en tête, hauteur `W` × 0,525 ; dessous, marge 28 : hôte 600/26, titre 700/36 sur deux lignes, détail 400/28 sur deux lignes |
| Fond | l'image couvre la carte sous le voile d'un média en fond ; la pastille reste dans la colonne |

Le bloc se pose contre le texte, à 28 de lui : sous lui par défaut, ou au-dessus. Les médias restent à l'extérieur. Contenu, bannière et fond se cadrent comme un visuel.

**Le lien ne pousse jamais le texte hors de la carte.** `place` = hauteur utile, moins l'en-tête, le héros, les noms, la liaison, les médias et le texte au plancher de ses polices (deux lignes citées, une ligne de réponse). L'image de la bannière prend le plus petit de `W` × 0,525, de 42 % de la hauteur utile et de `place` moins le texte de la bannière. La carte de contenu, forme par défaut d'un contenu Meeshy, réduit d'abord son visuel, jamais sous 320 ; à défaut elle se peint en carte. Elle ne porte ni l'heure relative (elle serait fausse demain), ni l'état du lecteur (aimé, vu, gardé), ni aucune commande. Sous 120 de haut, la bannière se peint en carte ; une carte qui n'a pas ses 184 se peint en pastille. Le carré de tête et l'image de bannière n'arrondissent que les coins qui touchent le bord du panneau. L'hôte ne se répète pas quand il est déjà le titre. Dans une maquette centrée, la pastille se centre ; le texte d'une carte ou d'une bannière reste aligné au départ.

## 5. Cadrage

Zoom ×1 à ×4 et point focal, pour toute photo, vidéo (son affiche et chacune de ses images), pochette, bannière de lien et fond. Glisser, pincer, double toucher pour recentrer ; au clavier, flèches pour déplacer, + et − pour zoomer, 0 pour recentrer ; au lecteur d'écran, un curseur de zoom et des actions nommées. Un geste bute sur le bord avec un retour haptique. Le cadrage vaut pour l'ouverture en cours.

## 6. Ouvrir vite, et faire taire

- **Une seule porte.** Tout point d'entrée passe par elle et ouvre le même atelier ; une garde de source le vérifie sur chaque plateforme.
- **Elle coupe ce qui joue** avant de paraître : vidéos, sons, scènes, stories. La lecture ne reprend pas seule à la fermeture, sauf une surface que la feuille recouvrait et qui gère déjà sa pause (story, réel).
- **Elle paraît tout de suite.** La première peinture prend ce qui est en mémoire — texte, affiche, vignette, image d'attente d'une œuvre. Le reste arrive ensuite, sans effacer l'aperçu. Aucun indicateur d'attente ne remplace une carte déjà peinte.
- **Elle attend un fait, pas une durée** : la fin de la fermeture précédente, jamais un sondage.

## 7. Nommer un auteur, ou le taire

Un traitement par bloc : la réponse et la citation ont chacune le leur, et une composition de commentaire l'applique à chaque ligne du bloc (tout le fil suit la citation). L'auteur du média suit le bloc auquel le média appartient.

**Un nom masqué n'est pas dans l'image.** Flouté, barré ou en particules, le peintre reçoit le mot « Anonyme », jamais le nom : un flou se défait, et une longueur se devine. L'avatar, le pseudo, l'arobase et l'auteur du média suivent. Le texte alternatif, le nom du fichier et le texte partagé aussi.

| Traitement | Dessin (`h` = hauteur de ligne du nom, `w` = largeur du mot « Anonyme ») |
|---|---|
| Flouté | le mot peint puis flouté, rayon `h` × 0,28, dans un cadre qui déborde de `h` × 0,3 |
| Barré | une barre pleine à l'encre du nom, hauteur `h` × 0,72, coins 6 ; le mot dessous n'est pas peint |
| Particules | les grains de la loi (`maskParticles`) à l'encre du nom, sur `w` × `h` |

Un format enregistré avant se relit : noms masqués → sans auteur, anonymat → Anonyme, pseudos → pseudo, sinon nom. Le filigrane reste signé de qui exporte. Une mention écrite DANS le texte n'est pas un nom d'auteur : elle reste, et « Texte » la masque.

## 8. Le type du contenu

Une pastille en tête de carte, au départ, au-dessus de l'en-tête : Post, Réel, Story, Humeur ou Commentaire. Hauteur 52, coins 26, marge 20, glyphe 28 (accent), espace 12, mot 600/26 à l'encre `quoteInk`, fond `quotePanel`. À 28 de ce qui suit. Les mots et les glyphes sont ceux de la carte de contenu. Rien par défaut.

## 9. Sons et vidéos, en partie ou en entier

La vidéo (ou le GIF) rend **tout le média par défaut**, ou une durée (5 s, 15 s, 30 s, 1 min), une part au-delà d'une minute (1/4, 2/4, 3/4), ou un passage tiré par deux poignées sur la bande. Un GIF tient en six secondes. La bande se lit au clavier et au lecteur d'écran (deux curseurs, début et fin). L'aperçu joue le passage choisi, son compris. L'export montre sa progression et s'annule ; il écrit au fil de l'eau, sans garder les images en mémoire.

**Un son** garde ses quatre lecteurs (onde, spectre, pastille, étiquette), sa transcription et son minuteur ; il se pose au-dessus, en dessous, ou **en fond** : le lecteur couvre alors toute la carte sous le voile, le texte par-dessus. **Une vidéo en fond** couvre toute la carte et y joue, cadrée ; le voile garde le texte lisible sur chaque image, pas seulement sur l'affiche.

Le lecteur en fond, sur une carte `w` × `h` : **onde**, des barres en miroir de bord à bord, hauteur `h` × 0,5, centrées ; **spectre**, des barres de bord à bord montant du bas, hauteur `h` × 0,6 ; **pastille**, un disque à l'accent, rayon 0,34 × le petit côté, centré, avec son triangle ; **étiquette**, le nom du son en 700, corps `w` × 0,12, quatre lignes au plus, au départ, centré en hauteur. La durée se lit en 600/30 dans la marge du bas, à la fin. Pendant l'export, les barres jouées prennent l'accent. Un visuel ET un son : le visuel couvre la carte, le lecteur reste dans la colonne.

**Une publication, un réel ou une story composés** arrivent rendus en un fichier : c'est leur média, placé et découpé comme une vidéo ordinaire, fond compris. Le héros en tête de carte reste réservé au support d'un commentaire.

## 10. Les mots

| Clé | fr | en | es | pt | de | it | ar |
|---|---|---|---|---|---|---|---|
| section `style` | Style | Style | Estilo | Estilo | Stil | Stile | النمط |
| section `content` | Contenu | Content | Contenido | Conteúdo | Inhalt | Contenuto | المحتوى |
| section `media` | Médias | Media | Medios | Mídias | Medien | Media | الوسائط |
| section `link` | Lien | Link | Enlace | Link | Link | Link | الرابط |
| section `format` | Format | Format | Formato | Formato | Format | Formato | الشكل |
| `models` | Modèles | Models | Modelos | Modelos | Vorlagen | Modelli | النماذج |
| `palette` | Couleurs | Colors | Colores | Cores | Farben | Colori | الألوان |
| `backdrop` | Fond | Background | Fondo | Fundo | Hintergrund | Sfondo | الخلفية |
| `typeface` | Police | Font | Fuente | Fonte | Schrift | Carattere | الخط |
| `connector` | Liaison | Connector | Unión | Ligação | Übergang | Raccordo | الوصل |
| `decor` | Décor | Decor | Decoración | Decoração | Dekor | Decoro | الزخرفة |
| `compose` | Composition | Layout | Composición | Composição | Aufbau | Composizione | التكوين |
| `parts` | Éléments | Elements | Elementos | Elementos | Elemente | Elementi | العناصر |
| `names` | Auteur | Author | Autor | Autor | Autor | Autore | الكاتب |
| `kind` | Type | Type | Tipo | Tipo | Typ | Tipo | النوع |
| `quotedName` | Auteur cité | Quoted author | Autor citado | Autor citado | Zitierte Person | Autore citato | صاحب الاقتباس |
| `signature` | Signature | Signature | Firma | Assinatura | Signatur | Firma | التوقيع |
| `language` | Langue | Language | Idioma | Idioma | Sprache | Lingua | اللغة |
| `mediaPlace`, `linkPlace` | Place | Position | Posición | Posição | Position | Posizione | الموضع |
| `arrangement` | Agencement | Arrangement | Disposición | Disposição | Anordnung | Disposizione | الترتيب |
| `pick` | Choix | Selection | Selección | Seleção | Auswahl | Selezione | الاختيار |
| `framing` | Cadrage | Framing | Encuadre | Enquadramento | Bildausschnitt | Inquadratura | التأطير |
| `sound` | Son | Sound | Sonido | Som | Ton | Suono | الصوت |
| `clip` | Extrait | Clip | Fragmento | Trecho | Ausschnitt | Estratto | المقطع |
| `linkForm` | Forme | Form | Forma | Forma | Form | Forma | الهيئة |
| `aspect` | Taille | Size | Tamaño | Tamanho | Größe | Dimensione | الحجم |
| `header` | En-tête | Header | Encabezado | Cabeçalho | Kopfzeile | Intestazione | الترويسة |
| `tilt` | Rotation | Rotation | Rotación | Rotação | Drehung | Rotazione | الدوران |
| `scroll` | Défilement | Scrolling | Desplazamiento | Rolagem | Scrollen | Scorrimento | التمرير |
| élément `quote` | Citation | Quote | Cita | Citação | Zitat | Citazione | الاقتباس |
| élément `text` | Texte | Text | Texto | Texto | Text | Testo | النص |
| nom `name` | Nom | Name | Nombre | Nome | Name | Nome | الاسم |
| nom `handle` | Pseudo | Username | Usuario | Usuário | Benutzername | Nome utente | اسم المستخدم |
| nom `anonymous` | Anonyme | Anonymous | Anónimo | Anônimo | Anonym | Anonimo | مجهول |
| nom `blur` | Flouté | Blurred | Difuminado | Desfocado | Verschwommen | Sfocato | مموّه |
| nom `strike` | Barré | Crossed out | Tachado | Riscado | Geschwärzt | Barrato | مشطوب |
| nom `particles` | Particules | Particles | Partículas | Partículas | Partikel | Particelle | جزيئات |
| nom `hidden` | Sans auteur | No author | Sin autor | Sem autor | Ohne Autor | Senza autore | بلا كاتب |
| type `none` | Aucun | None | Ninguno | Nenhum | Keiner | Nessuno | بلا |
| type `label` | Mot | Word | Palabra | Palavra | Wort | Parola | كلمة |
| type `icon` | Icône | Icon | Icono | Ícone | Symbol | Icona | أيقونة |
| type `full` | Icône et mot | Icon and word | Icono y palabra | Ícone e palavra | Symbol und Wort | Icona e parola | أيقونة وكلمة |
| extrait `all` | Tout | All | Todo | Tudo | Alles | Tutto | الكل |
| poignée début | Début | Start | Inicio | Início | Anfang | Inizio | البداية |
| poignée fin | Fin | End | Fin | Fim | Ende | Fine | النهاية |
| forme `content` | Contenu | Content | Contenido | Conteúdo | Inhalt | Contenuto | المحتوى |
| forme `text` | Dans le texte | In the text | En el texto | No texto | Im Text | Nel testo | داخل النص |
| forme `chip` | Pastille | Chip | Etiqueta | Etiqueta | Chip | Etichetta | شارة |
| forme `card` | Carte | Card | Tarjeta | Cartão | Karte | Scheda | بطاقة |
| forme `banner` | Bannière | Banner | Banner | Banner | Banner | Banner | لافتة |
| forme `backdrop` | En fond | As background | De fondo | Ao fundo | Als Hintergrund | Come sfondo | في الخلفية |
| place `above` | Au-dessus | Above | Arriba | Acima | Darüber | Sopra | في الأعلى |
| place `below` | En dessous | Below | Abajo | Abaixo | Darunter | Sotto | في الأسفل |
| zoom | Zoom | Zoom | Zoom | Zoom | Zoom | Zoom | التكبير |
| recentrer | Recentrer | Recenter | Centrar | Centralizar | Zentrieren | Centra | توسيط |
| dernier élément | Il faut garder au moins un élément | Keep at least one element | Hay que dejar al menos un elemento | Mantenha pelo menos um elemento | Mindestens ein Element muss bleiben | Serve almeno un elemento | يجب إبقاء عنصر واحد على الأقل |

« Lien » nomme une adresse, « Liaison » le trait entre la citation et la réponse : un libellé ne dit jamais l'un pour l'autre.

## 11. Lois héritées, inchangées

La protection (`contentExitLaw`, vue unique, flouté, éphémère, citation protégée), le Prisme et la piste servie, le filigrane, les formats enregistrés (un format d'avant se relit ; un champ absent prend son défaut : contenu Meeshy ou carte, sous le texte), les maquettes, la galerie des combinaisons, l'export rapide, la discussion, les compositions de commentaire, les sorties image, GIF et vidéo.
