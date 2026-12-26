import { api } from "../api";
import type { RoadmapSummary } from "../types";
import { fileSlug, formatError } from "./format";
import { saveMarkdown } from "./saveMarkdown";
import type { Notify } from "./toasts";

interface RoadmapActionsOptions {
  onDataChanged: () => Promise<void>;
  onNotify: Notify;
  onError: (message: string) => void;
}

const nameOf = (roadmaps: RoadmapSummary[]) =>
  roadmaps.length === 1 ? `"${roadmaps[0].name}"` : `${roadmaps.length} roadmaps`;

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Says what a permanent delete removes, for the message shown before the second click. */
export function describeDeletion(roadmaps: RoadmapSummary[]): string {
  const topics = roadmaps.reduce((sum, r) => sum + r.totalTopics, 0);
  const milestones = roadmaps.reduce((sum, r) => sum + r.totalMilestones, 0);
  const what = roadmaps.length === 1 ? "this roadmap" : count(roadmaps.length, "roadmap");
  const contents =
    topics + milestones > 0
      ? ` with ${count(topics, "topic")} and ${count(milestones, "milestone")}`
      : "";
  const totals = topics + milestones > 0 ? " Your all-time totals will drop." : "";
  return `Deletes ${what}${contents}. This can't be undone.${totals} Logged sessions stay.`;
}

/**
 * The actions of the roadmap list and the roadmap page. Archive, restore and delete take several
 * roadmaps for Select mode. `onDone` runs before the data refresh, so that the page can close
 * before it would reload a roadmap that is gone.
 */
export function roadmapActions({ onDataChanged, onNotify, onError }: RoadmapActionsOptions) {
  const runEach = async (
    roadmaps: RoadmapSummary[],
    action: (roadmap: RoadmapSummary) => Promise<unknown>,
    notify?: (done: RoadmapSummary[]) => void,
    onDone?: () => void,
  ) => {
    const done: RoadmapSummary[] = [];
    try {
      for (const roadmap of roadmaps) {
        await action(roadmap);
        done.push(roadmap);
      }
      onDone?.();
    } catch (err) {
      onError(formatError(err));
    }
    // After an error, the ones before it did change.
    if (done.length > 0) {
      notify?.(done);
      await onDataChanged();
    }
  };

  return {
    togglePin: (roadmap: RoadmapSummary) =>
      runEach([roadmap], (r) => api.updateRoadmap(r.id, { isPinned: !r.isPinned })),

    archive: (roadmaps: RoadmapSummary[], onDone?: () => void) =>
      runEach(
        roadmaps,
        (r) => api.archiveRoadmap(r.id),
        (done) =>
          onNotify(
            `Archived ${nameOf(done)}`,
            async () => {
              for (const r of done) {
                await api.restoreRoadmap(r.id);
                // Archiving also unpins.
                if (r.isPinned) await api.updateRoadmap(r.id, { isPinned: true });
              }
              await onDataChanged();
            },
            { key: "archive", count: done.length, text: (n) => `Archived ${n} roadmaps` },
          ),
        onDone,
      ),

    restore: (roadmaps: RoadmapSummary[], onDone?: () => void) =>
      runEach(
        roadmaps,
        (r) => api.restoreRoadmap(r.id),
        (done) => onNotify(`Restored ${nameOf(done)}`),
        onDone,
      ),

    remove: (roadmaps: RoadmapSummary[], onDone?: () => void) =>
      runEach(
        roadmaps,
        (r) => api.deleteRoadmapPermanently(r.id),
        (done) => onNotify(`Deleted ${nameOf(done)} permanently`),
        onDone,
      ),

    exportMarkdown: async (roadmap: RoadmapSummary, withProgress: boolean) => {
      try {
        const markdown = await api.exportRoadmapMarkdown(roadmap.id, withProgress);
        const message = await saveMarkdown(
          `${fileSlug(roadmap.name)}.md`,
          markdown,
          nameOf([roadmap]),
        );
        if (message) onNotify(message);
      } catch (err) {
        onError(formatError(err));
      }
    },
  };
}

export type RoadmapActions = ReturnType<typeof roadmapActions>;
