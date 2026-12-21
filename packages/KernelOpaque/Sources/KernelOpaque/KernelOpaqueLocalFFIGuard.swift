// #22869 — le paquet est lié par le projet committé : un XCFramework construit
// sur le poste (`.local/`, recette `apps/ios/scripts/kernel-local.sh`) prime sur
// la release dès que son dossier existe. Package.swift pose alors cette
// condition en Release : aucune archive, même lancée depuis Xcode, n'embarque
// un client sans somme de contrôle.
#if KERNEL_OPAQUE_LOCAL_FFI
#error("Client OPAQUE du poste (packages/KernelOpaque/.local) dans un build Release : jouer `bash apps/ios/scripts/kernel-local.sh off` avant toute archive (#22869).")
#endif
