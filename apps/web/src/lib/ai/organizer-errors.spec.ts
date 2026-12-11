// @vitest-environment jsdom
import { AxiosError, type AxiosResponse } from "axios";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";
import { useAuthStore } from "@/lib/http/auth-store";
import { API_BASE_URL } from "@/lib/http/client";
import { useTenantStore } from "@/lib/organizer/tenant";
import { mockServer } from "@/mocks/node";
import { setupAppHarness } from "@/test/app-harness";
import {
  AI_PREFIX,
  draftEventDescription,
  organizerAiErrorMessage,
  summarizeEventSales,
} from "./client";

setupAppHarness();

// Review AI-15: lỗi do dữ liệu nhập không được báo thành "AI không khả dụng".
const httpError = (status: number, code: string) =>
  new AxiosError("request failed", "ERR_BAD_REQUEST", undefined, undefined, {
    status,
    data: { code },
  } as AxiosResponse);

describe("organizerAiErrorMessage", () => {
  it.each([
    [400, "UNKNOWN_CATEGORY", /Thể loại này chưa được hỗ trợ/],
    [400, "VALIDATION_ERROR", /không hợp lệ/],
    [503, "AI_DEGRADED", /tạm thời không khả dụng/],
  ])("HTTP %i %s", (status, code, message) => {
    expect(organizerAiErrorMessage(httpError(status, code))).toMatch(message);
  });
});

describe("aiOrganizerApi tenant token", () => {
  afterEach(() => {
    useTenantStore.getState().clear();
    useAuthStore.getState().clearSession();
  });

  it("sends organizer tenant token (not base USER token) for draft and sales summary", async () => {
    useAuthStore.getState().setAccessToken("base-user-token");
    useTenantStore.getState().setTenant("org-1", "organizer-tenant-token");
    const headers: Array<string | null> = [];
    mockServer.use(
      http.post(`*${API_BASE_URL}${AI_PREFIX}/v1/organizer/description-draft`, ({ request }) => {
        headers.push(request.headers.get("Authorization"));
        return HttpResponse.json({
          mode: "LLM",
          reason: null,
          text: "Bản nháp",
          is_draft: true,
          notice: "Kiểm tra trước khi lưu.",
          model: "mock-llm",
          prompt_version: "description-draft.v1+00000000",
        });
      }),
      http.post(
        `*${API_BASE_URL}${AI_PREFIX}/v1/organizer/events/:id/sales-summary`,
        ({ request }) => {
          headers.push(request.headers.get("Authorization"));
          return HttpResponse.json({
            event_id: "11111111-1111-4111-8111-111111111111",
            title: "Show",
            mode: "LLM",
            reason: null,
            text: "Chưa có đơn hàng.",
            figures: {
              tickets_sold: 0,
              ticket_gross_vnd: 0,
              merch_gross_vnd: 0,
              gross_vnd: 0,
              net_vnd: 0,
              vat_vnd: 0,
            },
            notice: "Số liệu đối chiếu bên dưới.",
            model: "mock-llm",
            prompt_version: "sales-summary.v1+00000000",
          });
        },
      ),
    );

    await draftEventDescription({ title: "Hip to da hop", venue: "Cung Hữu nghị" });
    await summarizeEventSales("11111111-1111-4111-8111-111111111111");
    expect(headers).toEqual(["Bearer organizer-tenant-token", "Bearer organizer-tenant-token"]);
  });
});
