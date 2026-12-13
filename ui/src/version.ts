/// <reference types="vite/client" />

export const APP_DISPLAY_VERSION =
  (import.meta.env.VITE_APP_DISPLAY_VERSION as string | undefined)?.trim() || "v0.1.0-beta.3";
