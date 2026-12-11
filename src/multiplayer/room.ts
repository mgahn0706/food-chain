import { useCallback, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { AttackLog } from "@/game/types/attackLog";

type State = Record<string, unknown>;
type Player = { id: string; name: string; state: State };
type Snapshot = { ack: number; hostId: string; players: Player[]; state: State };
type Change = { playerId?: string; key: string; value: unknown; append?: boolean };
type Joined = { type: "joined"; id: string; code: string; token: string };
type Message = Joined | (Snapshot & { type: "snapshot" }) |
  { type: "error" | "notice"; message: string };

export type PlayerState = {
  id: string;
  getState<T = unknown>(key: string): T;
  getProfile(): { name: string };
  setState(key: string, value: unknown, reliable?: boolean): void;
};

let identity: Joined | undefined;
let socket: WebSocket | undefined;
let snapshot: Snapshot = { ack: 0, hostId: "", players: [], state: {} };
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

function sessionToken(code: string, token?: string) {
  try {
    const key = `food-chain:room:${code}`;
    if (token) sessionStorage.setItem(key, token);
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function connectRoom(code?: string, onLost?: (message: string) => void) {
  const roomCode = code?.toUpperCase();
  const resumeToken = identity?.code === roomCode ? identity?.token : undefined;
  const url = new URL("/multiplayer", window.location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";

  return new Promise<string>((resolve, reject) => {
    const connection = new WebSocket(url);
    socket = connection;
    let joined: Joined | undefined;
    let completed = false;
    let error = "";
    const timeout = window.setTimeout(() => connection.close(), 8000);

    connection.onopen = () => {
      connection.send(JSON.stringify({
        type: "join",
        code: roomCode,
        token: resumeToken ?? (roomCode ? sessionToken(roomCode) : null),
      }));
    };
    connection.onmessage = ({ data }) => {
      const message: Message = JSON.parse(data);
      if (message.type === "error") error = message.message;
      if (message.type === "notice") toast.error(message.message);
      if (message.type === "joined") joined = message;
      if (message.type !== "snapshot" || !joined) return;

      if (!completed) {
        completed = true;
        window.clearTimeout(timeout);
        identity = joined;
        sessionToken(joined.code, joined.token);
        online = true;
        nextSequence = 0;
      }
      snapshot = message;
      for (const seq of pending.keys()) {
        if (seq <= message.ack) pending.delete(seq);
      }
      publish();
      resolve(joined.code);
    };
    connection.onclose = ({ code: closeCode }) => {
      window.clearTimeout(timeout);
      if (!completed) {
        reject(new Error(error || "게임 서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요."));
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
      const reconnect = async () => {
        try {
          await connectRoom(joined?.code, onLost);
        } catch (cause) {
          const message = cause instanceof Error ? cause.message : "";
          if (message.startsWith("방을 찾을 수 없습니다")) onLost?.(message);
          else window.setTimeout(reconnect, 2000);
        }
      };
      window.setTimeout(reconnect, 1000);
    };
  });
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

export function rejoinPlayer(originalId: string) {
  if (socket?.readyState === WebSocket.OPEN && online) {
    socket.send(JSON.stringify({ type: "rejoin", originalId }));
  }
}
