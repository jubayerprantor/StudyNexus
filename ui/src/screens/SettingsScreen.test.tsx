import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState, type ComponentProps } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { SettingsRecord } from "../types";
import { SettingsScreen } from "./SettingsScreen";

const initial: SettingsRecord = {
  id: "s",
  name: null,
  nickname: null,
  avatarPath: null,
  timezone: "UTC",
  timeFormat: "24h",
  defaultTimerStyle: "focus",
  focusDurationMins: 25,
  breakDurationMins: 5,
  strictFocus: false,
  timerIncrementMins: 5,
  autoConsumeFreeze: true,
  autoStartPomodoro: false,
  showQuote: true,
  customQuoteText: null,
  customQuoteAuthor: null,
  dashboardMetric: "topics",
  dailyGoalMinutes: 120,
  yearlyGoalHours: 300,
  completedTaskRetention: "next_day",
};

type Props = ComponentProps<typeof SettingsScreen>;

/** Renders the screen with a parent that stores what gets saved, like App does. */
function renderSettings(
  updateSettings: (input: Partial<SettingsRecord>) => Promise<SettingsRecord>,
  overrides: Partial<Props> = {},
) {
  mockApi({ updateSettings: updateSettings as never });
  function Harness() {
    const [settings, setSettings] = useState(initial);
    receiveSettings = setSettings;
    const props = {
      settings,
      activeThemeId: "light",
      customThemes: [],
      onSelectTheme: vi.fn(),
      onRefreshThemes: async () => [],
      streakPrefs: {},
      onStreakPrefsChange: vi.fn(),
      onSaved: async () => setSettings(stored),
      onNotify: vi.fn(),
      onError: vi.fn(),
      ...overrides,
    } as unknown as Props;
    return <SettingsScreen {...props} />;
  }
  render(<Harness />);
}

let stored = initial;
/** Changes the settings from outside the screen, like an import does. */
let receiveSettings: (settings: SettingsRecord) => void;
const save = vi.fn(async (input: Partial<SettingsRecord>) => {
  stored = { ...stored, ...input };
  return stored;
});

beforeEach(() => {
  stored = initial;
  save.mockClear();
});

it("saves a name with a trailing space once and keeps the space while typing", async () => {
  vi.useFakeTimers();
  renderSettings(save);
  const name = screen.getByLabelText("Full name");
  fireEvent.change(name, { target: { value: "Ada " } });
  await act(() => vi.advanceTimersByTimeAsync(5000));

  expect(save).toHaveBeenCalledTimes(1);
  expect(stored.name).toBe("Ada");
  expect(name).toHaveValue("Ada ");
});

it("shows settings that an import brought in, and does not save the old ones over them", async () => {
  vi.useFakeTimers();
  renderSettings(save);
  act(() => receiveSettings({ ...initial, name: "Alex", dailyGoalMinutes: 90 }));
  expect(screen.getByLabelText("Full name")).toHaveValue("Alex");
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(save).not.toHaveBeenCalled();
});

it("keeps what is being typed when new settings arrive", async () => {
  vi.useFakeTimers();
  renderSettings(save);
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada" } });
  act(() => receiveSettings({ ...initial, dailyGoalMinutes: 90 }));
  expect(screen.getByLabelText("Full name")).toHaveValue("Ada");
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(stored.name).toBe("Ada");
});

it("reports a failed save, so Save & leave can stay on the screen", async () => {
  const saveActionRef: { current: (() => Promise<boolean>) | null } = { current: null };
  const onError = vi.fn();
  renderSettings(() => Promise.reject({ code: "internal", message: "disk full" }), {
    saveActionRef,
    onError,
  });
  fireEvent.change(screen.getByLabelText("Full name"), { target: { value: "Ada" } });

  let saved: boolean | undefined;
  await act(async () => {
    saved = await saveActionRef.current?.();
  });
  expect(saved).toBe(false);
  expect(onError).toHaveBeenCalledWith(expect.stringContaining("disk full"));
});

it("treats an invalid value as unsaved and does not leave with it", async () => {
  const saveActionRef: { current: (() => Promise<boolean>) | null } = { current: null };
  const onDirtyChange = vi.fn();
  const onError = vi.fn();
  renderSettings(save, { saveActionRef, onDirtyChange, onError });
  fireEvent.change(screen.getByLabelText(/daily.*goal/i), { target: { value: "9999" } });
  expect(onDirtyChange).toHaveBeenLastCalledWith(true);

  let saved: boolean | undefined;
  await act(async () => {
    saved = await saveActionRef.current?.();
  });
  expect(saved).toBe(false);
  expect(onError).toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("clears data, keeps themes unless asked, and offers to resume folder backup", async () => {
  const status = {
    localSyncEnabled: false,
    localSyncDir: "D:/Backups",
    localSnapshotCount: 7,
    suggestedFolders: [],
  };
  const syncBackupsNow = vi.fn();
  const clearAllLocalData = vi.fn(async () => {});
  const configureLocalSync = vi.fn(async () => ({ ...status, localSyncEnabled: true }));
  const onNotify = vi.fn();
  renderSettings(save, {
    onNotify,
    customThemes: [
      { id: "custom:a.sntheme", fileName: "a.sntheme", name: "A", base: "dark", colors: {} } as never,
    ],
  });
  mockApi({
    clearAllLocalData,
    syncBackupsNow,
    configureLocalSync: configureLocalSync as never,
    getBackupSyncStatus: (async () => ({ ...status, localPausedAfterClear: true })) as never,
  });
  fireEvent.click(screen.getByRole("tab", { name: /backup/i }));
  const clear = async () => {
    fireEvent.change(screen.getByLabelText(/type delete/i), { target: { value: "DELETE" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: /clear all data/i })));
  };
  await clear();
  fireEvent.click(screen.getByLabelText(/also delete custom themes/i));
  await clear();
  expect(clearAllLocalData.mock.calls).toEqual([[false], [true]]);
  expect(onNotify).toHaveBeenLastCalledWith(expect.stringContaining("Folder backup is paused"));

  // Seven backups are kept, so another one replaces the oldest.
  expect(syncBackupsNow).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Sync now" }));
  expect(screen.getByRole("button", { name: "Sync anyway?" })).toBeInTheDocument();
  expect(syncBackupsNow).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Turn back on" })));
  expect(configureLocalSync).toHaveBeenCalledWith(true, "D:/Backups");
  expect(screen.queryByRole("button", { name: "Turn back on" })).not.toBeInTheDocument();
});
