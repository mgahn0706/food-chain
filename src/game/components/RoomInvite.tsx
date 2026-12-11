import { useId, useState } from "react";
import { ChevronDown, QrCode } from "lucide-react";
import { QRCodeCanvas } from "qrcode.react";
import { getRoomCode } from "@/multiplayer/room";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export default function RoomInvite({ collapsible }: { collapsible: boolean }) {
  const [copied, setCopied] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const detailsId = useId();
  const showDetails = !collapsible || expanded;
  const roomCode = getRoomCode();
  const invite = new URL(window.location.href);
  invite.hash = `r=R${roomCode}`;

  async function copyInvite() {
    try {
      await navigator.clipboard.writeText(invite.href);
      setCopied(true);
    } catch {
      setShowInvite(true);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm text-gray-600">
      <div className="flex items-center gap-2">
        <span>방 코드</span>
        <strong className="font-mono tracking-widest text-gray-900">{roomCode}</strong>
      </div>

      {collapsible && (
        <button
          type="button"
          aria-expanded={showDetails}
          aria-controls={detailsId}
          onClick={() => setExpanded(!expanded)}
          className="ml-auto flex items-center gap-1 rounded-md px-2 py-1 text-gray-700 hover:bg-gray-100"
        >
          {showDetails ? "초대 접기" : "초대 펼치기"}
          <ChevronDown aria-hidden="true" className={`size-4 ${showDetails ? "rotate-180" : ""}`} />
        </button>
      )}

      <div
        id={detailsId}
        hidden={!showDetails}
        className={`grow basis-full sm:basis-auto ${collapsible ? "sm:basis-full" : ""}`}
      >
        {showDetails && (
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            <button
              type="button"
              onClick={() => void copyInvite()}
              className="rounded-full bg-blue-500 px-4 py-1.5 font-medium text-white hover:bg-blue-600"
            >
              {copied ? "초대 링크 복사됨" : "초대 링크 복사"}
            </button>
            <Dialog>
              <DialogTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-1.5 rounded-full border border-gray-300 px-3 py-1.5 font-medium text-gray-800 hover:bg-gray-100"
                >
                  <QrCode aria-hidden="true" className="size-4" />
                  QR 코드
                </button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-sm">
                <DialogHeader>
                  <DialogTitle>방 초대 QR 코드</DialogTitle>
                  <DialogDescription>휴대폰 카메라로 스캔하면 이 방에 참가할 수 있습니다.</DialogDescription>
                </DialogHeader>
                <QRCodeCanvas
                  value={invite.href}
                  title="방 초대 링크"
                  size={240}
                  marginSize={4}
                  className="mx-auto h-auto max-w-full rounded-md"
                />
              </DialogContent>
            </Dialog>
            {showInvite && (
              <input
                aria-label="초대 링크"
                className="w-full rounded border border-gray-300 px-2 py-1"
                readOnly
                value={invite.href}
                onFocus={(event) => event.currentTarget.select()}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
