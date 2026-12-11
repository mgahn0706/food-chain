import { useEffect, useRef } from "react";
import { myPlayer, useMultiplayerState, usePlayersList } from "@/multiplayer/room";
import { toast } from "sonner";

import type { AttackLog } from "@/game/types/attackLog";
import type { BiomeId } from "@/game/types/biome";
import { BIOMES } from "@/game/config/biome";

export default function useDeathToast() {
  const me = myPlayer();
  const players = usePlayersList();

  const [attackLogs] = useMultiplayerState<AttackLog[]>("attackLogs", []);

  const seen = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (attackLogs.length === 0) {
      seen.current.clear();
      return;
    }

    attackLogs.forEach((log, index) => {
      if (log.type === "KILL" || log.type === "STARVE") {
        if (!log.defenderId) return;

        const key = `DEATH-${log.round}-${log.defenderId}`;
        if (seen.current.has(key)) return;

        const deadPlayer = players.find((player) => player.id === log.defenderId);
        if (!deadPlayer) return;

        const history = deadPlayer.getState<(BiomeId | null)[]>("biomeHistory");
        const biome = history?.[log.round - 1];
        const location = biome ? ` ${BIOMES[biome].name}에서` : "";
        const name = deadPlayer.getState<string>("name") || deadPlayer.getProfile().name;

        seen.current.add(key);
        toast.error(`${name}님이${location} 사망했습니다.`);
        return;
      }

      if (log.attackerId !== me.id && log.defenderId !== me.id) return;
      const key = `FULL-${index}`;
      if (seen.current.has(key)) return;

      seen.current.add(key);
      toast.message(log.message);
    });
  }, [attackLogs, players, me.id]);
}
