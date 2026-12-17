// Peer-to-peer link for co-op: WebRTC data channels, connected by swapping two codes by hand
// (no signalling server). The host makes one invite per friend; each friend answers it.
//
// Every link has two channels: 'rel' (reliable, ordered) for events and 'fast' (unordered, no
// retransmits) for snapshots and player states, where only the newest value matters.

const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const PREFIX = 'DB1.';

async function deflate(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  const bytes = new Uint8Array(await new Response(s).arrayBuffer());
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function inflate(code) {
  const b64 = code.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(s).text();
}

export async function encodeCode(obj) {
  return PREFIX + (await deflate(JSON.stringify(obj)));
}

export async function decodeCode(code) {
  const c = (code || '').replace(/\s+/g, '');
  if (!c.startsWith(PREFIX)) throw new Error('This is not a Dead Block code');
  return JSON.parse(await inflate(c.slice(PREFIX.length)));
}

/** Wait until the browser has gathered its network candidates (they go inside the code). */
function gathered(pc) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') return resolve();
    const done = () => { pc.removeEventListener('icegatheringstatechange', check); resolve(); };
    const check = () => { if (pc.iceGatheringState === 'complete') done(); };
    pc.addEventListener('icegatheringstatechange', check);
    setTimeout(done, 4000);
  });
}

class Link {
  constructor(net, id, pc) {
    this.net = net;
    this.id = id;
    this.pc = pc;
    this.rel = null;
    this.fast = null;
    this.open = false;
    pc.addEventListener('connectionstatechange', () => {
      const s = pc.connectionState;
      if (s === 'failed' || s === 'closed' || s === 'disconnected') this.drop();
    });
  }

  attach(ch) {
    ch.binaryType = 'arraybuffer';
    if (ch.label === 'rel') this.rel = ch;
    else this.fast = ch;
    ch.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch (err) { return; }
      this.net.onMessage?.(this.id, msg);
    };
    ch.onopen = () => this.check();
    ch.onclose = () => this.drop();
    this.check();
  }

  check() {
    if (this.open || !this.rel || !this.fast) return;
    if (this.rel.readyState === 'open' && this.fast.readyState === 'open') {
      this.open = true;
      this.net.onOpen?.(this.id);
    }
  }

  send(msg, fast) {
    const ch = fast ? this.fast : this.rel;
    if (!this.open || !ch || ch.readyState !== 'open') return;
    // a congested fast channel just drops states: a newer one follows
    if (fast && ch.bufferedAmount > 256 * 1024) return;
    try { ch.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); } catch (e) { /* closing */ }
  }

  drop() {
    if (this.dropped) return;
    this.dropped = true;
    const was = this.open;
    this.open = false;
    try { this.pc.close(); } catch (e) { /* ignore */ }
    this.net.links.delete(this.id);
    if (was) this.net.onClose?.(this.id);
  }
}

export class Net {
  constructor() {
    this.role = null; // 'host' | 'client'
    this.links = new Map(); // peer id -> Link (the host's id on a client is 0)
    this.pending = new Map(); // host: slot -> Link waiting for its answer
    this.nextSlot = 1;
    this.onMessage = null;
    this.onOpen = null;
    this.onClose = null;
  }

  get connected() {
    return [...this.links.values()].filter((l) => l.open).length;
  }

  /** Host: make an invite code for one more player. */
  async createInvite(maxPlayers = 4) {
    this.role = 'host';
    if (this.links.size + this.pending.size >= maxPlayers - 1) throw new Error('The game is full');
    const slot = this.nextSlot++;
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const link = new Link(this, slot, pc);
    link.attach(pc.createDataChannel('rel', { ordered: true }));
    link.attach(pc.createDataChannel('fast', { ordered: false, maxRetransmits: 0 }));
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    this.pending.set(slot, link);
    return { slot, code: await encodeCode({ s: slot, sdp: pc.localDescription.sdp }) };
  }

  /** Host: paste the answer a friend sent back. */
  async acceptAnswer(code) {
    const a = await decodeCode(code);
    if (!a.answer) throw new Error('That is an invite code: paste the reply your friend sent back');
    const link = this.pending.get(a.s);
    if (!link) throw new Error('This reply does not match a pending invite');
    this.pending.delete(a.s);
    this.links.set(a.s, link);
    await link.pc.setRemoteDescription({ type: 'answer', sdp: a.sdp });
    return a.s;
  }

  /** Client: turn the host's invite into the reply code to send back. */
  async join(code) {
    const inv = await decodeCode(code);
    if (inv.answer) throw new Error('That is a reply code: paste the invite the host sent you');
    this.role = 'client';
    this.close();
    this.role = 'client';
    const pc = new RTCPeerConnection({ iceServers: ICE });
    const link = new Link(this, 0, pc);
    pc.ondatachannel = (e) => link.attach(e.channel);
    this.links.set(0, link);
    await pc.setRemoteDescription({ type: 'offer', sdp: inv.sdp });
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    this.mySlot = inv.s;
    return encodeCode({ s: inv.s, answer: 1, sdp: pc.localDescription.sdp });
  }

  send(to, msg, fast = false) {
    this.links.get(to)?.send(msg, fast);
  }

  broadcast(msg, fast = false, except = -1) {
    const s = JSON.stringify(msg);
    for (const l of this.links.values()) if (l.id !== except) l.send(s, fast);
  }

  close() {
    for (const l of [...this.links.values(), ...this.pending.values()]) {
      l.open = false;
      l.dropped = true;
      try { l.pc.close(); } catch (e) { /* ignore */ }
    }
    this.links.clear();
    this.pending.clear();
    this.nextSlot = 1;
    this.role = null;
  }
}
