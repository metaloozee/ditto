import { env, waitUntil } from "cloudflare:workers";

import { createAuth } from "./auth.ts";

export const auth = createAuth(env, waitUntil);
