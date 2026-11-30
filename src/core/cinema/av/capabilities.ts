/** Three separate evidence levels: declared codec, decoded video and output. */
export type CodecProbe = 'probably' | 'maybe' | 'unsupported' | 'unknown';
export interface CinemaAvCapabilities {
  hevc: CodecProbe;
  av1: CodecProbe;
  ac3: CodecProbe;
  eac3: CodecProbe;
  hdrDisplayHint: boolean | null;
  decodedVideoWidth: number;
  decodedVideoHeight: number;
  dolbyVisionOutput: 'unverified';
  dolbyAtmosOutput: 'unverified';
  dolbyAudioOutput: 'unverified';
}
export function inspectCinemaAvCapabilities(
  canPlayType: (type:string)=>string,
  dimensions?: { width:number; height:number },
  hdrDisplayHint: boolean|null = null,
): CinemaAvCapabilities {
  const probe = (mime:string):CodecProbe => {
    try {const result=canPlayType(mime); return result==='probably'||result==='maybe'?result:result===''?'unsupported':'unknown';}
    catch {return 'unknown';}
  };
  return {
    hevc:probe('video/mp4; codecs="hvc1.1.6.L93.B0"'),
    av1:probe('video/mp4; codecs="av01.0.08M.08"'),
    ac3:probe('audio/mp4; codecs="ac-3"'),
    eac3:probe('audio/mp4; codecs="ec-3"'),
    hdrDisplayHint,
    decodedVideoWidth:Math.max(0, dimensions?.width??0),
    decodedVideoHeight:Math.max(0, dimensions?.height??0),
    dolbyVisionOutput:'unverified',
    dolbyAtmosOutput:'unverified',
    dolbyAudioOutput:'unverified',
  };
}
