import crypto from "node:crypto";
import { prisma } from "@gatekeeper/database";

const KICK_AUTH_URL = "https://id.kick.com/oauth/authorize";
const KICK_TOKEN_URL = "https://id.kick.com/oauth/token";
const DEFAULT_STATE_TTL_MS = 10 * 60 * 1000;

export const KICK_DEFAULT_SCOPES = [
  "user:read",
  "channel:read",
  "chat:write",
  "events:subscribe",
] as const;

export interface KickTokenResponse {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  token_type?: string;
  scope?: string;
}

export interface CreateKickAuthUrlOptions {
  redirectUri: string;
  scopes?: readonly string[];
  guildId?: string;
  userId?: string;
  redirectTo?: string;
  ttlMs?: number;
}

function toBase64Url(buf: Buffer): string {
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = toBase64Url(crypto.randomBytes(32));
  const codeChallenge = toBase64Url(
    crypto.createHash("sha256").update(codeVerifier).digest()
  );
  return { codeVerifier, codeChallenge };
}

export async function createKickAuthorizationUrl(
  options: CreateKickAuthUrlOptions
): Promise<{ url: string; state: string; expiresAt: Date }> {
  const clientId = process.env.KICK_CLIENT_ID;
  if (!clientId) {
    throw new Error("Missing KICK_CLIENT_ID");
  }

  const state = toBase64Url(crypto.randomBytes(24));
  const { codeVerifier, codeChallenge } = generatePkcePair();
  const expiresAt = new Date(Date.now() + (options.ttlMs ?? DEFAULT_STATE_TTL_MS));
  const scopes = options.scopes ?? KICK_DEFAULT_SCOPES;

  await prisma.kickOAuthState.create({
    data: {
      state,
      codeVerifier,
      guildId: options.guildId ?? null,
      userId: options.userId ?? null,
      redirectTo: options.redirectTo ?? null,
      expiresAt,
    },
  });

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: options.redirectUri,
    scope: scopes.join(" "),
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    state,
  });

  return {
    url: `${KICK_AUTH_URL}?${params.toString()}`,
    state,
    expiresAt,
  };
}

export async function exchangeKickAuthCode(params: {
  code: string;
  state: string;
  redirectUri: string;
}): Promise<{
  tokens: KickTokenResponse;
  oauthState: {
    guildId: string | null;
    userId: string | null;
    redirectTo: string | null;
  };
}> {
  const clientId = process.env.KICK_CLIENT_ID;
  const clientSecret = process.env.KICK_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Missing KICK_CLIENT_ID or KICK_CLIENT_SECRET");
  }

  const record = await prisma.kickOAuthState.findUnique({
    where: { state: params.state },
  });

  if (!record) {
    throw new Error("Invalid or already-used Kick OAuth state");
  }

  await prisma.kickOAuthState.delete({ where: { id: record.id } });

  if (record.expiresAt.getTime() <= Date.now()) {
    throw new Error("Expired Kick OAuth state");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: params.redirectUri,
    code: params.code,
    code_verifier: record.codeVerifier,
  });

  const res = await fetch(KICK_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });

  if (!res.ok) {
    throw new Error(
      `Kick OAuth token exchange failed (${res.status}): ${await res.text()}`
    );
  }

  const tokens = (await res.json()) as KickTokenResponse;

  return {
    tokens,
    oauthState: {
      guildId: record.guildId,
      userId: record.userId,
      redirectTo: record.redirectTo,
    },
  };
}

export async function pruneExpiredKickOAuthStates(): Promise<number> {
  const { count } = await prisma.kickOAuthState.deleteMany({
    where: { expiresAt: { lte: new Date() } },
  });
  return count;
}
