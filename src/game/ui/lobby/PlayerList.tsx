import { useIsHost, useMultiplayerState, usePlayersList } from "@/multiplayer/room";
import PlayerRow from "./PlayerRow";
import { useSyncHostId } from "@/game/hooks/useSyncHost";

export default function PlayerList() {
  const players = usePlayersList();
  const isHost = useIsHost();
  const [captainId, setCaptainId] = useMultiplayerState<string | null>("captainId", null);

  const hostId = useSyncHostId();
  const gamePlayers = players.filter((player) => player.id !== hostId);

  return (
    <>
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-medium">플레이어</h2>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-sm">
          {gamePlayers.length}
        </span>
      </div>

      {gamePlayers.length === 0 ? (
        <p className="text-sm text-gray-500">아직 참가한 플레이어가 없습니다.</p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {[...gamePlayers].reverse().map((player) => (
            <PlayerRow
              key={player.id}
              player={player}
              isCaptain={player.id === captainId}
              onToggleCaptain={isHost ? () => setCaptainId(player.id === captainId ? null : player.id) : undefined}
            />
          ))}
        </div>
      )}
    </>
  );
}
