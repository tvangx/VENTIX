import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Screen, Title } from "./pages/layout";

/** App lỗi khi hiển thị thì báo lỗi thay vì màn hình trắng. Lượt quét đã lưu trên máy vẫn còn. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Screen>
        <Title accent="ứng dụng">Lỗi</Title>
        <p role="alert" className="m-0">
          Tải lại để tiếp tục. Lượt quét đã lưu trên máy vẫn còn.
        </p>
        <Button type="button" onClick={() => window.location.reload()}>
          Tải lại
        </Button>
      </Screen>
    );
  }
}
