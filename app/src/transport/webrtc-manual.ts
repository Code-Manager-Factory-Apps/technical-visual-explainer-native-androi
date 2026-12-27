/** Manual, offline browser WebRTC transport. Signal by copying the complete SDP. */
export type SignalDescription = { readonly version: 1; readonly description: RTCSessionDescriptionInit; readonly fingerprint: string };

export type PeerMessage = { readonly id: string; readonly kind: string; readonly body: unknown };

export class ManualPeerConnection {
  private constructor(private readonly pc: RTCPeerConnection, private readonly channel: RTCDataChannel) {}

  static async createOffer(): Promise<{ connection: ManualPeerConnection; signal: SignalDescription }> {
    const pc = new RTCPeerConnection({ iceServers: [] });
    const channel = pc.createDataChannel('visual-explainer', { ordered: true });
    const connection = new ManualPeerConnection(pc, channel);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIceGathering(pc);
    return { connection, signal: signalFrom(pc.localDescription) };
  }

  static async acceptOffer(offerSignal: SignalDescription): Promise<{ connection: ManualPeerConnection; signal: SignalDescription }> {
    validateSignal(offerSignal);
    const pc = new RTCPeerConnection({ iceServers: [] });
    const channelPromise = new Promise<RTCDataChannel>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Timed out waiting for the peer data channel.')), 30_000);
      pc.ondatachannel = event => { window.clearTimeout(timeout); resolve(event.channel); };
    });
    await pc.setRemoteDescription(offerSignal.description);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIceGathering(pc);
    const channel = await channelPromise;
    return { connection: new ManualPeerConnection(pc, channel), signal: signalFrom(pc.localDescription) };
  }

  static async finishOffer(connection: ManualPeerConnection, answerSignal: SignalDescription): Promise<void> {
    validateSignal(answerSignal);
    await connection.pc.setRemoteDescription(answerSignal.description);
  }

  /** Fingerprints are shown for an out-of-band comparison before any messages are sent. */
  async localFingerprint(): Promise<string> {
    const raw = fingerprintFrom(this.pc.localDescription?.sdp ?? this.pc.remoteDescription?.sdp ?? '');
    return digestFingerprint(raw);
  }

  async remoteFingerprint(): Promise<string> {
    const raw = fingerprintFrom(this.pc.remoteDescription?.sdp ?? '');
    return digestFingerprint(raw);
  }

  onMessage(listener: (message: PeerMessage) => void): () => void {
    this.channel.onmessage = event => {
      if (typeof event.data !== 'string' || event.data.length > 1_000_000) return;
      try {
        const value: unknown = JSON.parse(event.data);
        if (isPeerMessage(value)) listener(value);
      } catch { /* malformed peer payloads are discarded */ }
    };
    return () => { this.channel.onmessage = null; };
  }

  send(message: PeerMessage): void {
    if (this.channel.readyState !== 'open') throw new Error('Peer channel is not open.');
    const encoded = JSON.stringify(message);
    if (encoded.length > 1_000_000) throw new Error('Peer message exceeds the 1 MB limit.');
    this.channel.send(encoded);
  }

  close(): void { this.channel.close(); this.pc.close(); }
}

export function encodeSignal(signal: SignalDescription): string { return JSON.stringify(signal); }
export function decodeSignal(text: string): SignalDescription {
  if (text.length > 256_000) throw new Error('Signal description is too large.');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('Signal description is not valid JSON.'); }
  validateSignal(value);
  return value;
}

export async function assertFingerprintMatch(actual: string, expected: string): Promise<void> {
  const normalize = (value: string) => value.trim().toLowerCase().replaceAll(':', '');
  if (!/^[a-f0-9]{64}$/.test(normalize(expected)) || normalize(actual) !== normalize(expected)) {
    throw new Error('Peer fingerprint does not match the value approved out of band.');
  }
}

function signalFrom(description: RTCSessionDescription | null): SignalDescription {
  if (!description?.sdp) throw new Error('WebRTC did not produce a local description.');
  return { version: 1, description: { type: description.type, sdp: description.sdp }, fingerprint: fingerprintFrom(description.sdp) };
}
function validateSignal(value: unknown): asserts value is SignalDescription {
  if (!value || typeof value !== 'object') throw new Error('Invalid signal description.');
  const signal = value as Partial<SignalDescription>;
  if (signal.version !== 1 || !signal.description || !['offer', 'answer'].includes(signal.description.type ?? '') ||
      typeof signal.description.sdp !== 'string' || signal.description.sdp.length > 256_000 ||
      !/a=fingerprint:sha-256 [A-Fa-f0-9:]{95,100}/.test(signal.description.sdp)) {
    throw new Error('Invalid or incomplete WebRTC description.');
  }
  if (typeof signal.fingerprint !== 'string' || signal.fingerprint !== fingerprintFrom(signal.description.sdp)) {
    throw new Error('Signal fingerprint does not match its WebRTC description.');
  }
}
function fingerprintFrom(sdp: string): string {
  const match = /a=fingerprint:sha-256 ([A-Fa-f0-9:]+)/.exec(sdp);
  if (!match) throw new Error('Description has no DTLS certificate fingerprint.');
  return match[1];
}
async function digestFingerprint(raw: string): Promise<string> {
  const bytes = new TextEncoder().encode(raw.toLowerCase());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [...digest].map(byte => byte.toString(16).padStart(2, '0')).join('');
}
function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('ICE gathering timed out. Copy the description and retry on the same LAN.')), 20_000);
    const changed = () => {
      if (pc.iceGatheringState === 'complete') { window.clearTimeout(timeout); pc.removeEventListener('icegatheringstatechange', changed); resolve(); }
    };
    pc.addEventListener('icegatheringstatechange', changed);
  });
}
function isPeerMessage(value: unknown): value is PeerMessage {
  return !!value && typeof value === 'object' && typeof (value as PeerMessage).id === 'string' &&
    typeof (value as PeerMessage).kind === 'string' && 'body' in value;
}
