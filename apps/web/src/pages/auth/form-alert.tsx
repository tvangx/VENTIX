import { Alert } from "@/components/ui/alert";

/** Lỗi chung của form (từ API); role="alert" để trình đọc màn hình đọc ngay. */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return <Alert>{message}</Alert>;
}
