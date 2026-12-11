import { useMutation, type UseMutationResult } from "@tanstack/react-query";
import { useRef } from "react";
import { newUuid } from "./uuid";

/**
 * Mutation có Idempotency-Key ổn định theo "ý định" của người dùng: bấm lại (retry) cùng dữ liệu sau
 * khi lỗi mạng/5xx thì gửi lại đúng khóa cũ để server khử trùng; đổi dữ liệu hoặc sau khi thành công
 * thì sinh khóa mới. Trước đây mỗi lần gọi sinh khóa mới nên retry có thể tạo thao tác thứ hai.
 */
export function useIdempotentMutation<I, O>(options: {
  fn: (input: I, idempotencyKey: string) => Promise<O>;
  onSettled?: () => unknown;
}): UseMutationResult<O, unknown, I> {
  const intent = useRef<{ fingerprint: string; key: string } | null>(null);
  return useMutation({
    mutationFn: (input: I) => {
      const fingerprint = JSON.stringify(input);
      if (intent.current?.fingerprint !== fingerprint) {
        intent.current = { fingerprint, key: newUuid() };
      }
      return options.fn(input, intent.current.key);
    },
    onSuccess: () => {
      intent.current = null;
    },
    onSettled: options.onSettled,
  });
}
