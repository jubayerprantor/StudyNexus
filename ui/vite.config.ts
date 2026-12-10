import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

/** Keep only .woff2 KaTeX fonts; WebView2/WKWebView/WebKitGTK all support woff2 natively. */
function stripLegacyKatexFonts(): Plugin {
  return {
    name: "strip-legacy-katex-fonts",
    enforce: "pre",
    transform(code, id) {
      if (!id.replace(/\\/g, "/").includes("katex/dist/") || !id.endsWith(".css")) {
        return null;
      }
      return {
        code: code.replace(/,url\([^)]+\.(?:woff|ttf)\)\s*format\([^)]+\)/g, ""),
        map: null,
      };
    },
  };
}

export default defineConfig({
  plugins: [stripLegacyKatexFonts(), react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
});
