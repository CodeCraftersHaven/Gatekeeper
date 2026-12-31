import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "../lib/api";

export function InviteJoined() {
  const [params] = useSearchParams();
  const [receipt] = useState(() => window.location.hash.slice(1));
  const [showPrompt, setShowPrompt] = useState(Boolean(receipt));
  const [deleting, setDeleting] = useState(false);
  const [message, setMessage] = useState("");
  const discordUrl = `https://discord.com/channels/${encodeURIComponent(params.get("gid") ?? "@me")}`;

  async function deleteInfo() {
    setDeleting(true);
    try {
      await apiFetch("/inv/forget", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ receipt }),
      });
      setMessage("Your info has been deleted.");
      setShowPrompt(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Your info could not be deleted.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-6 text-center text-white">
      <div>
        <h1 className="text-2xl font-bold">{params.has("already") ? "You're already a member" : "You're in!"}</h1>
        {!showPrompt && message && <p className="mt-3 text-sm text-slate-300">{message}</p>}
        <a href={discordUrl} className="mt-6 inline-block rounded-xl bg-[#5865f2] px-6 py-3 font-semibold hover:bg-[#4752c4]">
          Continue to Discord
        </a>
      </div>

      {showPrompt && (
        <div role="dialog" aria-modal="true" aria-labelledby="delete-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6">
          <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#1e1f22] p-6">
            <h2 id="delete-title" className="text-lg font-bold">Delete your info?</h2>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Your join has been recorded and our access to your account has been removed. We can also erase your Discord ID from the invite records. Your inviter keeps the credit, and we keep a scrambled fingerprint so a rejoin isn't counted twice.
            </p>
            {message && <p className="mt-3 text-sm text-red-300">{message}</p>}
            <div className="mt-6 flex justify-center gap-3">
              <button type="button" onClick={() => { setMessage(""); setShowPrompt(false); }} className="rounded-xl border border-white/15 px-4 py-2">
                Keep it
              </button>
              <button type="button" onClick={deleteInfo} disabled={deleting} className="rounded-xl bg-red-600 px-4 py-2 font-semibold disabled:opacity-50">
                {deleting ? "Deleting…" : "Delete my info"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
