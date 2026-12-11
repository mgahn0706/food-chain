import { useCallback, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { AttackLog } from "@/game/types/attackLog";

type State = Record<string, unknown>;
type Player = { id: string; name: string; state: State };
type Snapshot = { ack: number; hostId: string; players: Player[]; state: State; phaseStartedAt: number };
type Change = { playerId?: string; key: string; value: unknown; append?: boolean };
type Joined = { type: "joined"; id: string; code: string; token: string };
type Message = Joined | (Snapshot & { type: "snapshot" }) |
  { type: "error"; reason?: "room-missing" | "seat-missing"; message: string } |
  { type: "notice"; message: string } | { type: "pong" };

const recentRoomKey = "food-chain:recent-room";
const connectionError = "게임 서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.";

export class RoomConnectionError extends Error {
  constructor(message: string, readonly reason?: "room-missing" | "seat-missing") {
    super(message);
  }
}

export type PlayerState = {
  id: string;
  getState<T = unknown>(key: string): T;
  getProfile(): { name: string };
  setState(key: string, value: unknown, reliable?: boolean): void;
};

let identity: Joined | undefined;
let socket: WebSocket | undefined;
let snapshot: Snapshot = { ack: 0, hostId: "", players: [], state: {}, phaseStartedAt: 0 };
let view = snapshot;
let players: PlayerState[] = [];
let online = false;
let queued: Change[] = [];
let nextSequence = 0;
const pending = new Map<number, Change[]>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function publish() {
  view = {
    ...snapshot,
    players: snapshot.players.map((player) => ({ ...player, state: { ...player.state } })),
    state: { ...snapshot.state },
  };
  for (const changes of [...pending.values(), queued]) {
    for (const { playerId, key, value, append } of changes) {
      const state = playerId ? view.players.find((p) => p.id === playerId)?.state : view.state;
      if (state) state[key] = append ? [...(state[key] as unknown[] ?? []), value] : value;
    }
  }
  players = view.players.map(({ id, name, state }) => ({
    id,
    getProfile: () => ({ name }),
    getState: <T,>(key: string) => state[key] as T,
    setState: (key, value) => queueChange({ playerId: id, key, value }),
  }));
  for (const listener of listeners) listener();
}

function queueChange(change: Change) {
  if (!online) return;
  queued.push({ ...change, value: change.value ?? null });
  if (queued.length > 1) return;
  queueMicrotask(() => {
    if (!online || !queued.length || socket?.readyState !== WebSocket.OPEN) return;
    const changes = queued;
    queued = [];
    const seq = ++nextSequence;
    pending.set(seq, changes);
    socket.send(JSON.stringify({ type: "update", seq, changes }));
    publish();
  });
}

function roomKey(code: string) {
  return `food-chain:room:${code}`;
}

export function tabRoomToken(code: string) {
  try {
    return sessionStorage.getItem(roomKey(code));
  } catch {
    return null;
  }
}

export function getRecentRoom(code?: string): { code: string; token: string } | null {
  try {
    if (code) {
      const normalized = code.toUpperCase();
      const token = localStorage.getItem(roomKey(normalized));
      return token ? { code: normalized, token } : null;
    }
    const saved = JSON.parse(localStorage.getItem(recentRoomKey) ?? "null");
    return typeof saved?.code === "string" && typeof saved.token === "string" ? saved : null;
  } catch {
    return null;
  }
}

function rememberRoom({ code, token }: Joined) {
  try {
    sessionStorage.setItem(roomKey(code), token);
  } catch {
    // The current connection can still recover using its in-memory token.
  }
  try {
    localStorage.setItem(roomKey(code), token);
    localStorage.setItem(recentRoomKey, JSON.stringify({ code, token }));
  } catch {
    // Private browsing settings can prevent persistent storage.
  }
}

function forgetRoom(code?: string, token?: string | null) {
  if (!code) return;
  try {
    if (tabRoomToken(code) === token) sessionStorage.removeItem(roomKey(code));
  } catch {
    // Session storage may be unavailable.
  }
  try {
    if (localStorage.getItem(roomKey(code)) === token) localStorage.removeItem(roomKey(code));
    const recent = getRecentRoom();
    if (recent?.code === code && recent.token === token) localStorage.removeItem(recentRoomKey);
  } catch {
    // Local storage may be unavailable.
  }
}

function roomServerUrl() {
  const configured = import.meta.env.VITE_ROOM_SERVER_URL?.trim();
  const url = configured
    ? new URL(configured)
    : new URL("/api/multiplayer", window.location.href);
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:") {
    throw new RoomConnectionError("방 서버 주소는 WebSocket 주소여야 합니다.");
  }
  if (window.location.protocol === "https:" && url.protocol !== "wss:") {
    throw new RoomConnectionError("HTTPS 사이트에서는 wss:// 방 서버 주소를 사용해야 합니다.");
  }
  return url;
}

