/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  // Sinh khóa RSA-2048 rất tốn CPU; khi Turbo chạy nhiều gói song song trên CI, 5s mặc định không đủ (issue #158).
  testTimeout: 30_000,
  roots: ["<rootDir>/test"],
  testMatch: ["**/*.spec.ts"],
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: "tsconfig.json" }] },
};
