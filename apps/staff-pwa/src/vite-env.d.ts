/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** "true" để app dùng backend giả (src/mocks); chỉ có ở mode `mock` và `android-mock`. */
  readonly VITE_API_MOCKING?: string;
}
