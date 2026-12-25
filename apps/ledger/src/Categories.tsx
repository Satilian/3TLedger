import { useEffect, useRef, useState } from "react";
import {
  Archive,
  Plus,
  X,
  Check,
  House,
  ShoppingCart,
  Utensils,
  Car,
  Heart,
  ShoppingBag,
  Film,
  Tag,
  Briefcase,
  Laptop,
  Gift,
  Wallet,
  Zap,
  Phone,
  Wifi,
  Calendar,
  Fuel,
  Wrench,
  Book,
  Bike,
  Plane,
  Shirt,
  Baby,
  PawPrint,
  Shield,
  Receipt,
  ChartLine,
  Landmark,
} from "lucide-react";
import "./categories.css";

const icons = {
  house: House,
  "shopping-cart": ShoppingCart,
  utensils: Utensils,
  car: Car,
  heart: Heart,
  "shopping-bag": ShoppingBag,
  film: Film,
  tag: Tag,
  briefcase: Briefcase,
  laptop: Laptop,
  gift: Gift,
  wallet: Wallet,
  zap: Zap,
  phone: Phone,
  wifi: Wifi,
  calendar: Calendar,
  fuel: Fuel,
  wrench: Wrench,
  book: Book,
  bike: Bike,
  plane: Plane,
  shirt: Shirt,
  baby: Baby,
  "paw-print": PawPrint,
  shield: Shield,
  receipt: Receipt,
  "chart-line": ChartLine,
  landmark: Landmark,
};
const colors = {
  indigo: "#5457d6",
  green: "#047857",
  amber: "#a16207",
  red: "#be3244",
  slate: "#475569",
  teal: "#087c78",
};
type Kind = "expense" | "income";
type Item = {
  count: number;
  totals: string;
  id: string;
  categoryId: string;
  type: Kind;
  name: string;
  icon: keyof typeof icons;
  color: keyof typeof colors;
  status: "available" | "active" | "archived";
  private: boolean;
};
type Mode = "add" | "edit" | "archive" | "restore";
const base = "/api/v1/categories";
async function api<T>(
  path: string,
  signal?: AbortSignal,
  method = "GET",
  body?: unknown,
): Promise<T> {
  const headers = new Headers();
  if (method !== "GET") {
    const session = await fetch("/api/v1/session", { cache: "no-store" });
    if (!session.ok) throw Error("Sign in again to continue.");
    headers.set("X-CSRF-Token", (await session.json()).csrfToken);
    headers.set("Content-Type", "application/json");
  }
  const locale = document.documentElement.lang || navigator.language;
  const response = await fetch(
    base +
      path +
      (path.includes("?") ? "&" : "?") +
      "locale=" +
      encodeURIComponent(locale),
    { method, signal, headers, cache: "no-store", body: JSON.stringify(body) },
  );
  if (!response.ok)
    throw Error(
      response.status === 409
        ? "This category already exists. Choose another name."
        : response.status === 401
          ? "Sign in again to continue."
          : "Could not access categories. Please try again.",
    );
  return response.json();
}
function Badge({ item }: { item: Item }) {
  const Symbol = icons[item.icon] || Tag;
  return (
    <span className="cat-badge" style={{ color: colors[item.color] }}>
      <Symbol size={20} />
    </span>
  );
}
function Editor({
  initial,
  action,
  kind,
  close,
}: {
  initial?: Item;
  action: Mode;
  kind: Kind;
  close: (saved: boolean) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [mode, setMode] = useState(action);
  const [source, setSource] = useState(initial);
  const [name, setName] = useState(initial?.name || "");
  const [icon, setIcon] = useState<Item["icon"]>(initial?.icon || "tag");
  const [color, setColor] = useState<Item["color"]>(initial?.color || "indigo");
  const [results, setResults] = useState<Item[]>([]);
  const [hint, setHint] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [personal, setPersonal] = useState(false);
  const query = mode === "archive" ? initial!.name : name.trim();
  const searching = mode === "add" && !source && !personal && query.length >= 2;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!searching) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const data = await api<{ suggestions: Item[] }>(
          "/suggestions?type=" + kind + "&q=" + encodeURIComponent(query),
          abort.signal,
        );
        if (abort.signal.aborted) return;
        setResults(data.suggestions);
        setHint(
          data.suggestions.length
            ? ""
            : "No matches. Create a private category.",
        );
      } catch {
        if (!abort.signal.aborted)
          setHint(
            "Suggestions unavailable. You can still create a private category.",
          );
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [name, query, searching, kind]);
  function select(item: Item) {
    setSource(item);
    setName(item.name);
    setColor(item.color);
    setIcon(item.icon);
    setError("");
    if (item.status === "archived") setMode("restore");
  }
  async function save() {
    setBusy(true);
    setError("");
    try {
      const changes = {
        name: source?.name === query ? undefined : query,
        icon: source?.icon === icon ? undefined : icon,
        color: source?.color === color ? undefined : color,
      };
      const path = "/" + source?.id;
      if (mode === "add") {
        await api(
          "",
          undefined,
          "POST",
          source
            ? { categoryId: source.categoryId, ...changes }
            : { type: kind, ...changes },
        );
      } else if (mode === "archive")
        await api(path + "/archive", undefined, "POST");
      else {
        if (mode === "restore")
          await api(
            path + "/restore",
            undefined,
            "POST",
            changes.name ? { name: changes.name } : undefined,
          );
        else if (Object.values(changes).some((v) => v !== undefined))
          await api(path, undefined, "PATCH", changes);
      }
      close(true);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const title = {
    add: "Add Category",
    edit: "Edit Category",
    archive: "Archive category?",
    restore: "Restore Category",
  }[mode];
  return (
    <dialog
      ref={dialog}
      aria-labelledby="cat-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close(false);
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && query) void save();
        }}
      >
        <div className="cat-row">
          <h2 id="cat-title">{title}</h2>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={() => close(false)}
          >
            <X />
          </button>
        </div>
        {mode === "archive" ? (
          <p>
            Past transactions will keep <strong>{query}</strong>. Restore it
            from the archive to use it again.
          </p>
        ) : (
          <>
            <label>
              {kind === "income" ? "Income" : "Expense"} category name
              <input
                autoFocus
                required
                maxLength={120}
                value={name}
                disabled={busy}
                onChange={(e) => {
                  setName(e.target.value);
                  setError("");
                  setResults([]);
                  setHint("Searching…");
                  if (mode === "add" && !source) setPersonal(false);
                }}
              />
            </label>
            {searching && (
              <div className="cat-suggest">
                <small role="status">{hint}</small>
                {results.map((item) => (
                  <button
                    type="button"
                    key={item.categoryId}
                    disabled={busy || item.status === "active"}
                    onClick={() => select(item)}
                  >
                    <Badge item={item} />
                    {item.name}
                    <small>
                      {
                        {
                          active: "Added",
                          available: "Select",
                          archived: "Restore",
                        }[item.status]
                      }
                    </small>
                  </button>
                ))}
                <button type="button" onClick={() => setPersonal(true)}>
                  <Plus />
                  Create “{query}” privately
                </button>
              </div>
            )}
            {mode === "add" && source ? (
              <button
                type="button"
                onClick={() => {
                  setSource(undefined);
                  setName("");
                  setIcon("tag");
                  setColor("indigo");
                }}
              >
                From catalog · Change selection
              </button>
            ) : (
              <small>
                {mode === "add"
                  ? "Only you can see your private categories."
                  : "Changes apply only to you."}
              </small>
            )}
            {mode !== "restore" && (
              <>
                <fieldset disabled={busy}>
                  <legend>Icon · {icon}</legend>
                  {Object.entries(icons).map(([key, I]) => (
                    <button
                      type="button"
                      key={key}
                      aria-label={key}
                      aria-pressed={key === icon}
                      onClick={() => setIcon(key as Item["icon"])}
                    >
                      <I size={19} />
                    </button>
                  ))}
                </fieldset>
                <fieldset disabled={busy}>
                  <legend>Color · {color}</legend>
                  {Object.entries(colors).map(([key, value]) => (
                    <button
                      type="button"
                      key={key}
                      aria-label={key}
                      aria-pressed={key === color}
                      onClick={() => setColor(key as Item["color"])}
                    >
                      <span style={{ background: value }}>
                        {color === key && <Check size={18} />}
                      </span>
                    </button>
                  ))}
                </fieldset>
              </>
            )}
          </>
        )}
        {error && <p role="alert">{error}</p>}
        <footer className="cat-row">
          {mode === "edit" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                setMode("archive");
              }}
            >
              Archive
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                mode === "archive" ? setMode("edit") : close(false)
              }
            >
              Cancel
            </button>
          )}
          <button className="cat-primary" disabled={busy || !query}>
            {busy
              ? "Saving…"
              : mode === "add"
                ? source
                  ? "Add Category"
                  : "Create Private Category"
                : mode === "edit"
                  ? "Save Changes"
                  : mode === "archive"
                    ? "Archive"
                    : "Restore"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

export function Categories() {
  const [kind, setKind] = useState<Kind>("expense");
  const [archive, setArchive] = useState(false);
  const [items, setItems] = useState<Item[]>();
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  const [editor, open] = useState<{ action: Mode; initial?: Item }>();
  useEffect(() => {
    const abort = new AbortController();
    setFailed(false);
    setItems(undefined);
    api<{ categories: Item[] }>(
      "?status=" + (archive ? "archived" : "active"),
      abort.signal,
    )
      .then((data) => {
        if (!abort.signal.aborted) setItems(data.categories);
      })
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [archive, revision]);
  const visible = items?.filter((i) => i.type === kind);
  return (
    <section className="ledger-categories">
      <header className="cat-row">
        <div>
          <h1>{archive ? "Archived Categories" : "Categories"}</h1>
          {items && (
            <small>
              {items.length} categories {archive ? "archived" : "defined"}
            </small>
          )}
        </div>
        <button
          aria-label={archive ? "Active categories" : "Archived categories"}
          title={archive ? "Active categories" : "Archived categories"}
          onClick={() => setArchive(!archive)}
        >
          {archive ? "Back" : <Archive size={20} />}
        </button>
        {!archive && (
          <button
            className="cat-primary"
            onClick={() => open({ action: "add" })}
          >
            <Plus size={18} />
            Add<span> Category</span>
          </button>
        )}
      </header>
      <div className="cat-tabs">
        {(["expense", "income"] as const).map((t) => (
          <button key={t} aria-pressed={kind === t} onClick={() => setKind(t)}>
            {t === "expense" ? "Expense" : "Income"} Categories
          </button>
        ))}
      </div>
      {failed ? (
        <p role="alert">
          Could not load categories.{" "}
          <button onClick={() => refresh((v) => v + 1)}>Retry</button>
        </p>
      ) : !items ? (
        <p role="status">Loading categories…</p>
      ) : (
        <>
          {!visible?.length && (
            <p>
              No {archive ? "archived " : ""}
              {kind} categories yet.
            </p>
          )}
          <div className="cat-grid">
            {visible?.map((i) => (
              <button
                key={i.id}
                onClick={() =>
                  open({ action: archive ? "restore" : "edit", initial: i })
                }
              >
                <Badge item={i} />
                <strong>{i.name}</strong>
                {archive ? (
                  <span>Restore</span>
                ) : (
                  <div className="cat-row">
                    <small>
                      Transactions <b>{i.count}</b>
                    </small>
                    <small>
                      Total <b>{i.totals || "0.00"}</b>
                    </small>
                  </div>
                )}
              </button>
            ))}
            {!archive && (
              <button
                className="cat-tile"
                onClick={() => open({ action: "add" })}
              >
                <Plus />
                Add {kind} category
              </button>
            )}
          </div>
        </>
      )}
      {editor && (
        <Editor
          {...editor}
          kind={kind}
          close={(saved) => {
            open(undefined);
            if (saved) refresh((v) => v + 1);
          }}
        />
      )}
    </section>
  );
}
export default Categories;
