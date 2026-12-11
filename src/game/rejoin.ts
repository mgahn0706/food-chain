import type { PlayerState } from "@/multiplayer/room";
import type { AnimalId } from "./types/animal";

export type SavedPlayer = {
  originalId: string;
  currentId: string;
  name: string;
  state: Record<string, unknown>;
};

export function initialPlayer(
  player: PlayerState,
  role: AnimalId
): SavedPlayer {
  return {
    originalId: player.id,
    currentId: player.id,
    name: String(player.getState("name") || player.getProfile().name || "Player"),
    state: {
      name: player.getState("name") || player.getProfile().name || "Player",
      role,
      status: "ALIVE",
      ready: player.getState("ready") ?? false,
      checkedRole: false,
      camouflagedTo: null,
      predictedWinner: null,
      predictWinner: null,
      biomeHistory: [],
      hasEaten: [false, false, false, false],
      result: null,
      protectedRound: null,
      contactedAnimalCount: 0,
    },
  };
}
