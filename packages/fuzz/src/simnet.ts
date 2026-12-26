/**
 * The real server socket handlers and the real SyncProvider, joined by a simulated network. Time is virtual
 * (the test installs fake timers) and every network decision comes from a seeded RNG.
 *
 * fifo:    what TCP/WebSocket guarantees: in order, delayed, and lost only when the connection drops.
 * hostile: messages can also be lost, duplicated and reordered inside a live connection.
 */
import type { Socket } from "socket.io-client";

export interface Faults { maxDelayMs: number; drop: number; duplicate: number; reorder: boolean; retransmit?: number }
export const FIFO = (maxDelayMs = 100): Faults => ({ maxDelayMs, drop: 0, duplicate: 0, reorder: false });
export const HOSTILE = (drop: number): Faults => ({ maxDelayMs: 500, drop, duplicate: 0.1, reorder: true });

type Fn = (...args: any[]) => void;
class Emitter {
  private fns = new Map<string, Fn[]>();
  on(ev: string, fn: Fn) { this.fns.set(ev, [...(this.fns.get(ev) ?? []), fn]); return this; }
  fire(ev: string, ...args: unknown[]) { (this.fns.get(ev) ?? []).forEach((f) => f(...args)); }
  removeAllListeners() { this.fns.clear(); return this; }
}

const copy = (p: unknown) => {
  if (!p || typeof p !== "object") return p;
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v instanceof Uint8Array ? new Uint8Array(v) : v]));
};

export class SimNetwork {
  stats = { sent: 0, dropped: 0, duplicated: 0 };
  server: SimServer = new SimServer(this);
  clients: SimSocket[] = [];
  constructor(public rng: () => number, public faults: Faults) {}

  delay() { return 1 + Math.floor(this.rng() * this.faults.maxDelayMs); }

  client(userId: string): SimSocket {
    const s = new SimSocket(this, userId);
    this.clients.push(s);
    return s;
  }

  /** Put one message on a connection's one-way link. */
  send(conn: Connection, dir: "up" | "down", deliver: () => void) {
    this.stats.sent++;
    if (this.rng() < this.faults.drop) return void this.stats.dropped++;
    const copies = this.rng() < this.faults.duplicate ? 2 : 1;
    if (copies === 2) this.stats.duplicated++;
    for (let i = 0; i < copies; i++) {
      let at = Date.now() + this.delay();
      // TCP under packet loss: nothing disappears, a lost segment arrives after a timeout that doubles each time.
      for (let rto = 200; this.rng() < (this.faults.retransmit ?? 0); rto = Math.min(rto * 2, 3200)) at += rto;
      if (!this.faults.reorder) at = conn.last[dir] = Math.max(at, conn.last[dir]);
      setTimeout(() => { if (conn.open) deliver(); }, at - Date.now());
    }
  }

  heal() { this.faults = FIFO(20); }
}

export interface Connection { open: boolean; last: { up: number; down: number }; server: ServerSocket }

export class SimSocket extends Emitter {
  conn: Connection | null = null;
  private wanted = true;
  private connecting = false;
  private buffer: [string, unknown][] = [];
  /** Cable pulled: nothing connects until healed. */
  blocked = false;
  io = { engine: { close: () => this.cut() } };
  get active() { return this.wanted; }
  get connected() { return !!this.conn?.open; }

  constructor(private net: SimNetwork, readonly userId: string) {
    super();
    setTimeout(() => this.open(), 0);
  }

  private open() {
    if (!this.wanted || this.connecting || this.connected) return;
    this.connecting = true;
    setTimeout(() => {
      this.connecting = false;
      if (!this.wanted || this.connected) return;
      if (this.blocked || !this.net.server.up) return void setTimeout(() => this.open(), 200);
      const conn = { open: true, last: { up: 0, down: 0 } } as Connection;
      this.conn = conn;
      conn.server = this.net.server.accept(conn, this);
      this.fire("connect");
      for (const [ev, p] of this.buffer.splice(0)) this.emit(ev, p);
    }, this.net.delay());
  }

  emit(ev: string, payload: unknown) {
    const conn = this.conn;
    const data = copy(payload);
    if (!conn?.open) return void this.buffer.push([ev, data]); // socket.io-client buffers while disconnected
    this.net.send(conn, "up", () => conn.server.fire(ev, data));
  }

  /** The transport died: in-flight messages are gone, the client retries by itself. */
  cut() {
    this.close();
    setTimeout(() => this.open(), 50);
  }

  close() {
    const conn = this.conn;
    if (!conn?.open) return;
    conn.open = false;
    this.conn = null;
    this.net.server.drop(conn.server);
    this.fire("disconnect");
  }

  connect() { this.wanted = true; this.open(); }
  disconnect() { this.wanted = false; this.close(); }
}

export class ServerSocket extends Emitter {
  static nextId = 0;
  readonly id = `sim${ServerSocket.nextId++}`;
  data: Record<string, unknown>;
  handshake = { address: "sim" };
  disconnected = false;
  rooms = new Set<string>();
  constructor(private server: SimServer, private conn: Connection, private client: SimSocket) {
    super();
    this.data = { userId: client.userId, roles: new Map() }; // stands in for the JWT middleware
  }
  emit(ev: string, payload: unknown) {
    const data = copy(payload);
    if (this.conn.open) this.server.net.send(this.conn, "down", () => this.client.fire(ev, data));
  }
  join(room: string) { this.rooms.add(room); }
  leave(room: string) { this.rooms.delete(room); }
  to(room: string) {
    return { emit: (ev: string, p: unknown) => this.server.members(room).filter((s) => s !== this).forEach((s) => s.emit(ev, p)) };
  }
}

export class SimServer {
  up = true;
  private sockets = new Set<ServerSocket>();
  private onConnection: Fn = () => {};
  constructor(readonly net: SimNetwork) {}

  /** The part of `socket.io`'s Server that attachSocket uses. */
  io = {
    use: () => {},
    on: (_ev: string, fn: Fn) => { this.onConnection = fn; },
    in: (room: string) => ({
      emit: (ev: string, p: unknown) => this.members(room).forEach((s) => s.emit(ev, p)),
      fetchSockets: async () => this.members(room),
    }),
  };

  members(room: string) { return [...this.sockets].filter((s) => s.rooms.has(room)); }
  accept(conn: Connection, client: SimSocket) {
    const s = new ServerSocket(this, conn, client);
    this.sockets.add(s);
    this.onConnection(s);
    return s;
  }
  drop(s: ServerSocket) {
    this.sockets.delete(s);
    s.disconnected = true;
    s.fire("disconnect");
  }
  kickAll() { this.net.clients.forEach((c) => c.cut()); }
}

export const asSocket = (s: SimSocket) => s as unknown as Socket;
