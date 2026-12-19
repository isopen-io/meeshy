// OPUS-17 — le HDR de la prise survit au look peint.
//
// Compilé comme noyau Core Image (`-fcikernel`, project.yml), chargé par
// `ComposerPhotoHeadroomKernel` depuis `default.metallib`.
//
// Le look (filtre, réglage, effet) se peint sur la base SDR de la prise, comme
// avant : la table de couleur ne lit que [0, 1]. Le noyau rend ensuite à chaque
// pixel de la PHOTO la lumière que sa carte de gain lui donnait : le rapport de
// luminance entre la prise lue en HDR (`expandToHDR`) et sa base SDR, jamais
// sous 1, borné à 16. Il s'applique avant le cadre et le texte : ceux-là
// restent au blanc de référence (aucun éblouissement).
// Miroir Swift testé : `ComposerPhotoHDRRule.gain(sdrLuminance:hdrLuminance:)`.

#include <metal_stdlib>
#include <CoreImage/CoreImage.h>
using namespace metal;

extern "C" { namespace coreimage {

float4 meeshyPhotoHeadroom(sample_t painted, sample_t hdr, sample_t sdr) {
    float3 poids = float3(0.2126, 0.7152, 0.0722);
    float ys = dot(sdr.rgb, poids);
    float yh = dot(hdr.rgb, poids);
    float gain = ys > 0.0001 ? clamp(yh / ys, 1.0, 16.0) : 1.0;
    return float4(painted.rgb * gain, painted.a);
}

}}
