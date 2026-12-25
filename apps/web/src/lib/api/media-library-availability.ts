import { createKernelAvailability } from '@/lib/kernel/kernel-availability';

/** Une passerelle sans `/me/media-library` n'a pas de Scènes : la source est ABSENTE, jamais en panne (#22601), et ne se redemande pas. */
export const mediaLibraryAvailability = createKernelAvailability();
