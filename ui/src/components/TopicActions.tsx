import type { ReactNode } from "react";
import { ConfirmButton } from "./ConfirmButton";
import { IconButton } from "./IconButton";
import { ArrowDownIcon, ArrowUpIcon, EditIcon, MoreIcon, TrashIcon } from "./Icons";
import { MenuButton } from "./MenuButton";

interface TopicActionsProps {
  title: string;
  isFirst: boolean;
  isLast: boolean;
  otherMilestones: { id: string; label: string }[];
  onRename: () => void;
  onMove: (delta: -1 | 1) => void;
  onMoveToMilestone: (milestoneId: string) => void;
  onRemove: () => void;
  /** The buttons that always show, between the quick icons and the menu. */
  children: ReactNode;
}

/**
 * The menu always shows and holds every action. The quick icons are shortcuts for the row under
 * the pointer or keyboard, and are left out on narrow windows and touchscreens.
 */
export function TopicActions({
  title,
  isFirst,
  isLast,
  otherMilestones,
  onRename,
  onMove,
  onMoveToMilestone,
  onRemove,
  children,
}: TopicActionsProps) {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <div className="sn-row-icons sn-topic-quick" role="group" aria-label={`Actions for ${title}`}>
        <IconButton icon={<EditIcon />} tip="Rename" label={`Rename ${title}`} onClick={onRename} />
        <IconButton
          icon={<ArrowUpIcon />}
          tip="Move up"
          label={`Move ${title} up`}
          disabled={isFirst}
          onClick={() => onMove(-1)}
        />
        <IconButton
          icon={<ArrowDownIcon />}
          tip="Move down"
          label={`Move ${title} down`}
          disabled={isLast}
          onClick={() => onMove(1)}
        />
        <ConfirmButton
          icon={<TrashIcon />}
          label="Remove"
          iconName={`Remove ${title}`}
          confirmLabel="Click again to remove"
          onConfirm={onRemove}
        />
      </div>
      {children}
      <MenuButton
        icon={<MoreIcon />}
        label="More"
        name={`More for ${title}`}
        items={[
          { label: "Rename", onSelect: onRename },
          { label: "Move up", disabled: isFirst, staysOpen: true, onSelect: () => onMove(-1) },
          { label: "Move down", disabled: isLast, staysOpen: true, onSelect: () => onMove(1) },
          ...(otherMilestones.length > 0
            ? [
                {
                  label: "Move to milestone…",
                  items: otherMilestones.map((m) => ({
                    label: m.label,
                    onSelect: () => onMoveToMilestone(m.id),
                  })),
                },
              ]
            : []),
          { label: "Remove", confirmLabel: "Click again to remove", onSelect: onRemove },
        ]}
      />
    </div>
  );
}
