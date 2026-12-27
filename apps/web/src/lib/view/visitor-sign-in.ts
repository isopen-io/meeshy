import { clampReturnPath } from '@/lib/view/return-path';
import { href } from '@/routes/route-table';

/**
 * **« SE CONNECTER » RAMÈNE À LA VITRINE** (#18878) — la fiche est publique : le visiteur qui se
 * connecte depuis elle revient à l'adresse qu'il lisait (`/u/…` ou `/@…`), jamais à la liste. Le
 * chemin passe par la même garde que tout `next` (`clampReturnPath`) : rien ne sort du domaine.
 */
export const visitorSignInHref = (location: { readonly pathname: string; readonly search: string }): string =>
  href('login', undefined, { next: clampReturnPath(`${location.pathname}${location.search}`) ?? undefined });

/** Depuis l'aperçu, la fiche de la personne qu'on regardait, jamais l'écran recouvert. */
export const peekSignInHref = (username: string): string => visitorSignInHref({ pathname: `/u/${username}`, search: '' });
