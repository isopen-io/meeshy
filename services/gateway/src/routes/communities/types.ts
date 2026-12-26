/**
 * Types and utilities for communities module
 */
import { z } from 'zod';
import { isProfileImageReference } from '@meeshy/shared/utils/profile-image-reference';
import type { EngagementService } from '../../services/engagement/EngagementService';

/**
 * Les coutures des routes de communauté (#8959). Un OBJET d'options, jamais un
 * paramètre positionnel : ces fonctions s'enregistrent aussi comme greffons
 * Fastify (`app.register(registerCoreRoutes)`), qui leur passent `{}`.
 */
export type CommunityEngagementOptions = {
  readonly engagement?: Pick<EngagementService, 'recordActivity'>;
};

// Enum des roles de communaute (aligne avec shared/types/community.ts)
export enum CommunityRole {
  ADMIN = 'admin',
  MODERATOR = 'moderator',
  MEMBER = 'member'
}

/**
 * L'avatar et la bannière d'une communauté sont des images d'IDENTITÉ : la
 * loi est celle du profil (`isProfileImageReference`, #16788) — le chemin de
 * stockage qu'un téléversement rend, une adresse http(s) ou un chemin d'API ;
 * jamais `javascript:`, `data:`, un autre schéma, `//hôte` ni `..`.
 */
const identityImage = z.string().min(1).max(2048).refine(isProfileImageReference, 'Invalid image reference');

// Schemas de validation
export const CreateCommunitySchema = z.object({
  name: z.string().min(1).max(100),
  identifier: z.string().regex(/^[a-zA-Z0-9\-_@]*$/, 'Identifier can only contain letters, numbers, hyphens, underscores, and @').optional(),
  description: z.string().optional(),
  avatar: identityImage.optional(),
  isPrivate: z.boolean().default(true),
  // Posable dès la création (#19503) ; absent = entrée directe (défaut false à l'écriture).
  requiresJoinApproval: z.boolean().optional()
});

export const UpdateCommunitySchema = z.object({
  name: z.string().min(1).max(100).optional(),
  identifier: z.string().regex(/^[a-zA-Z0-9\-_@]*$/, 'Identifier can only contain letters, numbers, hyphens, underscores, and @').optional(),
  description: z.string().optional(),
  avatar: identityImage.optional(),
  banner: identityImage.optional(),
  isPrivate: z.boolean().optional(),
  requiresJoinApproval: z.boolean().optional()
});

export const AddMemberSchema = z.object({
  userId: z.string(),
  role: z.enum([CommunityRole.ADMIN, CommunityRole.MODERATOR, CommunityRole.MEMBER]).optional().default(CommunityRole.MEMBER)
});

export const UpdateMemberRoleSchema = z.object({
  role: z.enum([CommunityRole.ADMIN, CommunityRole.MODERATOR, CommunityRole.MEMBER])
});

/**
 * Fonction pour generer un identifier a partir du nom
 */
export function generateIdentifier(name: string, customIdentifier?: string): string {
  if (customIdentifier) {
    // Si l'identifiant personnalise commence deja par mshy_, ne pas le rajouter
    if (customIdentifier.startsWith('mshy_')) {
      return customIdentifier;
    }
    return `mshy_${customIdentifier}`;
  }

  // Convertir le nom en identifier valide
  const baseIdentifier = name
    .toLowerCase()
    .replace(/[^a-zA-Z0-9\-_@]/g, '-') // Remplacer les caracteres invalides par des tirets
    .replace(/--+/g, '-') // Remplacer les tirets multiples par un seul
    .replace(/^-|-$/g, ''); // Supprimer les tirets en debut et fin

  return `mshy_${baseIdentifier}`;
}

// Type exports
export type CreateCommunityData = z.infer<typeof CreateCommunitySchema>;
export type UpdateCommunityData = z.infer<typeof UpdateCommunitySchema>;
export type AddMemberData = z.infer<typeof AddMemberSchema>;
export type UpdateMemberRoleData = z.infer<typeof UpdateMemberRoleSchema>;
