import { negotiatedProfile, opusShapeFor, type DataProfile, type PathProfile } from './call-data-profile';
import { shapeOpusSdp } from './call-opus-sdp';
import { shapeVideoSdp, videoShapeFor } from './call-video-sdp';

/**
 * **CE QUE JE NÉGOCIE AVEC LE PAIR** (#8697, #19775, #19777) — le codec vidéo
 * encodé en matériel, qui range les préférences, et le réglage des descriptions
 * envoyées : la voix puis la vidéo demandées selon le chemin réseau du moment et
 * le profil dégradé que la boucle de qualité tient (#24467). Chunk à part
 * (`budgets.json` › `call_negotiation`, #26280), chargé par `engine-defaults.ts`
 * (`lazyNegotiation`) dès que le moteur se construit.
 */
export { videoCodecProbe } from './call-codec-probe';

export function shapeSentSdp(sdp: string, path: PathProfile, live: DataProfile | undefined): string {
  return shapeVideoSdp(shapeOpusSdp(sdp, opusShapeFor(negotiatedProfile({ path, live }))), videoShapeFor(path));
}
