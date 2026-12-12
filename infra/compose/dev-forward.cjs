// Chuyển tiếp localhost:<cổng> trong container tới service khác trên network compose.
// Vite (apps/web) proxy tới http://localhost:8000 và :5174; nhờ file này web không phải dùng chung
// network của Kong (dùng chung thì mất mạng mỗi khi Kong restart).
// Tham số: <cổng-cục-bộ>:<host>:<cổng-đích>...
const net = require("node:net");

for (const rule of process.argv.slice(2)) {
  const [port, host, targetPort] = rule.split(":");
  // "localhost" có thể phân giải ra 127.0.0.1 hoặc ::1.
  for (const address of ["127.0.0.1", "::1"]) {
    net
      .createServer((client) => {
        // Kết nối mới mỗi lần nên tên host được phân giải lại sau khi container đích đổi IP.
        const upstream = net.connect(Number(targetPort), host);
        client.on("error", () => upstream.destroy());
        upstream.on("error", () => client.destroy());
        client.pipe(upstream).pipe(client);
      })
      .on("error", (error) => {
        process.stderr.write(`dev-forward ${address}:${port}: ${error.message}\n`);
        // Máy không bật IPv6 vẫn chạy được bằng 127.0.0.1.
        if (address === "127.0.0.1") process.exit(1);
      })
      .listen(Number(port), address);
  }
}
