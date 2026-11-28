import { defineConfig } from "vite";
import { voidPlugin } from "void";
import { voidReact } from "@void/react/plugin";

export default defineConfig({
  plugins: [
    voidPlugin(),
    voidReact({ react: { compiler: true } }),
  ],
  test: {
    // void/db をメモリ上の SQLite（baseline を当てたもの）に、void/env をテスト用の値に差し替える
    setupFiles: ["./tests/helpers/setup.ts"],
  },
});
