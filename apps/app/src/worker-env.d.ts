import type { AuthEnv } from "./lib/auth.ts";

declare global {
	namespace Cloudflare {
		interface Env extends AuthEnv {}
	}
}
