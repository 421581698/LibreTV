/**
 * Browser capability probes only. No network discovery, invented TVs, or
 * credential-bearing URL forwarding. Cast/DLNA require their real adapters.
 */
export interface CastCapabilities {
  airplay: boolean;
  remotePlayback: boolean;
  googleCast: boolean;
  dlna: boolean;
  miracast: false;
}
export function inspectCastCapabilities(input: {
  airplayPicker?: unknown;
  remotePrompt?: unknown;
  castFramework?: { apiReady?: boolean; available?: boolean };
  lanBridge?: { verified?: boolean; discoveryAvailable?: boolean };
}): CastCapabilities {
  return {
    airplay: typeof input.airplayPicker === 'function',
    remotePlayback: typeof input.remotePrompt === 'function',
    googleCast: input.castFramework?.apiReady === true && input.castFramework.available === true,
    dlna: input.lanBridge?.verified === true && input.lanBridge.discoveryAvailable === true,
    miracast: false,
  };
}
export type CastSessionState = 'idle' | 'connecting' | 'connected' | 'disconnected' | 'error';
export interface CastRemoteTransport {
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setVolume(value: number): Promise<void>;
  disconnect(): Promise<void>;
}
export class UniversalCastSession {
  private transport: CastRemoteTransport | null = null;
  private state: CastSessionState = 'idle';
  private generation = 0;
  get status(): CastSessionState { return this.state; }
  attach(transport: CastRemoteTransport): void {
    this.transport = transport; this.generation++; this.state = 'connected';
  }
  async command(operation: (transport: CastRemoteTransport) => Promise<void>): Promise<boolean> {
    if (this.state !== 'connected' || !this.transport) return false;
    const epoch = this.generation;
    try {
      await operation(this.transport);
      return epoch === this.generation;
    } catch {
      if (epoch === this.generation) this.state = 'error';
      return false;
    }
  }
  async disconnect(): Promise<void> {
    const transport = this.transport;
    this.transport = null; this.generation++; this.state = 'disconnected';
    if (transport) await transport.disconnect();
  }
}
