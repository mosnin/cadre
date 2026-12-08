import { groupAvatarLayout } from "@cadre/core";
import { People } from "@cadre/ui-web/jiggicons";
import { type CSSProperties, memo } from "react";
import { BotAvatar } from "./bot-avatar.js";
import { cn } from "./lib/utils.js";

export interface GroupAvatarMember {
  botId?: string;
  name?: string;
  color: string;
  status?: string;
}

export interface GroupAvatarProps {
  members: GroupAvatarMember[];
  size?: number;
  className?: string;
}

export const GroupAvatar = memo(function GroupAvatar({
  members,
  size = 38,
  className,
}: GroupAvatarProps) {
  const firstMember = members[0];
  if (!firstMember) {
    return (
      <div
        className={cn(
          "cadre-group-avatar relative flex items-center justify-center rounded-full border border-border bg-muted text-muted-foreground",
          className,
        )}
        style={{ width: size, height: size, flex: "none" }}
      >
        <People animate="none" size={Math.round(size * 0.48)} />
      </div>
    );
  }

  if (members.length === 1) {
    return (
      <BotAvatar
        color={firstMember.color}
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
          className="absolute flex items-center justify-center overflow-hidden rounded-full bg-background"
          style={
            {
              width: layout.slot,
              height: layout.slot,
              zIndex: index + 1,
              ...layout.positions[index],
            } as CSSProperties
          }
        >
          <BotAvatar
            color={member.color}
            identity={member.botId ?? member.name}
            size={layout.miniSize}
            status={member.status}
          />
        </div>
      ))}
      {layout.showOverflow && layout.overflowLabel ? (
        <div
          className="absolute right-0 bottom-0 z-[3] flex items-center justify-center overflow-hidden rounded-full bg-accent text-[10px] font-semibold text-foreground"
          style={{
            width: layout.slot,
            height: layout.slot,
          }}
        >
          {layout.overflowLabel}
        </div>
      ) : null}
    </div>
  );
});
