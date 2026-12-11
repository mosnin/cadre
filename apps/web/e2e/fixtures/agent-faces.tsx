import { BotAvatar, GroupAvatar } from "@cadre/ui-web";
import { createRoot } from "react-dom/client";
import "../../src/styles.css";

// Every agent face at the sizes the app draws: rows are painted (no canvas),
// the large faces draw the live shader, at most four at once. `#dark` renders
// the dark theme.
const dark = location.hash === "#dark";
document.documentElement.dataset.theme = dark ? "dark" : "light";
document.documentElement.classList.toggle("dark", dark);

const AGENTS = [
  { name: "Maya", color: "#3380FF", status: "idle" },
  { name: "Otto", color: "#D9508A", status: "running" },
  { name: "Rhea", color: "#26BF8C", status: "waiting_input" },
  { name: "Juno", color: "#F2A93B", status: "paused" },
];

createRoot(document.getElementById("root")!).render(
  <main className="min-h-screen bg-background p-6 text-foreground">
    <section
      aria-label="Rows"
      className="mb-6 max-w-md rounded-xl border border-border bg-card p-3"
    >
      {AGENTS.map((agent) => (
        <div key={agent.name} className="flex items-center gap-3 py-1.5">
          <BotAvatar color={agent.color} identity={agent.name} status={agent.status} size={32} />
          <span className="text-sm">{agent.name}</span>
        </div>
      ))}
      <div className="flex items-center gap-3 py-1.5">
        <GroupAvatar members={AGENTS.slice(0, 2)} size={32} />
        <span className="text-sm">Maya and Otto</span>
      </div>
    </section>
    <section aria-label="Large" className="flex flex-wrap gap-4">
      {AGENTS.concat({ name: "Ivo", color: "#7C5CFF", status: "idle" }).map((agent) => (
        <BotAvatar
          key={agent.name}
          color={agent.color}
          identity={agent.name}
          status={agent.status}
          size={96}
          label={agent.name}
        />
      ))}
    </section>
  </main>,
);
