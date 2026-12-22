// A simulated auth.openai.com for the tests beside it: discovery, the signing key and the
// authorization-code exchange.
import { ISSUER } from "./id-token.ts";

const EMAIL = "owner@example.org";

/** The client ID OpenAI issues to the simulated Sign in with ChatGPT registration. */
export const SIWC_CLIENT_ID = "oaiapp_SIMULATED_client";
/** The grant as OpenAI states it in the token response: sorted. */
const SIWC_GRANTED_SCOPE =
	"chatgpt.tokens.use.direct email offline_access openid profile resource.invoke";
const SIWC_RESOURCE = "https://api.openai.com/v1";

const base64url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");

/** An RS256 key that signs ID tokens, and the JWKS document that publishes it. */
export async function signingKey(kid = "sim-key-1") {
	const pair = await crypto.subtle.generateKey(
		{
			name: "RSASSA-PKCS1-v1_5",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-256",
		},
		true,
		["sign", "verify"],
	);
	const publicJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const jwks = { keys: [{ ...publicJwk, kid, alg: "RS256", use: "sig" }] };
	async function sign(claims: Record<string, unknown>) {
		const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));
		const input = `${encode({ alg: "RS256", kid, typ: "JWT" })}.${encode(claims)}`;
		const signature = await crypto.subtle.sign(
			"RSASSA-PKCS1-v1_5",
			pair.privateKey,
			new TextEncoder().encode(input),
		);
		return `${input}.${base64url(new Uint8Array(signature))}`;
	}
	return { kid, jwks, sign };
}

/** Serves a sign-in whose ID token carries `nonce()`: normally the one the authorize request sent. */
export function simulatedProvider(signIn: {
	sign(claims: Record<string, unknown>): Promise<string>;
	jwks: unknown;
	nonce(): string;
}) {
	const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
		const request = new Request(input, init);
		if (request.url === `${ISSUER}/.well-known/openid-configuration`) {
			return Response.json({ issuer: ISSUER, jwks_uri: `${ISSUER}/.well-known/jwks.json` });
		}
		if (request.url === `${ISSUER}/.well-known/jwks.json`) return Response.json(signIn.jwks);
		if (request.url !== `${ISSUER}/api/accounts/oauth/token`) {
			return new Response("unexpected host", { status: 599 });
		}
		const form = new URLSearchParams(await request.text());
		if (
			form.get("grant_type") !== "authorization_code" ||
			form.get("client_id") !== SIWC_CLIENT_ID ||
			form.get("redirect_uri") !== "http://127.0.0.1:1455/auth/callback" ||
			form.get("resource") !== SIWC_RESOURCE ||
			!form.get("code") ||
			!form.get("code_verifier")
		) {
			return Response.json({ error: "invalid_grant" }, { status: 400 });
		}
		const now = Math.floor(Date.now() / 1000);
		return Response.json({
			access_token: "at_SIMULATED",
			refresh_token: "rt_SIMULATED",
			id_token: await signIn.sign({
				iss: ISSUER,
				aud: SIWC_CLIENT_ID,
				sub: "user-SIMULATED",
				email: EMAIL,
				iat: now,
				exp: now + 3600,
				nonce: signIn.nonce(),
			}),
			token_type: "Bearer",
			expires_in: 3600,
			scope: SIWC_GRANTED_SCOPE,
		});
	};
	return { fetch };
}
