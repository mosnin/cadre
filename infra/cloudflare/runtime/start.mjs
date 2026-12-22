import { spawn, spawnSync } from "node:child_process";

const migration = spawnSync("pnpm", ["--filter", "@rakazo/db", "migrate"], { stdio: "inherit" });
if (migration.status !== 0) process.exit(migration.status ?? 1);

const children = [
  spawn("pnpm", ["--filter", "@rakazo/api", "start"], {
    stdio: "inherit",
    env: { ...process.env, API_HOST: "0.0.0.0", API_PORT: process.env.PORT ?? "3100" },
  }),
  spawn("pnpm", ["--filter", "@rakazo/worker", "start"], { stdio: "inherit", env: process.env }),
];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  const deadline = setTimeout(() => {
    for (const child of children) child.kill("SIGKILL");
    process.exit(code);
  }, 20000);
  Promise.all(
    children.map((child) =>
      child.exitCode !== null
        ? Promise.resolve()
        : new Promise((resolve) => child.once("exit", resolve)),
    ),
  ).then(() => {
    clearTimeout(deadline);
    process.exit(code);
  });
}
for (const child of children) {
  child.once("error", () => stop(1));
  child.once("exit", (code) => stop(code ?? 1));
}
process.once("SIGTERM", () => stop());
process.once("SIGINT", () => stop());
