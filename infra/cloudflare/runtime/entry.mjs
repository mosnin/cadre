import { Container, getContainer } from "@cloudflare/containers";

// A single instance owns the API and Graphile job runner while requests are active.
export class Runtime extends Container {
  defaultPort = 3100;
  sleepAfter = "3m";
  enableInternet = true;
  constructor(ctx, env) {
    super(ctx, env);
    this.envVars = {
      NODE_ENV: "production",
      PORT: "3100",
      DATA_DIR: "/tmp/runtime",
      STORAGE_PROVIDER: "r2-gateway",
      WAKEUP_DRIVER: "graphile",
      SIGNUPS_ENABLED: "false",
      MCP_STDIO_ENABLED: "false",
      ...JSON.parse(env.RUNTIME_CONFIG || "{}"),
      DATABASE_URL: env.DATABASE_URL,
    };
  }
  async fetch(request) {
    await this.startAndWaitForPorts(3100, {
      portReadyTimeoutMS: 90000,
      abort: request.signal,
    });
    return super.fetch(request);
  }
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path !== "/health" && !/^\/(?:api|rpc)\//.test(path))
      return new Response(null, { status: 404 });
    if (!env.DATABASE_URL || !env.RUNTIME_CONFIG) {
      return new Response("Runtime is not configured", {
        status: 503,
        headers: { "cache-control": "no-store" },
      });
    }
    return getContainer(env.RUNTIME, "primary").fetch(request);
  },
};
