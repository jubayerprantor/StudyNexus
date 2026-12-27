import { act, renderHook } from "@testing-library/react";
import type { Update } from "@tauri-apps/plugin-updater";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setUpdateNoticesEnabled, useUpdateNotice } from "./updateNotice";
import { checkForAppUpdate } from "./updater";

vi.mock("./updater", () => ({ checkForAppUpdate: vi.fn() }));

const check = vi.mocked(checkForAppUpdate);
const found = (version: string) => ({ version, close: async () => {} }) as unknown as Update;
const HOUR = 60 * 60_000;
const passes = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
let hasFocus = true;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  hasFocus = true;
  vi.spyOn(document, "hasFocus").mockImplementation(() => hasFocus);
  check.mockReset().mockResolvedValue(found("0.3.0"));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("looks after startup and once a day, and tells about each version once", async () => {
  const tell = vi.fn();
  renderHook(() => useUpdateNotice(true, tell));
  await passes(4000);
  expect(tell).toHaveBeenCalledWith("0.3.0");
  await passes(20 * HOUR);
  expect(check).toHaveBeenCalledTimes(1);
  await passes(5 * HOUR);
  expect(check).toHaveBeenCalledTimes(2);
  expect(tell).toHaveBeenCalledTimes(1);

  check.mockResolvedValue(found("0.4.0"));
  await passes(25 * HOUR);
  expect(tell).toHaveBeenLastCalledWith("0.4.0");
});

it("waits until the window is used, and looks for nothing when it is turned off", async () => {
  const tell = vi.fn();
  hasFocus = false;
  renderHook(() => useUpdateNotice(true, tell));
  await passes(30 * HOUR);
  expect(check).not.toHaveBeenCalled();

  hasFocus = true;
  setUpdateNoticesEnabled(false);
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(check).not.toHaveBeenCalled();

  setUpdateNoticesEnabled(true);
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(tell).toHaveBeenCalledTimes(1);
});

it("tries again within hours when it was offline", async () => {
  const tell = vi.fn();
  check.mockRejectedValueOnce(new Error("offline"));
  renderHook(() => useUpdateNotice(true, tell));
  await passes(4000);
  expect(tell).not.toHaveBeenCalled();
  await passes(2 * HOUR);
  expect(tell).toHaveBeenCalledWith("0.3.0");
});
