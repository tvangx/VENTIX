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

/**
 * Hai lớp che:
 * 1. Processor (onStart) che thuộc tính URL instrumentation đặt lúc tạo span.
 * 2. Hook `applyCustomAttributesOnSpan` của HttpInstrumentation chạy ngay TRƯỚC span.end(), che
 *    thuộc tính URL được đặt muộn hơn (hook khác/phiên bản instrumentation khác).
 * Processor chạy TRƯỚC exporter.
 */
export function queryRedactingProcessor(): tracing.SpanProcessor {
  return {
    onStart: (span) => redactUrlQuery(span),
    onEnd: () => undefined,
    forceFlush: () => Promise.resolve(),
    shutdown: () => Promise.resolve(),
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
    spanProcessors: [queryRedactingProcessor(), new sdkTracing.BatchSpanProcessor(exporter)],
    instrumentations: [
      new HttpInstrumentation({ applyCustomAttributesOnSpan: (span) => redactIfReadable(span) }),
      new ExpressInstrumentation(),
    ],
  });
  sdk.start();
  process.once("SIGTERM", () => void sdk.shutdown());
}
