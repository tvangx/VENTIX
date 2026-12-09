import { tracing } from "@opentelemetry/sdk-node";
import {
  queryRedactingExporter,
  queryRedactingProcessor,
  redactIfReadable,
  redactUrlQuery,
  stripQuery,
} from "./telemetry";

function fakeSpan(attributes: Record<string, unknown>) {
  const attrs: Record<string, unknown> = { ...attributes };
  return {
    attributes: attrs,
    setAttribute(key: string, value: string) {
      attrs[key] = value;
      return this;
    },
  };
}

describe("telemetry query redaction", () => {
  it.each([
    ["/v1/chat?q=email%20a@b.vn", "/v1/chat"],
    ["http://localhost:3010/v1/search?q=0912345678#x", "http://localhost:3010/v1/search"],
    ["/v1/status", "/v1/status"],
  ])("stripQuery(%p) → %p", (input, expected) => {
    expect(stripQuery(input)).toBe(expected);
  });

  it("strips the query from http.url, http.target and url.full and redacts url.query", () => {
    const span = fakeSpan({
      "http.url": "http://localhost:3010/v1/search?q=Nguyễn%20Văn%20An",
      "http.target": "/v1/search?q=Nguyễn%20Văn%20An",
      "url.full": "http://localhost:3010/v1/search?q=x",
      "url.query": "q=x",
      "http.method": "GET",
    });
    redactUrlQuery(span);
    expect(span.attributes).toEqual({
      "http.url": "http://localhost:3010/v1/search",
      "http.target": "/v1/search",
      "url.full": "http://localhost:3010/v1/search",
      "url.query": "[REDACTED]",
      "http.method": "GET",
    });
  });

  it("works as a real SDK span processor before export", async () => {
    const exporter = new tracing.InMemorySpanExporter();
    const provider = new tracing.BasicTracerProvider();
    provider.addSpanProcessor(queryRedactingProcessor());
    provider.addSpanProcessor(new tracing.SimpleSpanProcessor(exporter));
    const span = provider
      .getTracer("t")
      .startSpan("GET", { attributes: { "http.target": "/v1/search?q=secret" } });
    span.end();
    await provider.forceFlush();
    expect(exporter.getFinishedSpans()[0]?.attributes["http.target"]).toBe("/v1/search");
  });

  it("end-of-span hook redacts URL attributes set after the span started", async () => {
    const exporter = new tracing.InMemorySpanExporter();
    const provider = new tracing.BasicTracerProvider();
    provider.addSpanProcessor(queryRedactingProcessor());
    provider.addSpanProcessor(new tracing.SimpleSpanProcessor(exporter));
    const span = provider.getTracer("t").startSpan("GET");
    span.setAttribute("http.url", "http://ai:3010/v1/search?q=0912345678");
    redactIfReadable(span);
    span.end();
    await provider.forceFlush();
    expect(exporter.getFinishedSpans()[0]?.attributes["http.url"]).toBe("http://ai:3010/v1/search");
  });

  it("ignores spans without readable attributes (no-op spans)", () => {
    expect(() => redactIfReadable({ setAttribute: () => undefined })).not.toThrow();
  });

  it("redacting exporter covers spans whose URL is set late on an error path (no hook ran)", async () => {
    const inner = new tracing.InMemorySpanExporter();
    const provider = new tracing.BasicTracerProvider();
    provider.addSpanProcessor(queryRedactingProcessor());
    provider.addSpanProcessor(new tracing.SimpleSpanProcessor(queryRedactingExporter(inner)));
    const span = provider.getTracer("t").startSpan("GET");
    // Đường lỗi của instrumentation-http: không gọi applyCustomAttributesOnSpan.
    span.setAttribute("url.full", "http://x/v1/search?q=0912345678");
    span.setAttribute("url.query", "q=0912345678");
    span.recordException(new Error("socket hang up"));
    span.end();
    await provider.forceFlush();
    const exported = inner.getFinishedSpans()[0];
    expect(exported?.attributes["url.full"]).toBe("http://x/v1/search");
    expect(exported?.attributes["url.query"]).toBe("[REDACTED]");
    // Các trường khác của span vẫn đọc được qua proxy (exporter OTLP cần spanContext, name…).
    expect(exported?.name).toBe("GET");
    expect(exported?.spanContext().traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(JSON.stringify(exported?.attributes)).not.toContain("0912345678");
  });
});
