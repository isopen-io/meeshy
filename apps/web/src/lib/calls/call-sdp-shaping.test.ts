import { describe, expect, test } from 'bun:test';

import { negotiatedProfile, opusShapeFor } from './call-data-profile';
import { shapeOpusSdp } from './call-opus-sdp';
import { shapeSentSdp } from './call-sdp-shaping';
import { shapeVideoSdp, videoShapeFor } from './call-video-sdp';

const SDP = ['v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=rtpmap:111 opus/48000/2', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=rtpmap:96 VP8/90000', ''].join('\r\n');

describe('shapeSentSdp — la voix puis la vidéo demandées au pair (#8697, #19775)', () => {
  test.each(['wifi', 'cellular', 'economy'] as const)('sur le chemin %s, les deux réglages se composent', (path) => {
    const expected = shapeVideoSdp(shapeOpusSdp(SDP, opusShapeFor(negotiatedProfile({ path, live: undefined }))), videoShapeFor(path));
    expect(shapeSentSdp(SDP, path, undefined)).toBe(expected);
    expect(expected).not.toBe(SDP);
  });
});
