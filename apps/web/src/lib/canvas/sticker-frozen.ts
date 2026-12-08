/**
 * **LE SVG DU CATALOGUE, FIGÉ** (#22969) — sous « Réduire les animations ».
 * Le SVG est servi dans une `<img>`, où le CSS de l'hôte n'entre pas, et une
 * partie du catalogue (les animés, mesuré : 62 fichiers) ne porte aucune
 * requête `prefers-reduced-motion` : il bougerait quand même. On sert donc sa
 * pose de repos, celle de l'image jointe aux messages (`staticCatalogueSvg`,
 * la MÊME règle), en `data:` — l'image reste isolée du document, ses
 * identifiants ne heurtent personne. Le module du catalogue se charge à ce
 * moment seulement : il tire le moteur Mee avec lui.
 */
export type FetchSvgText = (path: string) => Promise<string>;

const fetchSvgText: FetchSvgText = async (path) => {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`catalogue-svg-${response.status}`);
  return response.text();
};

export async function frozenCatalogueSrc(asset: string, fetchText: FetchSvgText = fetchSvgText): Promise<string> {
  const [{ staticCatalogueSvg }, svg] = await Promise.all([import('@/lib/stickers/catalogue-file'), fetchText(asset)]);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(staticCatalogueSvg(svg))}`;
}
