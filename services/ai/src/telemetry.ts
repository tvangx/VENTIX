import type { tracing } from "@opentelemetry/sdk-node";
import type { Env } from "./config/env.schema";

/** Thuộc tính span có thể chứa query string (semconv cũ và mới của instrumentation-http). */
const URL_ATTRIBUTES = ["http.url", "http.target", "url.full"] as const;

export function stripQuery(value: string): string {
  const cut = value.search(/[?#]/);
  return cut === -1 ? value : value.slice(0, cut);
}

interface MutableSpanView {
  readonly attributes: Readonly<Record<string, unknown>>;
  setAttribute(key: string, value: string): unknown;
}

/**
 * Bỏ query string/fragment khỏi URL trên span: query có thể chứa PII hoặc nội dung người dùng
 * (ví dụ ?q=...), không được rời tiến trình qua trace.
 */
export function redactUrlQuery(span: MutableSpanView): void {
  for (const key of URL_ATTRIBUTES) {
    const value = span.attributes[key];
    if (typeof value === "string" && /[?#]/.test(value)) span.setAttribute(key, stripQuery(value));
  }
  if (span.attributes["url.query"] !== undefined) span.setAttribute("url.query", "[REDACTED]");
}

/** Che nếu span là span SDK đọc được thuộc tính (span no-op thì bỏ qua). */
export function redactIfReadable(span: object): void {
  if ("attributes" in span && "setAttribute" in span) redactUrlQuery(span as MutableSpanView);
}

/** Bản sao thuộc tính đã che query (không sửa đối tượng gốc). */
export function redactedAttributes<T extends Record<string, unknown>>(attributes: T): T {
  const copy: Record<string, unknown> = { ...attributes };
  redactUrlQuery({
    attributes: copy,
    setAttribute: (key, value) => {
      copy[key] = value;
    },
  });
  return copy as T;
}

/**
 * Ba lớp che:
 * 1. Processor (onStart) che thuộc tính URL instrumentation đặt lúc tạo span.
 * 2. Hook `applyCustomAttributesOnSpan` của HttpInstrumentation chạy ngay TRƯỚC span.end(). Giới
 *    hạn: trong instrumentation-http 0.54.2 hook này chỉ chạy ở đường THÀNH CÔNG (đường lỗi gọi
 *    setSpanWithError rồi đóng span mà không gọi hook).
 * 3. Exporter bọc (queryRedactingExporter): che trên MỌI span ngay trước khi rời tiến trình, kể cả
 *    đường lỗi và thuộc tính đặt muộn. Đây là lớp bảo đảm cuối.
 */
export function queryRedactingProcessor(): tracing.SpanProcessor {
  return {
    onStart: (span) => redactUrlQuery(span),
    onEnd: () => undefined,
    forceFlush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
  };
}

/** Bọc exporter: mỗi span được xuất với thuộc tính đã che query (span gốc không bị sửa). */
export function queryRedactingExporter(inner: tracing.SpanExporter): tracing.SpanExporter {
  return {
    export: (spans, resultCallback) => {
      const safe = spans.map((span) => {
        const attributes = redactedAttributes(span.attributes);
        return new Proxy(span, {
          get: (target, key, receiver: unknown) =>
            key === "attributes" ? attributes : Reflect.get(target, key, receiver),
        });
      });
      inner.export(safe, resultCallback);
    },
    shutdown: () => inner.shutdown(),
    forceFlush: () => inner.forceFlush?.() ?? Promise.resolve(),
  };
}

/**
 * Chỉ bật OpenTelemetry khi có OTEL_EXPORTER_OTLP_ENDPOINT. Phải gọi TRƯỚC khi nạp
 * express/http để instrumentation vá được module (xem main.ts).
 */
export async function startTelemetry(
  env: Pick<Env, "OTEL_EXPORTER_OTLP_ENDPOINT">,
  serviceName: string,
): Promise<void> {
  const endpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT;
  if (!endpoint) return;

  const [
    { NodeSDK, tracing: sdkTracing },
    { OTLPTraceExporter },
    { HttpInstrumentation },
    { ExpressInstrumentation },
  ] = await Promise.all([
    import("@opentelemetry/sdk-node"),
    import("@opentelemetry/exporter-trace-otlp-http"),
    import("@opentelemetry/instrumentation-http"),
    import("@opentelemetry/instrumentation-express"),
  ]);

  const exporter = new OTLPTraceExporter({ url: `${endpoint.replace(/\/$/, "")}/v1/traces` });
  const sdk = new NodeSDK({
    serviceName,
    spanProcessors: [
      queryRedactingProcessor(),
      new sdkTracing.BatchSpanProcessor(queryRedactingExporter(exporter)),
    ],
    instrumentations: [
      new HttpInstrumentation({ applyCustomAttributesOnSpan: (span) => redactIfReadable(span) }),
      new ExpressInstrumentation(),
    ],
  });
  sdk.start();
  process.once("SIGTERM", () => void sdk.shutdown());
}
