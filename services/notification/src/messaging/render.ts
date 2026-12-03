/** Điền {{tên}} trong mẫu nội dung bằng giá trị của thông báo. */
export function render(template: string, payload: unknown): string {
  const values = payload as Record<string, string>;
  return template.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => values[name] ?? "");
}
