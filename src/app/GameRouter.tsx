import useGamePhase from "@/game/hooks/useGamePhase";
import LobbyScreen from "../game/ui/lobby/LobbyScreen";
import usePreventUnload from "@/game/hooks/usePreventUnload";
import PeekingPhase from "@/game/ui/peeking/PeekingPhase";
import ResultPhase from "@/game/ui/result/ResultPhase";
import RoleRevealPhase from "@/game/ui/roleReveal/RoleRevealPhase";
import {
  myPlayer,
  useIsHost,
  useMultiplayerState,
  usePlayerState,
} from "@/multiplayer/room";
import MoveBiomePhaseHost from "@/game/ui/moveBiome/MoveBiomePhaseHost";
import MoveBiomePhasePlayer from "@/game/ui/moveBiome/MoveBiomePhasePlayer";
import AttackPhaseHost from "@/game/ui/attack/AttackPhaseHost";
import AttackPhasePlayer from "@/game/ui/attack/AttackPhasePlayer";
import useDeathToast from "@/game/hooks/useDeathToast";
import RejoinScreen from "@/game/components/RejoinScreen";
import RoomInvite from "@/game/components/RoomInvite";
import MovementEndControl from "@/game/components/MovementEndControl";
import { Button } from "@/components/ui/button";

const BACKGROUND_COLOR = "#F9FAFC";

export default function GameRouter() {
  const { phase, round, moveToNextPhase } = useGamePhase();
  const isHost = useIsHost();
  const me = myPlayer();
  const [captainId] = useMultiplayerState<string | null>("captainId", null);
  const isCaptain = !isHost && me.id === captainId && phase !== "SETTING";
  const [myRole] = usePlayerState<string | null>(me, "role", null);
  usePreventUnload();
  useDeathToast();

  return (
    <div
      className="flex min-h-[100dvh] w-full justify-center"
      style={{ backgroundColor: BACKGROUND_COLOR }}
    >
      <div className="w-full max-w-[1000px] px-4 py-[52px] sm:px-8 lg:px-12">
        {isHost && (
          <aside className="mb-4">
            <RoomInvite
              key={phase === "SETTING" ? "lobby" : "game"}
              collapsible={phase !== "SETTING"}
            />
          </aside>
        )}
        {phase !== "SETTING" && !isHost && !myRole ? (
          <RejoinScreen />
        ) : (
          <>
            {phase === "SETTING" && (
              <LobbyScreen onNextPhase={moveToNextPhase} />
            )}

            {phase === "ROLE_REVEAL" && (
              <RoleRevealPhase onNextPhase={moveToNextPhase} />
            )}

            {phase === "PEEKING" && (
              <PeekingPhase onNextPhase={moveToNextPhase} />
            )}

            {phase === "MOVE_BIOME" &&
              (isHost ? (
                <MoveBiomePhaseHost round={round} onNextPhase={moveToNextPhase} />
              ) : (
                <>
                  <MoveBiomePhasePlayer round={round} />
                  {isCaptain && <MovementEndControl onNextPhase={moveToNextPhase} />}
                </>
              ))}

            {phase === "ATTACK" &&
              (isHost ? (
                <AttackPhaseHost round={round} onNextPhase={moveToNextPhase} />
              ) : (
                <>
                  <AttackPhasePlayer round={round} />
                  {isCaptain && (
                    <div className="flex justify-center">
                      <Button onClick={moveToNextPhase}>{round} 라운드 종료</Button>
                    </div>
                  )}
                </>
              ))}

            {phase === "RESULT" && <ResultPhase onNextPhase={moveToNextPhase} />}
          </>
        )}
      </div>
    </div>
  );
}
