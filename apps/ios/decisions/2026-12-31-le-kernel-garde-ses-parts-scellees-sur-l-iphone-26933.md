## 2026-12-31 : le Kernel garde sur l'iPhone, scellées, les parts qu'il a lues ou envoyées (#26933)

**Demande du porteur, 2026-12-31** : aucune lenteur en manipulant le Kernel. Une vidéo se retéléchargeait en entier à chaque ouverture, à chaque retour par glissement et à chaque export.

**Ce qui change une règle antérieure.** Jusqu'ici, aucune part, même scellée, ne s'écrivait sur le disque hors de la file d'ajout (#22949). Désormais `KernelSealedParts` garde les octets mêmes que la passerelle tient.

- **Jamais un clair, jamais une clé.** Sans le code, que la passerelle vérifie, ces fichiers ne s'ouvrent pas. Les noms de compte et d'élément sont hachés. Restent visibles, téléphone déverrouillé et disque lu : le nombre d'éléments gardés, leur taille et leur dernier usage.
- **Protection complète**, dans le dossier des caches : illisible téléphone verrouillé, hors de la sauvegarde.
- **Place bornée à 2 Go**, en laissant libre ce que la file d'ajout épargne déjà. L'élément le moins récemment ouvert part d'abord.
- **Effacé** à la suppression de l'élément (avant même que la demande parte), à la destruction du Kernel, à la déconnexion, quand le serveur clôt la session et quand le compte quitte l'appareil. Une lecture encore en vol n'y ramène rien.
- **Limite connue** : un élément supprimé depuis un autre appareil, sans que ce Kernel l'ait montré depuis son ouverture, garde ses parts ici jusqu'à ce que la place manque. Sa clé enveloppée est partie avec sa ligne : elles ne s'ouvrent plus.
- **Ne fait jamais foi.** Une part abîmée se relit à la passerelle. Vérifier qu'un original est bien gardé, avant de l'effacer ailleurs, interroge toujours la passerelle.

**Une vidéo se lit à mesure** (`KernelStreamedContent`) : ses bouts d'abord, puis ce que la lecture demande. Quatre parts en clair au plus, en mémoire. Le Kernel quitté, plus aucune ne s'ouvre.

**L'ajout envoie trois parts à la fois**, et chaque élément part dès que lui est scellé dans la file, sans attendre le lot.

**Chaque part a sa connexion** (`KernelPartLanes`, quatre sessions réseau). En HTTP/2, une session n'ouvre qu'une connexion par serveur : les parts s'y partageaient le débit d'une seule, l'une d'elles expirait à 60 secondes et l'ajout entier échouait (constaté sur le staging, vidéo de 61 Mo). Un envoi tolère 180 secondes de silence, une lecture 60. Une part coupée par le réseau repart, trois envois au plus ; la passerelle accepte la même part deux fois.

**La vidéo voisine se prépare par ses bouts**, comme une photo légère : 15 Mio environ. Si cette préparation échoue, la page se relit quand on y arrive. Y revenir reprend la lecture là où on l'avait quittée ; cette place reste en mémoire. Coût accepté : ces bouts se téléchargent même si l'on ne glisse pas jusqu'à elle.

**L'attente se dit** : passé 300 ms, l'anneau porte « Téléchargement… » et la taille.

**Écarté** : garder la vidéo en clair en mémoire d'une page à l'autre. Cela ne survit pas à la sortie et pèse jusqu'à plusieurs gigaoctets.
