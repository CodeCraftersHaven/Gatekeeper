import { useEffect, useState } from "react";
import { ApiError, getLevelingRanks, removeLevelingRank, saveLevelingInterval, saveLevelingRank, type LevelingRanks as RankSettings } from "../lib/api";

const inputClass = "mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white";
const buttonClass = "rounded-lg bg-discord-green px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60";

export function LevelingRanks({ guildId }: { guildId: string }) {
    const [data, setData] = useState<RankSettings | null>(null);
    const [interval, setInterval] = useState("10");
    const [rank, setRank] = useState("1");
    const [mode, setMode] = useState<"existing" | "new">("existing");
    const [roleId, setRoleId] = useState("");
    const [roleName, setRoleName] = useState("");
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setData(null);
        setLoading(true);
        setError(null);
        getLevelingRanks(guildId)
            .then((result) => {
                if (cancelled) return;
                setData(result);
                setInterval(String(result.levelsPerRank));
            })
            .catch((err) => {
                if (!cancelled) setError(err instanceof ApiError ? err.message : "Failed to load rank settings.");
            })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [guildId]);

    const refresh = async (resetInterval = false) => {
        const result = await getLevelingRanks(guildId);
        setData(result);
        if (resetInterval) setInterval(String(result.levelsPerRank));
    };

    const run = async (action: () => Promise<unknown>, message: string, resetInterval = false) => {
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            await action();
            setNotice(message);
            try {
                await refresh(resetInterval);
            } catch (err) {
                setError(err instanceof ApiError ? `Saved, but refresh failed: ${err.message}` : "Saved, but rank settings could not be refreshed.");
            }
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to save rank settings.");
        } finally {
            setBusy(false);
        }
    };

    const refreshManually = async () => {
        if (data && interval !== String(data.levelsPerRank) && !window.confirm("Discard your unsaved interval change and refresh rank settings?")) return;
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            await refresh(true);
        } catch (err) {
            setError(err instanceof ApiError ? err.message : "Failed to refresh rank settings.");
        } finally {
            setBusy(false);
        }
    };

    const intervalValue = Number(interval);
    const rankValue = Number(rank);
    const validInterval = Number.isInteger(intervalValue) && intervalValue >= 1 && intervalValue <= 1000;
    const validRank = Number.isInteger(rankValue) && rankValue >= 1 && rankValue <= 250;
    const selectedRole = data?.roles.find((role) => role.id === roleId);
    const canSaveRole = mode === "new" ? roleName.trim().length > 0 && roleName.trim().length <= 100 : Boolean(selectedRole?.manageable);

    return <section className="mt-5 space-y-5 rounded-2xl border border-white/10 bg-white/5 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h2 className="font-semibold text-white">Rank roles</h2>
                <p className="mt-1 text-sm text-slate-400">Rank changes save immediately. Use Save changes above for the other leveling settings.</p>
            </div>
            <button type="button" onClick={() => void refreshManually()} disabled={busy || loading} className="rounded-lg border border-white/20 px-4 py-2 text-sm text-white disabled:opacity-60">Refresh ranks</button>
        </div>
        {loading && <p className="text-sm text-slate-400">Loading rank settings…</p>}
        {error && <p role="alert" className="rounded-lg border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200">{error}</p>}
        {notice && <p role="status" className="rounded-lg border border-green-400/30 bg-green-400/10 p-3 text-sm text-green-200">{notice}</p>}
        {data && <>
            <div className="rounded-xl border border-white/10 bg-[#121722] p-4">
                <label className="block max-w-xs text-sm text-slate-300">Levels per rank
                    <input type="number" min={1} max={1000} step={1} value={interval} disabled={busy} onChange={(event) => setInterval(event.target.value)} className={inputClass} />
                </label>
                <p className="mt-2 text-sm text-slate-400">Currently {data.levelsPerRank} levels per rank, starting at level 1. Changing the interval does not remove earned roles.</p>
                <button type="button" disabled={busy || !validInterval} onClick={() => void run(() => saveLevelingInterval(guildId, intervalValue), "Rank interval saved.", true)} className={`${buttonClass} mt-3`}>Save interval</button>
            </div>

            <div>
                <h3 className="font-semibold text-white">Configured ranks</h3>
                <p className="mt-1 text-sm text-slate-400">Members keep earned roles and receive missing eligible roles when they next earn XP. Only configured rank-ups are announced.</p>
                {data.ranks.length === 0 ? <p className="mt-3 text-sm text-slate-400">No rank roles configured yet.</p> : <ul className="mt-3 space-y-2">
                    {data.ranks.map((entry) => {
                        const role = data.roles.find((item) => item.id === entry.roleId);
                        return <li key={entry.rank} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#121722] p-3">
                            <span className="text-sm text-slate-200">
                                <strong>Rank {entry.rank}</strong> · levels {(entry.rank - 1) * data.levelsPerRank + 1}–{entry.rank * data.levelsPerRank} · {role ? `@${role.name}` : `Unavailable role (${entry.roleId})`}
                                {role && !role.manageable && <span className="text-amber-300"> · Bot cannot assign</span>}
                            </span>
                            <span className="flex gap-2">
                                <button type="button" disabled={busy} onClick={() => { setRank(String(entry.rank)); setMode("existing"); setRoleId(entry.roleId); }} className="rounded border border-white/20 px-3 py-1 text-sm text-white disabled:opacity-60">Edit</button>
                                <button type="button" disabled={busy} onClick={() => {
                                    if (window.confirm(`Remove Rank ${entry.rank}'s configuration? The Discord role and existing member roles will remain.`)) {
                                        void run(async () => {
                                            const result = await removeLevelingRank(guildId, entry.rank);
                                            if (!result.deleted) throw new ApiError("That rank is no longer configured. Refresh the list.", 404);
                                        }, `Rank ${entry.rank} configuration removed.`);
                                    }
                                }} className="rounded border border-red-400/40 px-3 py-1 text-sm text-red-300 disabled:opacity-60">Remove</button>
                            </span>
                        </li>;
                    })}
                </ul>}
            </div>

            <div className="rounded-xl border border-white/10 bg-[#121722] p-4">
                <h3 className="font-semibold text-white">Add or replace a rank role</h3>
                <p className="mt-1 text-sm text-slate-400">New roles have no permissions. Existing roles keep their permissions. The bot needs Manage Roles and must be above the role.</p>
                {!data.canManage && <p className="mt-2 text-sm text-amber-300">The bot does not have Manage Roles permission.</p>}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm text-slate-300">Rank number
                        <input type="number" min={1} max={250} step={1} value={rank} disabled={busy} onChange={(event) => setRank(event.target.value)} className={inputClass} />
                    </label>
                    <label className="block text-sm text-slate-300">Role source
                        <select value={mode} disabled={busy} onChange={(event) => setMode(event.target.value === "new" ? "new" : "existing")} className={inputClass}>
                            <option value="existing">Use existing role</option>
                            <option value="new">Create a new role</option>
                        </select>
                    </label>
                </div>
                {mode === "existing" ? <label className="mt-3 block text-sm text-slate-300">Existing role
                    <select value={roleId} disabled={busy} onChange={(event) => setRoleId(event.target.value)} className={inputClass}>
                        <option value="">Choose a role</option>
                        {roleId && !selectedRole && <option value={roleId} disabled>Unavailable role ({roleId})</option>}
                        {data.roles.map((role) => <option key={role.id} value={role.id} disabled={!role.manageable}>@{role.name}{role.manageable ? "" : " (bot cannot assign)"}</option>)}
                    </select>
                </label> : <label className="mt-3 block text-sm text-slate-300">New role name
                    <input value={roleName} maxLength={100} disabled={busy} onChange={(event) => setRoleName(event.target.value)} className={inputClass} />
                </label>}
                <button type="button" disabled={busy || !data.canManage || !validRank || !canSaveRole} onClick={() => void run(
                    async () => {
                        const result = await saveLevelingRank(guildId, rankValue, mode === "new" ? { name: roleName.trim() } : { roleId });
                        setRoleId(result.roleId);
                        setRoleName("");
                        setMode("existing");
                    },
                    `Rank ${rankValue} role saved. Previously earned roles remain.`,
                )} className={`${buttonClass} mt-4`}>Save rank role</button>
            </div>
        </>}
    </section>;
}
