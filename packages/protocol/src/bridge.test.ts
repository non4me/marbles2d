// The bridge round-trips typed messages between a host and a player over a mock
// transport pair, stamps the protocol version, routes by type, surfaces
// incompatible versions, and stops delivering after dispose.

import { describe, it, expect, vi } from "vitest";
import { ProtocolBridge, type BridgeTransport } from "./bridge.js";
import { PROTOCOL_VERSION, type ProtocolMessage } from "./messages.js";

/** A pair of in-memory transports: whatever one posts, the other receives. */
function linkedPair(): [BridgeTransport, BridgeTransport] {
  const subs: Array<(raw: unknown) => void>[] = [[], []];
  const make = (self: 0 | 1): BridgeTransport => ({
    post: (m) => { for (const h of subs[self === 0 ? 1 : 0]!) h(m); },
    subscribe: (h) => { subs[self]!.push(h); return () => { subs[self] = subs[self]!.filter((x) => x !== h); }; },
  });
  return [make(0), make(1)];
}

describe("ProtocolBridge", () => {
  it("delivers a typed message from host to player and stamps the version", () => {
    const [hostT, playerT] = linkedPair();
    const host = new ProtocolBridge(hostT);
    const player = new ProtocolBridge(playerT);
    const seen = vi.fn();
    player.on("INIT", seen);

    host.send({
      protocolVersion: PROTOCOL_VERSION, type: "INIT", playerToken: "tok", locale: "pl", poolId: "cp",
      theme: { preset: "dark" }, features: { sound: true, animations: "full", winnerDance: false, socialOverlay: false },
    });

    expect(seen).toHaveBeenCalledOnce();
    expect(seen.mock.calls[0]![0]).toMatchObject({ type: "INIT", poolId: "cp", protocolVersion: "1.0" });
  });

  it("routes player→host replies by type and ignores unrelated types", () => {
    const [hostT, playerT] = linkedPair();
    const host = new ProtocolBridge(hostT);
    const player = new ProtocolBridge(playerT);
    const onReady = vi.fn();
    const onFinished = vi.fn();
    host.on("READY", onReady);
    host.on("RACE_FINISHED", onFinished);

    player.send({ protocolVersion: PROTOCOL_VERSION, type: "READY", playerVersion: "0.1.0", capabilities: { maxFps: 60, webgl: 2, webgpu: false } });

    expect(onReady).toHaveBeenCalledOnce();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("surfaces an incompatible protocol version instead of silently dropping", () => {
    const [hostT, playerT] = linkedPair();
    const onIncompatible = vi.fn();
    const onInit = vi.fn();
    const player = new ProtocolBridge(playerT, { onIncompatibleVersion: onIncompatible });
    player.on("INIT", onInit);

    // a future (v2.0) host posts a structurally-valid but incompatible message.
    hostT.post({ protocolVersion: "2.0", type: "INIT" } as unknown as ProtocolMessage);

    expect(onIncompatible).toHaveBeenCalledWith("2.0");
    expect(onInit).not.toHaveBeenCalled();
  });

  it("stops delivering after dispose", () => {
    const [hostT, playerT] = linkedPair();
    const host = new ProtocolBridge(hostT);
    const player = new ProtocolBridge(playerT);
    const seen = vi.fn();
    player.on("DESTROY", seen);
    player.dispose();
    host.send({ protocolVersion: PROTOCOL_VERSION, type: "DESTROY" });
    expect(seen).not.toHaveBeenCalled();
  });
});
