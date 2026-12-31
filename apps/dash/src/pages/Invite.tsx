import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { API_BASE_URL, apiFetch } from "../lib/api";

type InviteInfo = {
  code: string;
  gid: string;
  uuid: string | null;
  server: { name: string; iconUrl: string | null; memberCount: number };
  inviter: { username: string; avatarUrl: string | null } | null;
  fallbackUrl: string;
};

const ERRORS: Record<string, string> = {
  cancelled: "You didn't authorize the login, so nothing was saved.",
  expired: "The login took too long. Please try again.",
  inactive: "This invite link is no longer active.",
  join: "Discord didn't let us add you. You may be banned from this server or at your server limit.",
};

const longQuery = ({ code, gid, uuid }: InviteInfo) => `code=${code}&gid=${gid}${uuid ? `&uuid=${uuid}` : ""}`;

export function Invite() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const requested = useRef(false);
  const error = ERRORS[params.get("error") ?? ""];

  useEffect(() => {
    if (requested.current) return;
    requested.current = true;
    apiFetch<InviteInfo>(`/inv/info?${params}`)
      .then((info) => {
        setInvite(info);
        const failure = params.get("error");
        navigate(`/inv?${longQuery(info)}${failure ? `&error=${failure}` : ""}`, { replace: true });
      })
      .catch(() => setFailed(true));
  }, [params, navigate]);

  return (
    <div className="flex min-h-full items-center justify-center p-6 text-white">
      <div className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-8 text-center">
        {failed && <p>This invite link is not active.</p>}
        {!failed && !invite && <p>Loading your invite…</p>}
        {invite && (
          <>
            {invite.server.iconUrl && <img src={invite.server.iconUrl} alt="" className="mx-auto h-20 w-20 rounded-3xl" />}
            <p className="mt-4 text-sm text-slate-400">You've been invited to join</p>
            <h1 className="mt-1 text-2xl font-bold">{invite.server.name}</h1>
            <p className="text-sm text-slate-400">{invite.server.memberCount.toLocaleString()} members</p>
            {invite.inviter && (
              <p className="mt-4 flex items-center justify-center gap-2">
                {invite.inviter.avatarUrl && <img src={invite.inviter.avatarUrl} alt="" className="h-6 w-6 rounded-full" />}
                <span>Invited by <strong>{invite.inviter.username}</strong></span>
              </p>
            )}
            {error && <p className="mt-4 text-sm text-red-300">{error}</p>}
            <a
              href={`${API_BASE_URL}/inv/authorize?code=${invite.code}`}
              className="mt-6 block rounded-xl bg-[#5865f2] px-4 py-3 font-semibold hover:bg-[#4752c4]"
            >
              Continue with Discord
            </a>
            {error && <a href={invite.fallbackUrl} className="mt-3 block text-sm text-slate-400 underline">Use the server's standard invite instead</a>}
            <p className="mt-4 text-xs leading-5 text-slate-400">
              Continuing shares your Discord username and ID and adds you to this server. Your ID is saved to credit your inviter.
              You're free not to continue, and you have every right to delete your info.{" "}
              <Link to="/terms" target="_blank" className="underline">Terms</Link> · <Link to="/privacy" target="_blank" className="underline">Privacy</Link>
            </p>
          </>
        )}
      </div>
    </div>
  );
}
