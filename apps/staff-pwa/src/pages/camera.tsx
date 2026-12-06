import { useEffect, useRef, useState } from "react";
import jsQR from "jsqr";
import { QrImageInput } from "./qr-image-input";

const SCAN_EVERY_MS = 120;
const FRAME_WIDTH = 480;

/** Camera sau, đọc mã QR đầu tiên thấy được rồi chờ tới khi `paused` tắt lại. */
export function Camera({ paused, onCode }: { paused: boolean; onCode: (text: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      if (closed) stop();
      else if (video.current) video.current.srcObject = stream;
    };
    start().catch(() => setFailed(true));
    return () => {
      closed = true;
      stop();
    };
  }, []);

  useEffect(() => {
    if (paused) return;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { willReadFrequently: true });
    const timer = setInterval(() => {
      const source = video.current;
      if (!context || !source || source.readyState < source.HAVE_CURRENT_DATA) return;
      canvas.width = FRAME_WIDTH;
      canvas.height = Math.round((FRAME_WIDTH * source.videoHeight) / source.videoWidth);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(frame.data, frame.width, frame.height);
      if (!code?.data) return;
      clearInterval(timer);
      onCode(code.data);
    }, SCAN_EVERY_MS);
    return () => clearInterval(timer);
  }, [paused, onCode]);

  return (
    <div className="relative flex min-h-72 flex-1 items-center justify-center overflow-hidden rounded-[28px] bg-card">
      {failed ? (
        <div className="m-6 flex flex-col items-center gap-4 text-center">
          <p role="alert" className="m-0 font-bold">
            Chưa mở được camera. Hãy cho phép dùng camera trong cài đặt trình duyệt rồi tải lại
            trang.
          </p>
          <QrImageInput paused={paused} onCode={onCode} />
        </div>
      ) : (
        <>
          <video
            ref={video}
            className="absolute inset-0 size-full object-cover"
            autoPlay
            muted
            playsInline
          />
          <span
            aria-hidden
            className="relative size-56 rounded-[18px] border-8 border-dashed border-tier-1"
          />
        </>
      )}
    </div>
  );
}
