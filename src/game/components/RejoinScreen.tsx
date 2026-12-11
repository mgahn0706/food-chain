import { useState } from "react";
import { rejoinPlayer, useMultiplayerState, usePlayersList } from "@/multiplayer/room";
import type { SavedPlayer } from "@/game/rejoin";

export default function RejoinScreen() {
  const players = usePlayersList();
  const [savedPlayers] = useMultiplayerState<SavedPlayer[]>("savedPlayers", []);
  const [selectedId, setSelectedId] = useState("");

  const connectedIds = new Set(players.map((player) => player.id));
  const available = savedPlayers.filter((player) => !connectedIds.has(player.currentId));
  const selected = available.find((player) => player.originalId === selectedId);

  return (
    <div className="mx-auto flex min-h-[60dvh] w-full max-w-md flex-col items-center justify-center gap-5 text-center">
      <h1 className="text-2xl font-semibold text-gray-900">진행 중인 게임</h1>
      {savedPlayers.length > 0 ? (
        <>
          <p className="text-sm text-gray-600">
            게임 시작 전에 사용한 닉네임을 선택해 이어서 플레이하세요.
          </p>
          <label className="w-full text-left text-sm font-medium text-gray-700" htmlFor="rejoin-player">
            내 닉네임
          </label>
          <select
            id="rejoin-player"
            value={selected?.originalId ?? ""}
            onChange={(event) => setSelectedId(event.target.value)}
            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-3 text-gray-900"
          >
            <option value="">닉네임 선택</option>
            {savedPlayers.map((player) => {
              const connected = connectedIds.has(player.currentId);
              return (
                <option key={player.originalId} value={player.originalId} disabled={connected}>
                  {player.name}{connected ? " (접속 중)" : ""}
                </option>
              );
            })}
          </select>
          {available.length === 0 && (
            <p role="status" className="text-sm text-gray-600">
              지금은 모든 닉네임이 사용 중입니다. 기존 탭이 열려 있다면 닫아 주세요.
              연결이 끊긴 직후에는 닉네임이 활성화되기까지 잠시 걸릴 수 있습니다.
            </p>
          )}
          <button
            type="button"
            onClick={() => selected && rejoinPlayer(selected.originalId)}
            disabled={!selected}
            className="w-full rounded-full bg-blue-500 px-4 py-3 font-semibold text-white disabled:cursor-not-allowed disabled:bg-gray-300"
          >
            다시 참가
          </button>
        </>
      ) : (
        <p className="text-sm text-gray-600">지금 다시 참가할 수 있는 플레이어가 없습니다.</p>
      )}
    </div>
  );
}
