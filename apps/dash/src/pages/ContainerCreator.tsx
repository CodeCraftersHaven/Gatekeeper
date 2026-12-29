import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Plus,
  Trash2,
} from "lucide-react";
import type { ContainerBlock, ContainerButtonStyle, ContainerContent } from "@gatekeeper/types";
import { ApiError, createContainer, getContainers, updateContainer } from "../lib/api";
import { GuildNavigationMenu } from "../components/GuildNavigationMenu";
import { Navbar } from "../components/Navbar";
import { Spinner } from "../components/Spinner";

type BlockType = ContainerBlock["type"];

interface FormState {
  name: string;
  color: string;
  blocks: ContainerBlock[];
}

const emptyForm = (): FormState => ({ name: "", color: "#5865f2", blocks: [] });

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isContainerBlock(value: unknown): value is ContainerBlock {
  if (!isRecord(value) || typeof value.id !== "string" || typeof value.type !== "string") {
    return false;
  }

  if (value.type === "text") {
    return typeof value.content === "string";
  }
  if (value.type === "separator") {
    return typeof value.divider === "boolean" && (value.spacing === "small" || value.spacing === "large");
  }
  if (value.type === "section") {
    const accessory = value.accessory;
    const validButton =
      isRecord(accessory) &&
      accessory.type === "button" &&
      typeof accessory.label === "string" &&
      (accessory.style === "link"
        ? typeof accessory.url === "string"
        : typeof accessory.style === "string" &&
          ["primary", "secondary", "success", "danger"].includes(accessory.style) &&
          typeof accessory.customId === "string");
    const validAccessory =
      accessory === undefined ||
      (isRecord(accessory) &&
        ((accessory.type === "thumbnail" &&
          typeof accessory.url === "string" &&
          (accessory.description === undefined || typeof accessory.description === "string") &&
          (accessory.spoiler === undefined || typeof accessory.spoiler === "boolean")) ||
          validButton));
    return Array.isArray(value.texts) && value.texts.every((text) => typeof text === "string") && validAccessory;
  }
  if (value.type === "gallery") {
    return Array.isArray(value.items) && value.items.every((item) =>
      isRecord(item) &&
      typeof item.url === "string" &&
      (item.description === undefined || typeof item.description === "string") &&
      (item.spoiler === undefined || typeof item.spoiler === "boolean")
    );
  }
  return false;
}

function legacyBlocks(components: unknown[]): ContainerBlock[] {
  const blocks: ContainerBlock[] = [];
  components.forEach((component, index) => {
    if (!isRecord(component) || typeof component.type !== "string") return;
    const id = typeof component.id === "string" ? component.id : `legacy-${index}`;

    if (component.type === "text" && typeof component.content === "string") {
      blocks.push({ id, type: "text", content: component.content });
      return;
    }
    if (component.type === "section") {
      const texts = [component.title, component.description].filter(
        (text): text is string => typeof text === "string" && text.length > 0
      );
      const accessory =
        typeof component.thumbnail === "string" && component.thumbnail
          ? { type: "thumbnail" as const, url: component.thumbnail }
          : undefined;
      blocks.push({ id, type: "section", texts: texts.length ? texts : [""], ...(accessory && { accessory }) });
      return;
    }
    if (component.type === "separator") {
      blocks.push({ id, type: "separator", divider: true, spacing: "small" });
      return;
    }
    if (component.type === "gallery" && Array.isArray(component.images)) {
      const items = component.images
        .filter((url): url is string => typeof url === "string")
        .map((url) => ({ url }));
      blocks.push({ id, type: "gallery", items });
    }
  });
  return blocks;
}

function readSavedContent(value: ContainerContent | string): { color: string; blocks: ContainerBlock[] } {
  const parsed: unknown = typeof value === "string" ? JSON.parse(value) : value;
  if (!isRecord(parsed)) return { color: "#5865f2", blocks: [] };

  const blocks = Array.isArray(parsed.blocks)
    ? parsed.blocks.filter(isContainerBlock)
    : Array.isArray(parsed.components)
      ? legacyBlocks(parsed.components)
      : [];
  const color =
    typeof parsed.color === "string" && /^#[\da-f]{6}$/i.test(parsed.color)
      ? parsed.color
      : "#5865f2";

  return { color, blocks };
}

