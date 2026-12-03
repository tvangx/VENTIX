import { API_BASE_URL, apiClient } from "./client";

export interface StreamEvent {
  event: string;
  data: string;
}

/**
 * Đọc SSE qua `apiClient` thay cho EventSource: cần gửi header Authorization, và 401 được
 * interceptor refresh token như mọi request khác. Kết thúc khi server đóng; ném lỗi khi mất mạng/abort.
 */
export async function* openEventStream(
  path: string,
  options: { signal: AbortSignal; headers?: Record<string, string>; params?: object },
): AsyncGenerator<StreamEvent> {
  const { data } = await apiClient.get<ReadableStream<Uint8Array>>(path, {
    ...options,
    baseURL: new URL(API_BASE_URL, window.location.origin).href,
    adapter: "fetch",
    responseType: "stream",
  });
  const reader = data.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";
      for (const frame of frames) {
        const parsed = parseFrame(frame);
        if (parsed) yield parsed;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** null với khung chỉ có comment (heartbeat). */
function parseFrame(frame: string): StreamEvent | null {
  let event = "message";
  const data: string[] = [];
  for (const line of frame.split("\n")) {
    if (line.startsWith("event:")) event = line.slice(6).trim();
    if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
  }
  return data.length > 0 ? { event, data: data.join("\n") } : null;
}

/** Đợi trước khi nối lại; dừng ngay khi `signal` bị hủy. */
export function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