export async function connectRoom(code?: string, onLost?: (message: string) => void, token?: string | null) {
  const roomCode = code?.toUpperCase();
  const resumeToken = token === undefined && roomCode ? tabRoomToken(roomCode) : token;
  const url = roomServerUrl();

  return new Promise<string>((resolve, reject) => {
    const connection = new WebSocket(url);
    socket = connection;
    let joined: Joined | undefined;
    let completed = false;
    let closed = false;
    let error: RoomConnectionError | undefined;
    let heartbeat: number | undefined;
    let replyTimeout: number | undefined;
    const timeout = window.setTimeout(() => disconnect(), 8000);

    function disconnect(closeCode?: number) {
      if (closed) return;
      closed = true;
      window.clearTimeout(timeout);
      window.clearInterval(heartbeat);
      window.clearTimeout(replyTimeout);
      window.removeEventListener("offline", handleOffline);
      connection.close();
      if (!completed || !joined) {
        if (error?.reason) forgetRoom(roomCode, resumeToken);
        reject(error ?? new RoomConnectionError(connectionError));
        return;
      }
      online = false;
      queued = [];
      pending.clear();
      publish();
      if (closeCode === 4001) {
        onLost?.("다른 탭에서 이 방에 연결했습니다.");
        return;
      }
      const { code, token } = joined;
      const reconnect = async () => {
        try {
          await connectRoom(code, onLost, token);
        } catch (cause) {
          if (cause instanceof RoomConnectionError && cause.reason) {
            onLost?.(cause.message);
          } else {
            window.setTimeout(reconnect, 2000);
          }
        }
      };
      window.setTimeout(reconnect, 1000);
    }

    function handleOffline() {
      disconnect();
    }

    window.addEventListener("offline", handleOffline);
    connection.onopen = () => {
      if (!closed) connection.send(JSON.stringify({ type: "join", code: roomCode, token: resumeToken }));
    };
    connection.onmessage = ({ data }) => {
      if (closed) return;
      window.clearTimeout(replyTimeout);
      replyTimeout = undefined;
      const message: Message = JSON.parse(data);
      if (message.type === "error") {
        error = new RoomConnectionError(message.message, message.reason);
        disconnect();
        return;
      }
      if (message.type === "notice") toast.error(message.message);
      if (message.type === "joined") joined = message;
      if (message.type !== "snapshot" || !joined) return;

      if (identity !== joined) {
        identity = joined;
        rememberRoom(joined);
      }
      if (!completed) {
        completed = true;
        window.clearTimeout(timeout);
        online = true;
        nextSequence = 0;
        heartbeat = window.setInterval(() => {
          if (replyTimeout !== undefined || connection.readyState !== WebSocket.OPEN) return;
          replyTimeout = window.setTimeout(() => disconnect(), 12_000);
          connection.send(JSON.stringify({ type: "ping" }));
        }, 5000);
      }
      snapshot = message;
      for (const seq of pending.keys()) {
        if (seq <= message.ack) pending.delete(seq);
      }
      publish();
      resolve(joined.code);
    };
    connection.onclose = ({ code: closeCode }) => disconnect(closeCode);
  });
}

export function usePhaseStartedAt() {
  return useSyncExternalStore(subscribe, () => view.phaseStartedAt);
}

export function useRoomOnline() {
  return useSyncExternalStore(subscribe, () => online);
}

export function getRoomCode() {
  return identity?.code ?? "";
}

export function myPlayer() {
  return players.find(({ id }) => id === identity?.id)!;
}

export function usePlayersList() {
  return useSyncExternalStore(subscribe, () => players);
}

export function useHostId() {
  return useSyncExternalStore(subscribe, () => view.hostId);
}

export function useIsHost() {
  return useHostId() === identity?.id;
}

export function usePlayerState<T>(player: PlayerState, key: string, initial: T) {
  const state = useSyncExternalStore(subscribe, () => view);
  const id = player.id;
  const value = state.players.find((entry) => entry.id === id)?.state[key];
  const setValue = useCallback<(next: T, reliable?: boolean) => void>((next) => {
    queueChange({ playerId: id, key, value: next });
  }, [id, key]);
  return [(value === undefined ? initial : value) as T, setValue] as const;
}

export function useMultiplayerState<T>(key: string, initial: T) {
  const state = useSyncExternalStore(subscribe, () => view.state);
  const setValue = useCallback<(value: T, reliable?: boolean) => void>((value) => {
    queueChange({ key, value });
  }, [key]);
  return [(state[key] === undefined ? initial : state[key]) as T, setValue] as const;
}

export function appendAttackLog(value: AttackLog) {
  queueChange({ key: "attackLogs", value, append: true });
}

export function advanceRoundPhase(phase: "MOVE_BIOME" | "ATTACK", round: number) {
  if (socket?.readyState === WebSocket.OPEN && online) {
    socket.send(JSON.stringify({ type: "advance", phase, round }));
  }
}

export function rejoinPlayer(originalId: string) {
  if (socket?.readyState === WebSocket.OPEN && online) {
    socket.send(JSON.stringify({ type: "rejoin", originalId }));
  }
}
