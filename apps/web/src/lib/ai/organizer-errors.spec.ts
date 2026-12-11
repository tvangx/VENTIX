import { AxiosError, type AxiosResponse } from "axios";
import { describe, expect, it } from "vitest";
import { organizerAiErrorMessage } from "./client";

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
