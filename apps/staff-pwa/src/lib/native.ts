import { useEffect, useRef } from "react";
import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

// Phần riêng của app Android (Capacitor). Chạy trong trình duyệt thì các hàm này không làm gì.

const handlers: (() => void)[] = [];

/** Nút Quay lại của Android: đóng màn đang mở trên cùng; không có màn nào thì thu app xuống nền. */
export function listenBackButton(): void {
  if (!Capacitor.isNativePlatform()) return;
  void App.addListener("backButton", () => {
    const close = handlers[handlers.length - 1];
    if (close) close();
    else void App.minimizeApp();
  });
}

/** Màn hình phụ đăng ký việc cần làm khi bấm nút Quay lại, trong lúc nó đang mở. */
export function useBackButton(onBack: () => void): void {
  const latest = useRef(onBack);
  useEffect(() => {
    latest.current = onBack;
  });
  useEffect(() => {
    const handler = () => latest.current();
    handlers.push(handler);
    return () => {
      handlers.splice(handlers.indexOf(handler), 1);
    };
  }, []);
}
