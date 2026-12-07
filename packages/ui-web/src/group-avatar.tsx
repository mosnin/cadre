import { GROUP_AVATAR_RING, groupAvatarLayout, honeyCellMaskImage } from "@cadre/core";
import { type CSSProperties, memo } from "react";
import { BotAvatar } from "./bot-avatar.js";
import { HoneyCell } from "./honey-cell.js";
import { cn } from "./lib/utils.js";

export interface GroupAvatarMember {
  botId?: string;
  name?: string;
  /** Kept so roster rows pass through unchanged; a cell is always honey. */
  color: string;
  status?: string;
}

export interface GroupAvatarProps {
  members: GroupAvatarMember[];
  size?: number;
  className?: string;
}

/**
 * Each member's cell sits on a page-coloured hexagon a ring wider than it,
 * so overlapping cells cut each other out instead of smearing together.
 */
const cutOut: CSSProperties = {
  maskImage: honeyCellMaskImage(),
  maskSize: "100% 100%",
  WebkitMaskImage: honeyCellMaskImage(),
  WebkitMaskSize: "100% 100%",
};

export const GroupAvatar = memo(function GroupAvatar({
  members,
  size = 38,
  className,
}: GroupAvatarProps) {
  const firstMember = members[0];
  if (!firstMember) {
    return (
      <HoneyCell
        name=""
        size={size}
        tone="muted"
        className={cn("cadre-group-avatar text-muted-foreground", className)}
      >
        <svg
          aria-hidden="true"
          className="absolute inset-0 m-auto"
          width={Math.round(size * 0.44)}
          height={Math.round(size * 0.44)}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
          <circle cx="9" cy="7" r="4" />
          <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
          <path d="M16 3.13a4 4 0 0 1 0 7.75" />
        </svg>
      </HoneyCell>
    );
  }

  if (members.length === 1) {
    return (
      <BotAvatar
        name={firstMember.name ?? ""}
        identity={firstMember.botId ?? firstMember.name}
        size={size}
        status={firstMember.status}
        className={cn("cadre-group-avatar", className)}
      />
    );
  }

  const layout = groupAvatarLayout(size, members.length);
  const visibleMembers = members.slice(0, layout.visibleCount);

  return (
    <div
      className={cn("cadre-group-avatar relative select-none", className)}
      style={{ width: size, height: size, flex: "none" }}
    >
      {visibleMembers.map((member, index) => (
        <div
          key={member.botId ?? index}
          className="absolute flex items-center justify-center bg-background"
          style={
            {
              ...cutOut,
              width: layout.slot,
              height: layout.slot,
              zIndex: index + 1,
              ...layout.positions[index],
            } as CSSProperties
          }
        >
          <BotAvatar
            name={member.name ?? ""}
            identity={member.botId ?? member.name}
            size={layout.miniSize}
            status={member.status}
          />
        </div>
      ))}
      {layout.showOverflow && layout.overflowLabel ? (
        <div
          className="absolute right-0 bottom-0 z-[3] flex items-center justify-center bg-background"
          style={{ ...cutOut, width: layout.slot, height: layout.slot }}
        >
          <HoneyCell
            name={layout.overflowLabel}
            initials={layout.overflowLabel}
            size={layout.slot - GROUP_AVATAR_RING * 2}
            tone="muted"
          />
        </div>
      ) : null}
    </div>
  );
});
