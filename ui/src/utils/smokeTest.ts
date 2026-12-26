import { useEffect } from "react";
import { api } from "../api";

declare global {
  interface Window {
    /** Set by the backend when the app was started with `--smoke-test`. */
    __STUDYNEXUS_SMOKE_TEST__?: boolean;
  }
}

/** In a smoke test, reports whether Home really shows its data. Otherwise does nothing. */
export function useSmokeTest(isLoaded: boolean, error: string | null) {
  useEffect(() => {
    if (!window.__STUDYNEXUS_SMOKE_TEST__ || (!isLoaded && !error)) return;
    // Leaves time for a crash or an error right after the first data.
    const id = window.setTimeout(() => {
      const isHomeShown = document.querySelector(".sn-today-shell") !== null;
      void api.reportSmokeTest(error ?? (isHomeShown ? null : "Home is not shown"));
    }, 1000);
    return () => window.clearTimeout(id);
  }, [isLoaded, error]);
}
