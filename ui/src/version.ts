/// <reference types="vite/client" />

declare const __APP_VERSION__: string;

const envVersion = (import.meta.env.VITE_APP_DISPLAY_VERSION as string | undefined)?.trim();

export const APP_DISPLAY_VERSION =
  envVersion ||
  (typeof __APP_VERSION__ === "string" && __APP_VERSION__ ? `v${__APP_VERSION__}` : "v0.1.0-beta.5");
