import { vi } from "vitest";
import { api } from "../api";

type Api = typeof api;

/**
 * Replaces the listed `api` calls with mocks for one test. Any call that is not listed
 * rejects, so a test cannot reach the Tauri bridge by accident. Restored after each test.
 */
export function mockApi(overrides: Partial<Api>): void {
  // The union of every api signature is too large for TypeScript, so mock through a plain record.
  const target = api as unknown as Record<string, (...args: unknown[]) => unknown>;
  const mocks = overrides as unknown as typeof target;
  for (const key of Object.keys(target)) {
    const impl = mocks[key] ?? (() => Promise.reject(new Error(`Unmocked api call: ${key}`)));
    vi.spyOn(target, key).mockImplementation(impl);
  }
}
