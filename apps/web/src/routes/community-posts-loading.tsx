import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **L'ATTENTE DES PUBLICATIONS D'UNE COMMUNAUTÉ** (#21932, #18318 M1) — une
 * seule forme pour les deux attentes de l'onglet : le chargement à la demande
 * de son panneau (`CommunityPostsSuspense`, chargé avec le détail) et sa
 * première page sur un cache vide (`community-posts.tsx`, chargé à la
 * demande). Elle vit à part pour que ni l'un ni l'autre n'importe l'autre.
 */
export function CommunityPostsLoading({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <span aria-busy="true" aria-label={translateMembership(language, 'community.posts.loading')} data-community-posts-loading className="block" style={{ height: 160 }}>
      <MeeshySkeleton shape={{ kind: 'card', aspect: 2, radius: 16 }} className="h-full" />
    </span>
  );
}
