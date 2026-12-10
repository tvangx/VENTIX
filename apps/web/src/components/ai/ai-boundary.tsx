import { Component, type ReactNode } from "react";

/**
 * Bọc mọi widget AI: lỗi render bên trong (dữ liệu lạ từ ai-service…) chỉ làm widget biến mất,
 * không làm vỡ trang chứa nó (ADR-0026 quyết định 9: AI lỗi không ảnh hưởng luồng mua vé).
 */
export class AiBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
