import { Button } from "@/components/ui/button";
import { useMultiplayerState } from "@/multiplayer/room";

type MovementStatus = {
  canAdvance: boolean;
  missingNames: string[];
};

export default function MovementEndControl({
  onNextPhase,
  variant = "default",
}: {
  onNextPhase: () => void;
  variant?: "default" | "outline";
}) {
  const [movement] = useMultiplayerState<MovementStatus | null>("movementStatus", null);

  return (
    <div className="flex flex-col items-center gap-3">
      {movement && movement.missingNames.length > 0 && (
        <p className="text-center text-sm text-orange-700" role="status">
          장소 선택을 기다리는 중: {movement.missingNames.join(", ")}
        </p>
      )}
      <Button variant={variant} disabled={!movement?.canAdvance} onClick={onNextPhase}>
        장소 이동 종료
      </Button>
    </div>
  );
}
