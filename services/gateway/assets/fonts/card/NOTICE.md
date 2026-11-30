# Les polices de la carte-image d'aperçu (#21063)

Les huit polices des typographies d'« Imager » (`packages/shared/utils/card-templates.ts`),
converties en TTF depuis les fichiers que le web redistribue déjà
(`apps/web/src/styles/fonts/*-latin.woff2`, sous-ensemble latin) : le moteur de texte de la
passerelle (Pango, par Sharp) ne charge pas le WOFF2.

Provenance et licences (OFL 1.1 ou Apache 2.0, qui autorisent la redistribution) :
`apps/web/src/styles/fonts/NOTICE.md`. Ne rien ajouter ici sans l'y écrire.

Une écriture que ces fichiers ne couvrent pas (cyrillique, grec, arabe, hébreu) est rendue
par la police de l'image de production (`fonts-dejavu-core`), glyphe par glyphe.
