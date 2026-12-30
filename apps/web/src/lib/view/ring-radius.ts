/**
 * Le rayon que peint un cadre, prêt à RÉPANDRE dans la loi des badges (`resolveAvatarAdornments`) : aucune clé sans cadre,
 * donc la place d'un avatar nu (#20532).
 */
export const ringRadius = (outerRadius: number | undefined): { readonly outerRadius?: number } => (outerRadius === undefined ? {} : { outerRadius });
