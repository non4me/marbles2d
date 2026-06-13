// A small typed bridge over the postMessage contract. Both ends use the same
// class; only the transport differs (the player posts to window.parent, a host SDK
// posts to the iframe's contentWindow, tests use an in-memory pair). It stamps the
// protocol version on send, drops malformed traffic, and routes incompatible-
// version messages to a dedicated hook so the player can raise PROTOCOL_VERSION_MISMATCH.

import {
  PROTOCOL_VERSION,
  isProtocolMessage,
  type BaseMessage,
  type ProtocolMessage,
} from "./messages.js";

/** Transport the bridge sends/receives over (window.postMessage, or a test double). */
export interface BridgeTransport {
  post(message: ProtocolMessage): void;
  /** Subscribe to inbound raw messages; returns an unsubscribe fn. */
  subscribe(handler: (raw: unknown) => void): () => void;
}

type Handler<M> = (message: M) => void;

export interface BridgeOptions {
  /** Called when a well-formed message arrives with an incompatible protocol version. */
  onIncompatibleVersion?: (version: string) => void;
}

export class ProtocolBridge {
  private readonly handlers = new Map<string, Set<Handler<ProtocolMessage>>>();
  private readonly unsubscribe: () => void;

  constructor(private readonly transport: BridgeTransport, private readonly opts: BridgeOptions = {}) {
    this.unsubscribe = transport.subscribe((raw) => this.dispatch(raw));
  }

  /** Stamp the protocol version and send. */
  send(message: ProtocolMessage): void {
    this.transport.post({ ...message, protocolVersion: PROTOCOL_VERSION });
  }

  /** Subscribe to a message type. Returns an unsubscribe fn. */
  on<T extends ProtocolMessage["type"]>(
    type: T,
    handler: Handler<Extract<ProtocolMessage, { type: T }>>,
  ): () => void {
    const set = this.handlers.get(type) ?? new Set();
    set.add(handler as Handler<ProtocolMessage>);
    this.handlers.set(type, set);
    return () => set.delete(handler as Handler<ProtocolMessage>);
  }

  private dispatch(raw: unknown): void {
    // version-bearing but incompatible → surface, don't silently drop.
    if (
      typeof raw === "object" && raw !== null &&
      typeof (raw as BaseMessage).protocolVersion === "string" &&
      !isProtocolMessage(raw)
    ) {
      this.opts.onIncompatibleVersion?.((raw as BaseMessage).protocolVersion);
      return;
    }
    if (!isProtocolMessage(raw)) return; // not our traffic
    const set = this.handlers.get(raw.type);
    if (set) for (const h of set) h(raw);
  }

  dispose(): void {
    this.unsubscribe();
    this.handlers.clear();
  }
}

/** Transport over a real Window pair (player → window.parent, or host → iframe window). */
export function windowTransport(target: Window, listenOn: Window, targetOrigin = "*"): BridgeTransport {
  return {
    post: (message) => target.postMessage(message, targetOrigin),
    subscribe: (handler) => {
      const onMessage = (e: MessageEvent): void => handler(e.data);
      listenOn.addEventListener("message", onMessage as EventListener);
      return () => listenOn.removeEventListener("message", onMessage as EventListener);
    },
  };
}
