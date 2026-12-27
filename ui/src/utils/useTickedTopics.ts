import { useCallback, useRef, useState } from "react";
import { api } from "../api";
import type { NextUpTopicItem } from "../types";
import { formatError } from "./format";

/** Topics of one roadmap that were just ticked, and the time added to them. */
export interface TickedTopics {
  id: number;
  /** The row that shows them: the last one ticked. */
  row: NextUpTopicItem;
  topics: NextUpTopicItem[];
  status: "offer" | "saving" | "added";
  minutes: number;
  sessionId: string | null;
}

interface Options {
  /** Reloads the data after a change. */
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}

/**
 * Remembers what was just ticked, by roadmap, so that its row can offer to add study time.
 * Topics ticked while the offer still shows share it, because nobody knows the time of each one.
 */
export function useTickedTopics({ onChanged, onError }: Options) {
  const [ticked, setTicked] = useState<Readonly<Record<string, TickedTopics>>>({});
  const tickedRef = useRef(ticked);
  const seqRef = useRef(0);
  /** The newest click on each topic, so that a slower, older one does not undo it. */
  const latestRef = useRef(new Map<string, number>());

  const put = useCallback((roadmapId: string, next: TickedTopics | null) => {
    const { [roadmapId]: _old, ...rest } = tickedRef.current;
    tickedRef.current = next ? { ...rest, [roadmapId]: next } : rest;
    setTicked(tickedRef.current);
  }, []);

  /** Changes an entry unless a newer one has replaced it. Returns whether it is still there. */
  const patch = useCallback(
    (entry: TickedTopics, change: Partial<TickedTopics> | null) => {
      const { roadmapId } = entry.row;
      const current = tickedRef.current[roadmapId];
      if (current?.id !== entry.id) return false;
      put(roadmapId, change && { ...current, ...change });
      return true;
    },
    [put],
  );

  const forgetTopic = useCallback(
    (topic: NextUpTopicItem) => {
      const entry = tickedRef.current[topic.roadmapId];
      if (!entry) return;
      const topics = entry.topics.filter((t) => t.topicId !== topic.topicId);
      if (topics.length === entry.topics.length) return;
      // Time that was added stays, and so does its Undo.
      if (entry.status !== "offer") patch(entry, { topics });
      else if (topics.length > 0) patch(entry, { topics, row: topics[topics.length - 1] });
      else patch(entry, null);
    },
    [patch],
  );

  const toggleTopic = useCallback(
    async (topic: NextUpTopicItem, done: boolean, canAddTime: boolean) => {
      const { roadmapId, topicId } = topic;
      const click = ++seqRef.current;
      latestRef.current.set(topicId, click);
      const isLatest = () => latestRef.current.get(topicId) === click;
      const current = tickedRef.current[roadmapId];
      if (done && (canAddTime || !current)) {
        const joins = current?.status === "offer";
        put(roadmapId, {
          id: joins ? current.id : ++seqRef.current,
          row: topic,
          topics: joins ? [...current.topics.filter((t) => t.topicId !== topicId), topic] : [topic],
          status: "offer",
          minutes: 0,
          sessionId: null,
        });
      }
      try {
        await api.toggleTopic(topicId, done);
        await onChanged();
        if (!done && isLatest()) forgetTopic(topic);
      } catch (err) {
        if (done && isLatest()) forgetTopic(topic);
        onError(formatError(err));
      }
    },
    [forgetTopic, onChanged, onError, put],
  );

  const addTime = useCallback(
    async (entry: TickedTopics, minutes: number) => {
      const { topics, row } = entry;
      const only = topics.length === 1 ? topics[0] : null;
      if (!patch(entry, { status: "saving", minutes })) return;
      try {
        const session = await api.logSession({
          title: only?.title ?? row.roadmapName,
          roadmapId: row.roadmapId,
          topicId: only?.topicId ?? null,
          durationMinutes: minutes,
          mode: "focus",
          interruptions: 0,
        });
        patch(entry, { status: "added", sessionId: session.id });
      } catch (err) {
        patch(entry, { status: "offer" });
        onError(formatError(err));
        return;
      }
      await onChanged().catch((err) => onError(formatError(err)));
    },
    [onChanged, onError, patch],
  );

  const undoTime = useCallback(
    async (entry: TickedTopics) => {
      if (!entry.sessionId || !patch(entry, { status: "saving" })) return;
      try {
        await api.deleteSession(entry.sessionId);
      } catch (err) {
        patch(entry, { status: "added" });
        onError(formatError(err));
        return;
      }
      // Back to the offer, so a wrong number can be corrected.
      const left = tickedRef.current[entry.row.roadmapId]?.topics.length ?? 0;
      patch(entry, left > 0 ? { status: "offer", sessionId: null } : null);
      await onChanged().catch((err) => onError(formatError(err)));
    },
    [onChanged, onError, patch],
  );

  const expire = useCallback((entry: TickedTopics) => void patch(entry, null), [patch]);

  return { ticked, toggleTopic, addTime, undoTime, expire };
}
