## 2026-12-31 : tout le Kernel tient, scellé, sur l'iPhone, et un ajout s'ouvre pendant qu'il part (#26945)

**Demande du porteur, 2026-12-31** : l'application garde dans son espace, de manière sécurisée, tous les éléments du Kernel, ouvrables directement, même après une réinstallation. Un élément en cours d'envoi se lit tout de suite, et sa tuile dit l'étape et le pourcentage.

**Ce qui change dans la décision du même jour (#26933).** Les parts scellées quittent le dossier des caches, qu'iOS peut vider, pour `Application Support/KernelParts`, hors des sauvegardes. Le plafond de 2 Go tombe : seule la place libre de l'iPhone borne, et ce qui n'a pas servi depuis le plus longtemps part d'abord. L'ancien dossier déménage au premier usage ; s'il ne peut pas sortir des sauvegardes, il s'efface et se relira. Le reste de cette décision tient : ni clair ni clé sur le disque, effacement aux mêmes moments, jamais foi.

**Le rapatriement** (`KernelGathering`). Le Kernel ouvert et ses dossiers lus, ce qui manque ici se télécharge scellé, du plus récent au plus ancien.
- Une part à la fois, deux par seconde au plus : la passerelle en accepte 300 par minute et par adresse.
- Il cède à toute lecture demandée, et ne chasse rien de ce qui est déjà là quand la place manque.
- Sur données mobiles ou réseau économisé, 64 Mio par vingt-quatre heures, contrôlés à chaque part.
- Il s'arrête avec les clés, avec le dossier, et à l'heure où finit la session donnée avec le code : il ne la prolonge pas.

**L'ajout en route** (`KernelAddsUnderWay`). En mémoire seulement, par compte, visible dans un Kernel ouvert et un dossier lisible. Il se lit depuis la mémoire, ou depuis la file scellée quand il a repris. Sa ligne de la passerelle le remplace dès qu'elle est lue. Encore en route, il se modifie, s'envoie et s'exporte ; il ne se coche ni ne se supprime.

**L'avancée se compte en octets partis** (`KernelPartProgress`), pas en parts : une photo tient en une seule part.

**Coût accepté** : l'iPhone garde autant d'octets que le Kernel en tient, tant qu'il a la place.

**Reste** : les pièces des messages gardés (#26948).
