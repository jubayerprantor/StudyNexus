import { act, renderHook } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { mockApi } from "../test/mockApi";
import type { NextUpTopicItem } from "../types";
import { useTickedTopics } from "./useTickedTopics";

const topic = (topicId: string) =>
  ({ topicId, title: topicId, roadmapId: "botany", roadmapName: "Botany" }) as NextUpTopicItem;

it("counts a topic that is ticked again while its untick is still saving", async () => {
  let saveUntick = () => {};
  mockApi({
    toggleTopic: (_id: string, done: boolean) =>
      done ? Promise.resolve() : new Promise<void>((resolve) => (saveUntick = resolve)),
  } as unknown as Parameters<typeof mockApi>[0]);
  const onError = vi.fn();
  const { result } = renderHook(() => useTickedTopics({ onChanged: async () => {}, onError }));
  const toggle = (id: string, done: boolean) =>
    act(async () => void result.current.toggleTopic(topic(id), done, true));

  await toggle("Leaves", true);
  await toggle("Leaves", false);
  await toggle("Leaves", true);
  await toggle("Seeds", true);
  await act(async () => saveUntick());

  expect(result.current.ticked.botany.topics.map((t) => t.topicId)).toEqual(["Leaves", "Seeds"]);
  expect(onError).not.toHaveBeenCalled();
});
