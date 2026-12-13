// Build APK (`apk`) hoặc build rồi cài lên máy ảo/điện thoại đang cắm (`run`).
// Cần JDK 21+ và Android SDK; không đặt ANDROID_HOME thì dùng chỗ Android Studio cài mặc định.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, platform } from "node:os";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const windows = platform() === "win32";
const defaultSdk = windows
  ? join(process.env.LOCALAPPDATA ?? "", "Android", "Sdk")
  : join(homedir(), platform() === "darwin" ? "Library/Android/sdk" : "Android/Sdk");
const sdk = process.env.ANDROID_HOME ?? defaultSdk;
if (!existsSync(sdk)) {
  console.error(`Không thấy Android SDK ở ${sdk}. Cài Android Studio hoặc đặt ANDROID_HOME.`);
  process.exit(1);
}

const android = fileURLToPath(new URL("../android/", import.meta.url));
const run = (command, args) => {
  const { status } = spawnSync(command, args, {
    cwd: android,
    stdio: "inherit",
    shell: windows,
    env: { ...process.env, ANDROID_HOME: sdk },
  });
  if (status !== 0) process.exit(status ?? 1);
};

const gradle = windows ? ".\\gradlew.bat" : "./gradlew";
if (process.argv[2] === "run") {
  run(gradle, ["installDebug"]);
  const adb = join(sdk, "platform-tools", windows ? "adb.exe" : "adb");
  run(windows ? `"${adb}"` : adb, ["shell", "am", "start", "-n", "vn.ventix.staff/.MainActivity"]);
} else {
  run(gradle, ["assembleDebug"]);
  console.log(`APK: ${join(android, "app/build/outputs/apk/debug/app-debug.apk")}`);
}
