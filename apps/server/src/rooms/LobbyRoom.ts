import { Client, Room } from "@colyseus/core";
import { loadConfig } from "../config.js";
import { roomDirectory } from "./roomDirectory.js";

export class LobbyRoom extends Room {
  private readonly lobbyClients = new Set<string>();
  private readonly messagesByClient = new Map<string, number[]>();
  private readonly rateLimitNotices = new Map<string, number>();
  private unsubscribe: (() => void) | undefined;

  onCreate(): void {
    this.unsubscribe = roomDirectory.subscribe(() => this.broadcastSnapshot());
    this.onMessage("*", (client) => {
      if (!this.allowMessage(client)) {
        return;
      }
      client.send("error", { reason: "Lobby does not accept messages" });
    });
  }

  onJoin(client: Client): void {
    this.lobbyClients.add(client.sessionId);
    this.sendSnapshot(client);
    this.broadcastSnapshot();
  }

  onLeave(client: Client): void {
    this.lobbyClients.delete(client.sessionId);
    this.messagesByClient.delete(client.sessionId);
    this.rateLimitNotices.delete(client.sessionId);
    this.broadcastSnapshot();
  }

  onDispose(): void {
    this.unsubscribe?.();
  }

  private sendSnapshot(client: Client): void {
    client.send("lobby", roomDirectory.snapshot(this.lobbyClients.size));
  }

  private broadcastSnapshot(): void {
    if (this.clients.length === 0) {
      return;
    }
    this.broadcast("lobby", roomDirectory.snapshot(this.lobbyClients.size));
  }

  private allowMessage(client: Client): boolean {
    const now = Date.now();
    const recent = (this.messagesByClient.get(client.sessionId) ?? []).filter(
      (timestamp) => now - timestamp < 1000,
    );
    if (recent.length >= loadConfig().maxMessagesPerSecond) {
      this.messagesByClient.set(client.sessionId, recent);
      const lastNotice = this.rateLimitNotices.get(client.sessionId) ?? 0;
      if (now - lastNotice >= 1000) {
        this.rateLimitNotices.set(client.sessionId, now);
        client.send("error", { reason: "Rate limit exceeded" });
      }
      return false;
    }
    recent.push(now);
    this.messagesByClient.set(client.sessionId, recent);
    return true;
  }
}
