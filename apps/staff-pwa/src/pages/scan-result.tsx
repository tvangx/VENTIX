import { Button } from "@/components/ui/button";
import type { CheckInResult } from "../lib/check-in";

const LOOK = {
  ACCEPTED: { tone: "bg-tier-2 text-tier-2-foreground", stamp: ["MỜI", "VÀO"], title: "Mời vào" },
  USED: { tone: "bg-[#d4d4d8] text-background", stamp: ["ĐÃ", "DÙNG"], title: "Vé đã dùng" },
  INVALID: { tone: "bg-background text-foreground", stamp: ["SAI", "MÃ"], title: "Không hợp lệ" },
} as const;

/** Kết quả phủ kín màn hình; mỗi kết quả khác nhau cả nền, con dấu và chữ. */
export function ScanResult({
  result = { status: "INVALID", reason: "Máy chưa ghi được lượt quét. Hãy quét lại." },
  gateName,
  onNext,
}: {
  result?: CheckInResult;
  gateName: string;
  onNext: () => void;
}) {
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
  if (result.status === "INVALID") return result.reason;
  const time = new Date(result.at).toLocaleTimeString("vi-VN");
  return result.status === "ACCEPTED"
    ? `Vé hợp lệ, đã ghi lúc ${time} tại ${gateName}.`
    : `Máy này đã cho vé vào lúc ${time}. Mời khách tới quầy hỗ trợ.`;
}
