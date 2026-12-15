import { Button } from "@/components/ui/button";
import type { CheckInResult } from "../lib/check-in";
import { useBackButton } from "../lib/native";

const LOOK = {
  ACCEPTED: { tone: "bg-tier-2 text-tier-2-foreground", stamp: ["MỜI", "VÀO"], title: "Mời vào" },
  USED: { tone: "bg-[#d4d4d8] text-[#1c1c20]", stamp: ["ĐÃ", "DÙNG"], title: "Vé đã dùng" },
  UNVERIFIED: {
    tone: "bg-tier-1 text-tier-1-foreground",
    stamp: ["CHƯA", "RÕ"],
    title: "Chưa xác minh được",
  },
  INVALID: { tone: "bg-background text-foreground", stamp: ["SAI", "MÃ"], title: "Không hợp lệ" },
} as const;

/** Kết quả phủ kín màn hình; mỗi kết quả khác nhau cả nền, con dấu và chữ. */
export function ScanResult({
  result = { status: "INVALID", reason: "Máy chưa ghi được lượt quét. Hãy quét lại." },
  gateName,
  onNext,
}: {
  /** `online: false`: đang có mạng nhưng máy chủ không trả lời, kết quả lấy từ gói vé trên máy. */
  result?: CheckInResult & { online?: boolean };
  gateName: string;
  onNext: () => void;
}) {
  useBackButton(onNext);
  const { tone, stamp, title } = LOOK[result.status];
  return (
    <div className={`fixed inset-0 overflow-y-auto ${tone}`}>
      <div className="mx-auto flex min-h-full max-w-md flex-col px-4 py-6">
        <div
          aria-hidden
          className="mx-auto my-8 flex size-60 -rotate-12 animate-[stamp_.3s_ease-out] flex-col items-center justify-center rounded-full border-8 border-double border-current text-5xl leading-none font-extrabold motion-reduce:animate-none"
        >
          <span>{stamp[0]}</span>
          <span>{stamp[1]}</span>
        </div>
        <div role="status">
          <h1 className="m-0 mb-3 text-[52px] leading-none font-extrabold tracking-[-0.05em]">
            {title}
          </h1>
          <p className="m-0 text-lg">{detail(result, gateName)}</p>
          {result.status === "ACCEPTED" && result.online === false ? (
            <p className="m-0 mt-3 text-lg font-bold">
              Chưa kiểm tra được với máy chủ, app sẽ tự gửi lại sau.
            </p>
          ) : null}
        </div>
        <Button
          type="button"
          size="lg"
          autoFocus
          className="mt-auto bg-foreground text-background hover:bg-foreground/85"
          onClick={onNext}
        >
          Quét vé tiếp theo
        </Button>
      </div>
    </div>
  );
}

function detail(result: CheckInResult, gateName: string): string {
  if ("reason" in result) return result.reason;
  const time = new Date(result.at).toLocaleTimeString("vi-VN");
  return result.status === "ACCEPTED"
    ? `Vé hợp lệ, đã ghi lúc ${time} tại ${gateName}.`
    : `Vé này đã vào cửa lúc ${time}. Mời khách tới quầy hỗ trợ.`;
}