function newBlock(type: BlockType): ContainerBlock {
  const id = crypto.randomUUID();
  switch (type) {
    case "text":
      return { id, type, content: "" };
    case "section":
      return { id, type, texts: [""] };
    case "separator":
      return { id, type, divider: true, spacing: "small" };
    case "gallery":
      return { id, type, items: [] };
  }
}

function isWebUrl(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function buttonPreviewClass(style: ContainerButtonStyle) {
  switch (style) {
    case "primary":
      return "bg-[#5865f2]";
    case "secondary":
    case "link":
      return "bg-[#4e5058]";
    case "success":
      return "bg-[#248046]";
    case "danger":
      return "bg-[#da373c]";
  }
}

const fieldClass =
  "mt-2 w-full rounded-lg border border-white/15 bg-[#121722] px-3 py-2.5 text-sm text-white outline-none transition focus:border-discord-blurple";

export default function ContainerCreator() {
  const { guildId, id } = useParams<{ guildId: string; id: string }>();
  const navigate = useNavigate();
  const [form, setForm] = useState<FormState>(emptyForm);
  const [loading, setLoading] = useState(Boolean(id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(true);

  useEffect(() => {
    if (!guildId || !id) {
      setLoading(false);
      setForm(emptyForm());
      return;
    }

    let cancelled = false;
    setLoading(true);
    getContainers(guildId)
      .then((containers) => {
        const container = containers.find((item) => item.id === id);
        if (!container) throw new Error("That saved container could not be found.");
        const content = readSavedContent(container.content);
        if (!cancelled) {
          setForm({ name: container.name, ...content });
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : err instanceof Error ? err.message : "Failed to load container.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [guildId, id]);

  function updateBlock(blockId: string, update: (block: ContainerBlock) => ContainerBlock) {
    setForm((current) => ({
      ...current,
      blocks: current.blocks.map((block) => (block.id === blockId ? update(block) : block)),
    }));
  }

  function moveBlock(index: number, direction: -1 | 1) {
    const destination = index + direction;
    if (destination < 0 || destination >= form.blocks.length) return;
    setForm((current) => {
      const blocks = [...current.blocks];
      [blocks[index], blocks[destination]] = [blocks[destination], blocks[index]];
      return { ...current, blocks };
    });
  }

  async function save() {
    if (!guildId || !form.name.trim()) {
      setError("Enter a name for this container.");
      return;
    }

    const invalidButton = form.blocks.some(
      (block) =>
        block.type === "section" &&
        block.accessory?.type === "button" &&
        (block.accessory.style === "link"
          ? !isWebUrl(block.accessory.url)
          : !block.accessory.customId.trim())
    );
    if (invalidButton) {
      setError("Link buttons need a valid URL, and other button styles need a custom ID.");
      return;
    }

    setSaving(true);
    setError(null);
    setNotice(null);
    const content: ContainerContent = { color: form.color, blocks: form.blocks };
    try {
      if (id) {
        await updateContainer(guildId, id, { name: form.name.trim(), content });
        setNotice("Container template updated.");
      } else {
        const created = await createContainer(guildId, { name: form.name.trim(), content });
        setNotice("Container template saved.");
        navigate(`/dashboard/guilds/${guildId}/containers/${created.id}`, { replace: true });
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to save container.");
    } finally {
      setSaving(false);
    }
  }

  if (!guildId) {
    return <div className="p-8 text-red-300">A server ID is required to use the Container Creator.</div>;
  }

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,_#1a1d29,_#0b0d12)]">
      <Navbar />
      <main className="mx-auto max-w-7xl px-6 py-10">
        <GuildNavigationMenu guildId={guildId} showSystemsLink />
        <header className="mt-8 flex flex-col justify-between gap-5 border-b border-white/10 pb-8 sm:flex-row sm:items-end">
          <div>
            <span className="text-xs font-semibold uppercase tracking-[0.25em] text-discord-green">Message builder</span>
            <h1 className="mt-3 text-3xl font-semibold text-white">Container Creator</h1>
            <p className="mt-2 max-w-2xl text-slate-400">
              Compose Discord Container V2 blocks and see the preview update as you edit. Save your work as a reusable template.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowPreview((current) => !current)}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/10"
          >
            {showPreview ? <EyeOff size={17} /> : <Eye size={17} />}
            {showPreview ? "Hide preview" : "Show preview"}
          </button>
        </header>

        {error && <div role="alert" className="mt-6 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
        {notice && <div role="status" className="mt-6 rounded-xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">{notice}</div>}

        {loading ? (
          <div className="flex items-center gap-3 py-20 text-slate-400"><Spinner /> Loading container…</div>
        ) : (
          <div className={`mt-8 grid items-start gap-6 ${showPreview ? "lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.85fr)]" : "grid-cols-1"}`}>
            <section className="space-y-5">
              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <h2 className="font-semibold text-white">Container details</h2>
                <label className="mt-4 block text-sm text-slate-300">
                  Name
                  <input
                    value={form.name}
                    onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
                    maxLength={30}
                    placeholder="Welcome message"
                    className={fieldClass}
                  />
                </label>
                <label className="mt-4 flex items-center gap-3 text-sm text-slate-300">
                  Accent color
                  <input
                    aria-label="Accent color"
                    type="color"
                    value={form.color}
                    onChange={(event) => setForm((current) => ({ ...current, color: event.target.value }))}
                    className="h-9 w-12 cursor-pointer rounded border border-white/15 bg-transparent"
                  />
                  <span className="font-mono text-xs text-slate-400">{form.color}</span>
                </label>
              </div>

              <div className="rounded-2xl border border-white/10 bg-white/5 p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-semibold text-white">Components <span className="text-slate-400">({form.blocks.length})</span></h2>
                    <p className="mt-1 text-xs text-slate-400">Add and reorder the blocks shown in your Discord message.</p>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {(["text", "section", "gallery", "separator"] as const).map((type) => (
                    <button
                      type="button"
                      key={type}
                      disabled={form.blocks.length >= 25}
                      onClick={() => setForm((current) => ({ ...current, blocks: [...current.blocks, newBlock(type)] }))}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-sm font-medium capitalize text-slate-200 transition hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Plus size={15} /> {type}
                    </button>
                  ))}
                </div>
                <div className="mt-4 space-y-3">
                  {form.blocks.map((block, index) => (
                    <article key={block.id} className="rounded-xl border border-white/10 bg-[#121722]/80 p-4">
                      <div className="mb-3 flex items-center justify-between">
                        <h3 className="text-sm font-semibold capitalize text-white">{index + 1}. {block.type}</h3>
                        <div className="flex items-center gap-1">
                          <button type="button" aria-label="Move component up" onClick={() => moveBlock(index, -1)} disabled={index === 0} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-30"><ChevronUp size={16} /></button>
                          <button type="button" aria-label="Move component down" onClick={() => moveBlock(index, 1)} disabled={index === form.blocks.length - 1} className="rounded p-1.5 text-slate-400 hover:bg-white/10 hover:text-white disabled:opacity-30"><ChevronDown size={16} /></button>
                          <button type="button" aria-label="Remove component" onClick={() => setForm((current) => ({ ...current, blocks: current.blocks.filter((item) => item.id !== block.id) }))} className="rounded p-1.5 text-red-300 hover:bg-red-400/10"><Trash2 size={16} /></button>
                        </div>
                      </div>
                      <BlockEditor block={block} update={(edit) => updateBlock(block.id, edit)} />
                    </article>
                  ))}
                  {form.blocks.length === 0 && <p className="rounded-lg border border-dashed border-white/15 px-4 py-8 text-center text-sm text-slate-400">No components yet. Add a block to start building your container.</p>}
                </div>
              </div>

              <div className="flex flex-col-reverse gap-3 sm:flex-row">
                <button type="button" onClick={() => navigate(`/dashboard/guilds/${guildId}`)} className="rounded-lg border border-white/15 px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/5">Cancel</button>
                <button type="button" onClick={() => void save()} disabled={saving || !form.name.trim()} className="flex-1 rounded-lg bg-discord-green px-5 py-3 text-sm font-semibold text-white transition hover:bg-discord-green/90 disabled:cursor-not-allowed disabled:opacity-60">
                  {saving ? "Saving…" : id ? "Update template" : "Save template"}
                </button>
              </div>
            </section>

            {showPreview && (
              <aside className="rounded-2xl border border-white/10 bg-white/5 p-5 lg:sticky lg:top-6">
                <h2 className="font-semibold text-white">Live preview</h2>
                <p className="mt-1 text-xs text-slate-400">Approximate Discord message appearance</p>
                <ContainerPreview form={form} />
              </aside>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

function BlockEditor({
  block,
  update,
}: {
  block: ContainerBlock;
  update: (edit: (block: ContainerBlock) => ContainerBlock) => void;
}) {
  if (block.type === "text") {
    return (
      <textarea
        value={block.content}
        onChange={(event) => update((current) => current.type === "text" ? { ...current, content: event.target.value } : current)}
        maxLength={4000}
        rows={3}
        placeholder="Write text or markdown…"
        className={fieldClass}
      />
    );
  }

  if (block.type === "separator") {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input type="checkbox" checked={block.divider} onChange={(event) => update((current) => current.type === "separator" ? { ...current, divider: event.target.checked } : current)} className="accent-discord-blurple" />
          Show divider line
        </label>
        <label className="text-sm text-slate-300">
          Spacing
          <select value={block.spacing} onChange={(event) => update((current) => current.type === "separator" ? { ...current, spacing: event.target.value as "small" | "large" } : current)} className={fieldClass}>
            <option value="small">Small</option>
            <option value="large">Large</option>
          </select>
        </label>
      </div>
    );
  }

  if (block.type === "section") {
    return (
      <div className="space-y-3">
        {block.texts.map((text, index) => (
          <div key={index} className="flex gap-2">
            <textarea
              value={text}
              onChange={(event) => update((current) => current.type === "section" ? { ...current, texts: current.texts.map((item, itemIndex) => itemIndex === index ? event.target.value : item) } : current)}
              maxLength={4000}
              rows={2}
              placeholder={`Section text ${index + 1}`}
              className={fieldClass}
            />
            {block.texts.length > 1 && <button type="button" aria-label="Remove section text" onClick={() => update((current) => current.type === "section" ? { ...current, texts: current.texts.filter((_, itemIndex) => itemIndex !== index) } : current)} className="mt-2 self-start rounded p-2 text-red-300 hover:bg-red-400/10"><Trash2 size={16} /></button>}
          </div>
        ))}
        {block.texts.length < 3 && <button type="button" onClick={() => update((current) => current.type === "section" ? { ...current, texts: [...current.texts, ""] } : current)} className="text-sm font-semibold text-discord-green">+ Add section text</button>}
        <label className="block text-sm text-slate-300">
          Accessory
          <select
            value={block.accessory?.type ?? "none"}
            onChange={(event) => update((current) => {
              if (current.type !== "section") return current;
              if (event.target.value === "none") {
                const { accessory: _accessory, ...section } = current;
                return section;
              }
              if (event.target.value === "thumbnail") {
                return { ...current, accessory: current.accessory?.type === "thumbnail" ? current.accessory : { type: "thumbnail", url: "" } };
              }
              return { ...current, accessory: current.accessory?.type === "button" ? current.accessory : { type: "button", label: "Open link", url: "", style: "link" } };
            })}
            className={fieldClass}
          >
            <option value="none">None</option>
            <option value="thumbnail">Thumbnail</option>
            <option value="button">Button</option>
          </select>
        </label>
        {block.accessory?.type === "thumbnail" && (
          <div className="space-y-2">
            <input type="url" value={block.accessory.url} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "thumbnail" ? { ...current, accessory: { ...current.accessory, url: event.target.value } } : current)} placeholder="Thumbnail image URL" className={fieldClass} />
            <input value={block.accessory.description ?? ""} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "thumbnail" ? { ...current, accessory: { ...current.accessory, description: event.target.value } } : current)} placeholder="Image description (optional)" className={fieldClass} />
            <label className="flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={block.accessory.spoiler ?? false} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "thumbnail" ? { ...current, accessory: { ...current.accessory, spoiler: event.target.checked } } : current)} className="accent-discord-blurple" />Mark as spoiler</label>
          </div>
        )}
        {block.accessory?.type === "button" && (
          <div className="space-y-2">
            <label className="block text-sm text-slate-300">
              Button style
              <select
                value={block.accessory.style}
                onChange={(event) => update((current) => {
                  if (current.type !== "section" || current.accessory?.type !== "button") return current;
                  const style = event.target.value as ContainerButtonStyle;
                  const label = current.accessory.label;
                  if (style === "link") {
                    return {
                      ...current,
                      accessory: {
                        type: "button",
                        style,
                        label,
                        url: current.accessory.style === "link" ? current.accessory.url : "",
                      },
                    };
                  }
                  return {
                    ...current,
                    accessory: {
                      type: "button",
                      style,
                      label,
                      customId:
                        current.accessory.style === "link"
                          ? `container-${current.id}`
                          : current.accessory.customId,
                    },
                  };
                })}
                className={fieldClass}
              >
                <option value="primary">Primary</option>
                <option value="secondary">Secondary</option>
                <option value="success">Success</option>
                <option value="danger">Danger</option>
                <option value="link">Link</option>
              </select>
            </label>
            <input value={block.accessory.label} maxLength={80} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "button" ? { ...current, accessory: { ...current.accessory, label: event.target.value } } : current)} placeholder="Button label" className={fieldClass} />
            {block.accessory.style === "link" ? (
              <input type="url" value={block.accessory.url} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "button" && current.accessory.style === "link" ? { ...current, accessory: { ...current.accessory, url: event.target.value } } : current)} placeholder="https://example.com" className={fieldClass} />
            ) : (
              <label className="block text-sm text-slate-300">
                Custom ID
                <input value={block.accessory.customId} maxLength={100} onChange={(event) => update((current) => current.type === "section" && current.accessory?.type === "button" && current.accessory.style !== "link" ? { ...current, accessory: { ...current.accessory, customId: event.target.value } } : current)} placeholder="container-action" className={fieldClass} />
                <span className="mt-1 block text-xs text-slate-400">Configure a bot interaction handler for this ID.</span>
              </label>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {block.items.map((item, index) => (
        <div key={index} className="rounded-lg border border-white/10 p-3">
          <div className="flex gap-2">
            <input type="url" value={item.url} onChange={(event) => update((current) => current.type === "gallery" ? { ...current, items: current.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, url: event.target.value } : entry) } : current)} placeholder="Image URL" className={fieldClass} />
            <button type="button" aria-label="Remove gallery image" onClick={() => update((current) => current.type === "gallery" ? { ...current, items: current.items.filter((_, itemIndex) => itemIndex !== index) } : current)} className="mt-2 self-start rounded p-2 text-red-300 hover:bg-red-400/10"><Trash2 size={16} /></button>
          </div>
          <input value={item.description ?? ""} onChange={(event) => update((current) => current.type === "gallery" ? { ...current, items: current.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, description: event.target.value } : entry) } : current)} placeholder="Image description (optional)" className={fieldClass} />
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-300"><input type="checkbox" checked={item.spoiler ?? false} onChange={(event) => update((current) => current.type === "gallery" ? { ...current, items: current.items.map((entry, itemIndex) => itemIndex === index ? { ...entry, spoiler: event.target.checked } : entry) } : current)} className="accent-discord-blurple" />Mark as spoiler</label>
        </div>
      ))}
      {block.items.length < 10 && <button type="button" onClick={() => update((current) => current.type === "gallery" ? { ...current, items: [...current.items, { url: "" }] } : current)} className="text-sm font-semibold text-discord-green">+ Add gallery image</button>}
    </div>
  );
}

function ContainerPreview({ form }: { form: FormState }) {
  return (
    <div className="mt-5 overflow-hidden rounded-xl border border-[#1e1f22] bg-[#313338] text-[#dbdee1] shadow-xl">
      <div className="flex items-center gap-2 border-b border-[#1e1f22] bg-[#2b2d31] px-4 py-3">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-[#5865f2] text-sm font-bold text-white">G</span>
        <span className="font-semibold text-white">Gatekeeper</span>
        <span className="rounded bg-[#5865f2] px-1 py-0.5 text-[0.65rem] font-semibold text-white">BOT</span>
        <span className="text-xs text-[#949ba4]">Today at 12:00 PM</span>
      </div>
      <div className="p-4">
        <div className="overflow-hidden rounded border border-[#1e1f22] bg-[#2b2d31]" style={{ borderLeft: `4px solid ${form.color}` }}>
          <div className="p-4">
            {form.blocks.length === 0 ? (
              <p className="text-sm text-[#949ba4]">Your container preview will appear here as you add components.</p>
            ) : (
              <div className="space-y-1">
                {form.blocks.map((block) => {
                  if (block.type === "text") {
                    return <div key={block.id} className="whitespace-pre-wrap break-words text-sm text-[#dbdee1]">{block.content || <span className="text-[#949ba4]">Text display</span>}</div>;
                  }
                  if (block.type === "separator") {
                    return <div key={block.id} className={block.divider ? "my-2 border-t border-white/15" : block.spacing === "large" ? "h-5" : "h-2"} />;
                  }
                  if (block.type === "section") {
                    return (
                      <div key={block.id} className="flex items-center justify-between gap-4 py-1">
                        <div className="min-w-0 flex-1 space-y-1">
                          {block.texts.map((text, index) => <p key={index} className="whitespace-pre-wrap break-words text-sm">{text || <span className="text-[#949ba4]">Section text</span>}</p>)}
                        </div>
                        {block.accessory?.type === "thumbnail" && isWebUrl(block.accessory.url) && <img src={block.accessory.url} alt={block.accessory.description ?? ""} className={`h-16 w-16 shrink-0 rounded object-cover ${block.accessory.spoiler ? "blur-md hover:blur-none" : ""}`} />}
                        {block.accessory?.type === "button" && <span className={`shrink-0 rounded px-3 py-2 text-xs font-semibold text-white ${buttonPreviewClass(block.accessory.style)}`}>{block.accessory.label || "Button"}</span>}
                      </div>
                    );
                  }
                  const images = block.items.filter((item) => isWebUrl(item.url)).slice(0, 10);
                  return (
                    <div key={block.id} className="grid grid-cols-2 gap-2 py-1 sm:grid-cols-3">
                      {images.map((item, index) => <img key={`${block.id}-${index}`} src={item.url} alt={item.description ?? ""} className={`max-h-48 min-h-24 w-full rounded object-cover ${item.spoiler ? "blur-md hover:blur-none" : ""}`} />)}
                      {images.length === 0 && <span className="col-span-full text-xs text-[#949ba4]">Gallery images appear here as you add valid URLs.</span>}
                    </div>
                  );
                })}
              </div>
            )}
            <div className="mt-3 border-t border-white/10 pt-2 text-xs text-[#949ba4]">This message was sent by an admin of this server, not by Gatekeeper.</div>
          </div>
        </div>
      </div>
    </div>
  );
}
