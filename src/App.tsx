import { useEffect, useRef, useState } from "react";
import { connectRoom, getRecentRoom, RoomConnectionError, tabRoomToken, useRoomOnline } from "@/multiplayer/room";
import GameRouter from "./app/GameRouter";
import { Toaster } from "sonner";

type ConnectionState = "idle" | "connecting" | "connected";

function parseRoomCode(value: string) {
  const input = value.trim();
  let rawCode = input;
  if (input.startsWith("#")) {
    rawCode = new URLSearchParams(input.slice(1)).get("r") ?? "";
  } else if (/^https?:\/\//i.test(input)) {
    try {
      rawCode = new URLSearchParams(new URL(input).hash.slice(1)).get("r") ?? "";
    } catch {
      return "";
    }
  }
  return /^R?([a-f0-9]{8})$/i.exec(rawCode)?.[1].toUpperCase() ?? "";
}

export default function App() {
  const [connection, setConnection] = useState<ConnectionState>("idle");
  const [roomInput, setRoomInput] = useState("");
  const [error, setError] = useState("");
  const online = useRoomOnline();
  const autoJoinStarted = useRef(false);
  const enteredCode = parseRoomCode(roomInput);
  const recentRoom = getRecentRoom(enteredCode) ?? getRecentRoom();

  const connect = async (roomCode?: string, token?: string) => {
    setConnection("connecting");
    setError("");
    const onLost = (message: string) => {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setError(message);
      setConnection("idle");
    };

    try {
      const code = await connectRoom(roomCode, onLost, token).catch((cause) => {
        if (cause instanceof RoomConnectionError && cause.reason === "seat-missing") {
          return connectRoom(roomCode, onLost, null);
        }
        throw cause;
      });
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}#r=R${code}`
      );
      setConnection("connected");
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "방에 연결하지 못했습니다. 코드를 확인하고 다시 시도하세요."
      );
      setConnection("idle");
    }
  };

  useEffect(() => {
    if (autoJoinStarted.current) return;
    const code = parseRoomCode(window.location.hash);
    if (!code) return;
    autoJoinStarted.current = true;
    queueMicrotask(() => {
      setRoomInput(code);
      if (!getRecentRoom(code) || tabRoomToken(code)) void connect(code);
    });
  }, []);

  const joinRoom = () => {
    if (!enteredCode) {
      setError("올바른 방 코드를 입력하세요.");
      return;
    }
    void connect(enteredCode, getRecentRoom(enteredCode)?.token);
  };

  if (connection === "connected") {
    return (
      <>
        <div inert={!online}>
          <GameRouter />
        </div>
        {!online && (
          <div role="status" className="fixed inset-x-0 top-0 z-50 bg-gray-900 p-3 text-center text-white">
            방에 다시 연결하는 중…
          </div>
        )}
        <Toaster />
      </>
    );
  }

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[#0b0b0f] px-5 text-white">
      <main className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <h1 className="text-4xl font-extrabold md:text-5xl">추러스 먹이사슬</h1>
        <p className="text-sm leading-6 text-gray-400 md:text-base">
          포식자와 피식자들은 지역을 이동하며 생존하고
          <br />
          게임 종료 전까지 각자의 승리조건을 충족하라
        </p>
        <div className="h-px w-32 bg-gradient-to-r from-transparent via-gray-500 to-transparent" />

        {connection === "connecting" ? (
          <div className="flex flex-col items-center gap-4" role="status">
            <div className="h-10 w-10 animate-spin rounded-full border-2 border-gray-600 border-t-white" />
            <p className="text-sm text-gray-400">방에 연결하는 중…</p>
          </div>
        ) : (
          <div className="flex w-full flex-col gap-4">
            {recentRoom && (
              <button
                type="button"
                onClick={() => void connect(recentRoom.code, recentRoom.token)}
                className="rounded-full border border-blue-400 px-4 py-3 font-semibold hover:bg-gray-800"
              >
                이전 방 이어하기 · {recentRoom.code}
              </button>
            )}
            <button
              type="button"
              onClick={() => void connect()}
              className="rounded-full bg-blue-500 px-4 py-3 font-semibold hover:bg-blue-600"
            >
              방 만들기
            </button>
            <div className="flex items-center gap-3 text-sm text-gray-500">
              <span className="h-px flex-1 bg-gray-700" />또는
              <span className="h-px flex-1 bg-gray-700" />
            </div>
            <label htmlFor="room-code" className="text-left text-sm text-gray-300">
              방 코드 또는 초대 링크
            </label>
            <input
              id="room-code"
              value={roomInput}
              onChange={(event) => setRoomInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") joinRoom();
              }}
              placeholder="방 코드를 입력하세요"
              className="rounded-lg border border-gray-600 bg-gray-900 px-4 py-3 text-white outline-none focus:border-blue-400"
            />
            <button
              type="button"
              onClick={joinRoom}
              className="rounded-full border border-gray-500 px-4 py-3 font-semibold hover:bg-gray-800"
            >
              방 참가
            </button>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      </main>
    </div>
  );
}
