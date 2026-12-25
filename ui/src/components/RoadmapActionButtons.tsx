import type { RoadmapSummary } from "../types";
import { describeDeletion, type RoadmapActions } from "../utils/roadmapActions";
import { ConfirmButton } from "./ConfirmButton";
import { IconButton } from "./IconButton";
import { ArchiveIcon, ExportIcon, PinIcon, RestoreIcon, TrashIcon } from "./Icons";

interface RoadmapActionButtonsProps {
  roadmap: RoadmapSummary;
  actions: RoadmapActions;
  /** Runs after the roadmap was archived or deleted. */
  onGone?: () => void;
}

/** What can be done with a roadmap, the same in the roadmap list and on the roadmap page. */
export function RoadmapActionButtons({ roadmap, actions, onGone }: RoadmapActionButtonsProps) {
  const { name, isPinned } = roadmap;
  const exportButton = (
    <IconButton
      icon={<ExportIcon />}
      tip="Export as Markdown"
      label={`Export ${name} as Markdown`}
      onClick={() => void actions.exportMarkdown(roadmap)}
    />
  );

  if (roadmap.archivedAt) {
    return (
      <>
        <IconButton
          icon={<RestoreIcon />}
          tip="Restore"
          label={`Restore ${name}`}
          onClick={() => void actions.restore([roadmap])}
        />
        {exportButton}
        <ConfirmButton
          icon={<TrashIcon />}
          label="Delete permanently"
          iconName={`Delete ${name} permanently`}
          confirmLabel="Click again to delete."
          confirmDetail={describeDeletion([roadmap])}
          onConfirm={() => void actions.remove([roadmap], onGone)}
        />
      </>
    );
  }

  return (
    <>
      <IconButton
        icon={<PinIcon filled={isPinned} />}
        className="sn-pin-btn"
        tip={isPinned ? "Unpin from sidebar" : "Pin to sidebar"}
        label={`Pin ${name} to sidebar`}
        aria-pressed={isPinned}
        onClick={() => void actions.togglePin(roadmap)}
      />
      {exportButton}
      <IconButton
        icon={<ArchiveIcon />}
        tip="Archive"
        label={`Archive ${name}`}
        onClick={() => void actions.archive([roadmap], onGone)}
      />
    </>
  );
}
