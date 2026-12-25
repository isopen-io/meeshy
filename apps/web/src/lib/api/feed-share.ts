import type { QueryClient } from '@tanstack/react-query';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';

import { withServedCount } from '@/lib/feed/interactions';

import { updateCardPost } from './card-caches';
import type { DataSource } from './config';
import type { HttpTransport } from './http';

/**
 * LE PARTAGE COMPTÉ (#6278, D-48) — `POST posts.byPostIdShare`
 * (`services/gateway/src/routes/posts/share.ts:64`, requiredAuth, garde
 * d'audience `mayConsumePost`), appelé APRÈS que le lien est parti (feuille
 * du système ou presse-papier) : on compte un partage qui a eu lieu, jamais
 * une intention. `platform: 'web'` nourrit l'analytique de la passerelle
 * (`SharePostSchema.platform`).
 *
 * Rien n'est écrit d'avance, donc rien ne se défait : un refus ou une panne
 * laisse le compte tel quel et rend `false` — le lien, lui, est déjà chez son
 * destinataire, et un compteur manqué ne mérite pas d'annonce. Le compte
 * ABSOLU servi remplace celui de CHAQUE écran qui montre la carte
 * (`updateCardPost`, #7341) : on partage aussi depuis un hashtag, un profil,
 * les Réels ou la fiche, et le Flux seul était écrit.
 */
export type FeedShareDeps = {
  readonly source: DataSource;
  readonly transport: HttpTransport;
  readonly queryClient: QueryClient;
};

export async function recordPostShare(params: { readonly postId: string; readonly deps: FeedShareDeps }): Promise<boolean> {
  const { postId, deps } = params;
  if (__FIXTURES__ && deps.source === 'fixtures') return true;

  const result = await deps.transport
    .request<unknown>({ method: 'POST', path: postsEndpoints.byPostIdShare(postId), body: { platform: 'web' } })
    .catch(() => null);
  if (result === null || !result.ok) return false;

  const count = (result.data as { readonly shareCount?: unknown } | null)?.shareCount;
  if (typeof count === 'number' && Number.isFinite(count)) {
    updateCardPost(deps.queryClient, postId, (post) => withServedCount(post, { postId, kind: 'share', count }));
  }
  return true;
}

/**
 * LE LIEN SUIVI FRAPPÉ À L'ENVOI (#20245) — même `POST posts.byPostIdShare`,
 * avec `generateLink: true` : la passerelle revérifie l'audience avant de
 * frapper et rend le `shortUrl` attribuable. Contrairement au partage compté,
 * il faut ATTENDRE le lien avant de mettre l'envoi en file : un refus, une
 * panne ou l'absence de `shortUrl` rend `null`, jamais d'exception — l'appelant
 * part alors avec l'adresse canonique.
 */
const TRACKED_LINK_PATH = /^\/l\/[A-Za-z0-9]+$/;

/**
 * Un `shortUrl` servi, validé à la frontière : l'entrée vient du réseau, et
 * une chaîne non vide n'est pas une preuve. La passerelle bâtit
 * `${FRONTEND_URL}/l/<token>` (prod, staging, local) — on n'accepte que cette
 * forme, sur un hôte Meeshy (sous-domaines compris) ou en local ; tout le
 * reste rend `null` et l'appelant garde l'adresse canonique.
 */
function trackedShareUrlOf(value: unknown): string | null {
  if (typeof value !== 'string' || value === '') return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!(host === 'meeshy.me' || host.endsWith('.meeshy.me') || host === 'localhost' || host === '127.0.0.1')) return null;
  if (url.search !== '' || url.hash !== '' || !TRACKED_LINK_PATH.test(url.pathname)) return null;
  return value;
}

export async function mintTrackedShareLink(params: { readonly postId: string; readonly deps: FeedShareDeps }): Promise<string | null> {
  const { postId, deps } = params;
  if (__FIXTURES__ && deps.source === 'fixtures') return null;

  const result = await deps.transport
    .request<unknown>({ method: 'POST', path: postsEndpoints.byPostIdShare(postId), body: { platform: 'web', generateLink: true } })
    .catch(() => null);
  if (result === null || !result.ok) return null;

  const shortUrl = (result.data as { readonly shortUrl?: unknown } | null)?.shortUrl;
  return trackedShareUrlOf(shortUrl);
}
