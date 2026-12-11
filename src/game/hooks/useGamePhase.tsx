import { advanceRoundPhase, useMultiplayerState } from "@/multiplayer/room";

type GamePhase =
  | "SETTING"
  | "ROLE_REVEAL"
  | "PEEKING"
  | "MOVE_BIOME"
  | "ATTACK"
  | "RESULT";

export default function useGamePhase() {
  const [round, setRound] = useMultiplayerState<number>("round", 0);
  const [phase, setPhase] = useMultiplayerState<GamePhase>("phase", "SETTING");

  const moveToNextPhase = () => {
    switch (phase) {
      case "SETTING":
        setPhase("ROLE_REVEAL");
        break;
      case "ROLE_REVEAL":
        setPhase("PEEKING");
        break;
      case "PEEKING":
        setPhase("MOVE_BIOME");
        setRound(1);
        break;
      case "MOVE_BIOME":
      case "ATTACK":
        advanceRoundPhase(phase, round);
        break;
      case "RESULT":
        setPhase("SETTING");
        setRound(0);
        break;
    }
  };

  return {
    phase,
    round,
    moveToNextPhase,
  };
}
