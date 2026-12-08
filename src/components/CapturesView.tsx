"use client";

import { useEffect, useRef, useState } from "react";
import type { CaptureSummary } from "@/lib/captures";

/**
 * Watch-screenshot gallery: multi-select upload with per-file progress and
 * errors (drag & drop on desktop), thumbnail grid, fullscreen viewer with
 * date/label editing, deletion with confirmation and the opt-in Gemini
 * analysis (button hidden unless the server has a vision key).
 */

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

interface UploadItem {
  key: string;
  name: string;
  progress: number;
  status: "uploading" | "done" | "error";
  error: string | null;
}

function formatTakenOn(ymd: string | null): string {
  if (!ymd) return "date inconnue";
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return new Intl.DateTimeFormat("fr-FR", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d, 12, 0, 0)));
}

function uploadErrorText(code: string | undefined): string {
  switch (code) {
    case "unsupported_type":
      return "format non pris en charge (JPEG, PNG, WebP ou HEIC)";
    case "too_large":
      return "fichier trop lourd (10 Mo max)";
    case "write_failed":
      return "échec d’enregistrement";
    case "rate_limited":
      return "trop de requêtes — réessaie dans une minute";
    default:
      return "échec de l’envoi";
  }
}

function uploadOne(file: File, onProgress: (pct: number) => void): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    const form = new FormData();
    form.append("files", file);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/captures");
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };
    xhr.onload = () => {
      if (xhr.status === 201) {
        resolve({ ok: true });
        return;
      }
      let code: string | undefined;
      try {
        const body = JSON.parse(xhr.responseText) as {
          error?: string;
          errors?: { error?: string }[];
        };
        code = body.errors?.[0]?.error ?? body.error;
      } catch {
        code = undefined;
      }
      resolve({ ok: false, error: uploadErrorText(code) });
    };
    xhr.onerror = () => resolve({ ok: false, error: uploadErrorText(undefined) });
    xhr.send(form);
  });
}

export default function CapturesView({
  initialCaptures,
  visionEnabled,
}: {
  initialCaptures: CaptureSummary[];
  visionEnabled: boolean;
}) {
  const [captures, setCaptures] = useState<CaptureSummary[]>(initialCaptures);
  const [uploads, setUploads] = useState<UploadItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [viewerId, setViewerId] = useState<number | null>(null);
  const [editing, setEditing] = useState(false);
  const [editDate, setEditDate] = useState("");
  const [editLabel, setEditLabel] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const viewer = captures.find((c) => c.id === viewerId) ?? null;

  useEffect(() => {
    if (!viewer) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setViewerId(null);
        setEditing(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [viewer]);

  async function startUpload(files: File[]) {
    if (files.length === 0 || uploading) return;
    const items: UploadItem[] = files.map((file, i) => ({
      key: `${Date.now()}-${i}-${file.name}`,
      name: file.name,
      progress: 0,
      status: "uploading",
      error: null,
    }));
    setUploads(items);
    setUploading(true);
    setPageError(null);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const item = items[i];
      const patch = (update: Partial<UploadItem>) => {
        setUploads((list) =>
          list.map((entry) => (entry.key === item.key ? { ...entry, ...update } : entry)),
        );
      };
      if (file.size > MAX_UPLOAD_BYTES) {
        patch({ status: "error", error: uploadErrorText("too_large") });
        continue;
      }
      const result = await uploadOne(file, (pct) => {
        patch({ progress: pct });
      });
      if (result.ok) {
        patch({ status: "done", progress: 100 });
        // The new capture is the newest: pull the fresh list.
        try {
          const response = await fetch("/api/captures", { cache: "no-store" });
          if (response.ok) {
            const body = (await response.json()) as { captures: CaptureSummary[] };
            setCaptures(body.captures);
          }
        } catch {
          // Keep going: the next successful upload refreshes the list.
        }
      } else {
        patch({ status: "error", error: result.error ?? uploadErrorText(undefined) });
      }
    }
    setUploading(false);
    // Keep the per-file summary visible for a moment, then clear the done rows.
    setTimeout(() => {
      setUploads((list) => list.filter((entry) => entry.status === "error"));
    }, 1_500);
  }

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const files = [...(event.target.files ?? [])];
    event.target.value = "";
    void startUpload(files);
  }

  function onDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    const files = [...event.dataTransfer.files];
    void startUpload(files);
  }

  async function saveEdit() {
    if (!viewer) return;
    const label = editLabel.trim().slice(0, 200);
    const takenOn = editDate && /^\d{4}-\d{2}-\d{2}$/.test(editDate) ? editDate : undefined;
    try {
      const response = await fetch(`/api/captures/${viewer.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(takenOn ? { taken_on: takenOn } : {}), label }),
      });
      if (!response.ok) {
        setPageError("Modification refusée par le serveur.");
        return;
      }
      const body = (await response.json()) as { capture: CaptureSummary };
      setCaptures((list) =>
        list.map((c) => (c.id === body.capture.id ? body.capture : c)).sort(
          (a, b) =>
            (b.taken_on ?? b.created_at).localeCompare(a.taken_on ?? a.created_at) || b.id - a.id,
        ),
      );
      setEditing(false);
      setPageError(null);
    } catch {
      setPageError("Réseau indisponible — réessaie.");
    }
  }

  async function removeCapture(target: CaptureSummary) {
    if (!window.confirm("Supprimer cette capture ?")) return;
    try {
      const response = await fetch(`/api/captures/${target.id}`, { method: "DELETE" });
      if (!response.ok) {
        setPageError("Suppression refusée par le serveur.");
        return;
      }
      setCaptures((list) => list.filter((c) => c.id !== target.id));
      if (viewerId === target.id) setViewerId(null);
      setEditing(false);
      setPageError(null);
    } catch {
      setPageError("Réseau indisponible — réessaie.");
    }
  }

  async function analyzeCapture(target: CaptureSummary) {
    if (analyzing) return;
    const consent = window.confirm(
      "L’image sera envoyée à Google Gemini (gemini-2.5-flash) pour en extraire les chiffres. Continuer ?",
    );
    if (!consent) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    try {
      const response = await fetch(`/api/captures/${target.id}/analyze`, { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        setAnalyzeError(
          body.error === "rate_limited"
            ? "Trop de requêtes — réessaie dans une minute."
            : "L’analyse a échoué — réessaie plus tard.",
        );
        return;
      }
      const body = (await response.json()) as { capture: CaptureSummary };
      setCaptures((list) => list.map((c) => (c.id === body.capture.id ? body.capture : c)));
    } catch {
      setAnalyzeError("Réseau indisponible — réessaie.");
    } finally {
      setAnalyzing(false);
    }
  }

  const dropHandlers = {
    onDragOver: (event: React.DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(true);
    },
    onDragLeave: (event: React.DragEvent<HTMLDivElement>) => {
      if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
      setDragging(false);
    },
    onDrop,
  };

  return (
    <div className="h-full overflow-y-auto" data-vision-enabled={visionEnabled} {...dropHandlers}>
      <div className="px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))] md:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold">Captures</h1>
            <p className="mt-0.5 text-sm text-muted">
              Les écrans de ta montre, à portée de main.
            </p>
          </div>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-piste-blue px-4 text-sm font-semibold text-night transition hover:brightness-110 disabled:opacity-50"
          >
            {uploading ? "Envoi…" : "Ajouter une capture"}
          </button>
        </header>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={onPick}
          className="sr-only"
          aria-label="Choisir des captures"
        />

        {dragging && (
          <p className="mt-4 rounded-2xl border border-dashed border-piste-blue bg-piste-blue/10 px-4 py-6 text-center text-sm text-piste-blue">
            Dépose tes images ici
          </p>
        )}

        {uploads.length > 0 && (
          <ul className="mt-4 space-y-2">
            {uploads.map((item) => (
              <li
                key={item.key}
                className="rounded-xl border border-surface-2 bg-surface px-4 py-2.5 text-sm"
              >
                <div className="flex items-center justify-between gap-3">
                  <span className="truncate">{item.name}</span>
                  <span
                    className={
                      item.status === "error"
                        ? "text-piste-red"
                        : item.status === "done"
                          ? "text-piste-green"
                          : "text-muted"
                    }
                  >
                    {item.status === "uploading"
                      ? `${item.progress} %`
                      : item.status === "done"
                        ? "envoyée"
                        : item.error}
                  </span>
                </div>
                {item.status === "uploading" && (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
                    <div
                      className="h-full rounded-full bg-piste-blue transition-[width]"
                      style={{ width: `${item.progress}%` }}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}

        {pageError && (
          <p className="mt-4 rounded-xl border border-piste-red/40 bg-piste-red/10 px-4 py-2.5 text-sm text-piste-red">
            {pageError}
          </p>
        )}

        {captures.length === 0 ? (
          <div className="mt-10 flex flex-col items-center gap-4 rounded-2xl border border-dashed border-surface-2 bg-surface/40 px-6 py-12 text-center">
            <CapturesIcon />
            <p className="max-w-sm text-sm text-muted">
              Aucune capture pour l’instant. Ajoute l’écran de ta séance
              (montre connectée) — l’entraîneur pourra en parler.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="flex min-h-11 items-center gap-2 rounded-xl bg-piste-blue px-4 text-sm font-semibold text-night transition hover:brightness-110 disabled:opacity-50"
            >
              Ajouter une capture
            </button>
            <p className="text-xs text-muted">
              JPEG, PNG, WebP ou HEIC · 10 Mo max · glisser-déposer possible
            </p>
          </div>
        ) : (
          <ul className="mt-5 grid grid-cols-2 gap-3 min-[900px]:grid-cols-3 xl:grid-cols-4">
            {captures.map((capture) => (
              <li key={capture.id}>
                <button
                  type="button"
                  onClick={() => {
                    setViewerId(capture.id);
                    setEditing(false);
                    setAnalyzeError(null);
                  }}
                  className="w-full overflow-hidden rounded-2xl border border-surface-2 bg-surface text-left transition hover:brightness-110"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={`/api/captures/${capture.id}/file`}
                    alt={`Capture du ${formatTakenOn(capture.taken_on)}`}
                    loading="lazy"
                    className="aspect-[4/3] w-full bg-night object-cover"
                  />
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        {formatTakenOn(capture.taken_on)}
                      </span>
                      {capture.analyzed && (
                        <span className="rounded-full border border-piste-green/50 bg-piste-green/10 px-2 py-0.5 text-[0.7rem] font-medium text-piste-green">
                          analysée
                        </span>
                      )}
                    </div>
                    {capture.label && (
                      <p className="mt-0.5 truncate text-xs text-muted">{capture.label}</p>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {viewer && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-night/95"
          role="dialog"
          aria-modal="true"
          aria-label={`Capture du ${formatTakenOn(viewer.taken_on)}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setViewerId(null);
              setEditing(false);
            }
          }}
        >
          <header className="flex items-center justify-between gap-3 border-b border-surface-2 px-4 py-3">
            <p className="truncate text-base font-semibold">
              {viewer.label || `Capture du ${formatTakenOn(viewer.taken_on)}`}
            </p>
            <button
              type="button"
              onClick={() => {
                setViewerId(null);
                setEditing(false);
              }}
              aria-label="Fermer"
              className="flex min-h-11 min-w-11 items-center justify-center rounded-xl bg-surface-2 text-base transition hover:brightness-110"
            >
              ✕
            </button>
          </header>

          <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/captures/${viewer.id}/file`}
              alt={`Capture du ${formatTakenOn(viewer.taken_on)}`}
              className="max-h-full max-w-full rounded-xl object-contain"
            />
          </div>

          <div className="border-t border-surface-2 px-4 py-4">
            {viewer.analyzed && viewer.analysis_text && (
              <p className="mb-3 max-h-24 overflow-y-auto rounded-xl bg-surface px-4 py-2.5 text-sm text-muted">
                {viewer.analysis_text}
              </p>
            )}
            {analyzeError && <p className="mb-3 text-sm text-piste-red">{analyzeError}</p>}

            {editing ? (
              <div className="flex flex-col gap-2">
                <label className="text-xs text-muted">
                  Date de la séance
                  <input
                    type="date"
                    value={editDate}
                    onChange={(event) => setEditDate(event.target.value)}
                    className="mt-1 w-full rounded-xl border border-surface-2 bg-surface px-3 py-2.5 text-base text-ink"
                  />
                </label>
                <label className="text-xs text-muted">
                  Libellé
                  <input
                    type="text"
                    value={editLabel}
                    maxLength={200}
                    placeholder="Corde · blocs longs"
                    onChange={(event) => setEditLabel(event.target.value)}
                    className="mt-1 w-full rounded-xl border border-surface-2 bg-surface px-3 py-2.5 text-base text-ink placeholder:text-muted"
                  />
                </label>
                <div className="mt-1 flex gap-2">
                  <button
                    type="button"
                    onClick={() => void saveEdit()}
                    className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-piste-blue px-4 text-sm font-semibold text-night transition hover:brightness-110"
                  >
                    Enregistrer
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditing(false)}
                    className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-surface-2 px-4 text-sm font-medium transition hover:brightness-110"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditDate(viewer.taken_on ?? "");
                    setEditLabel(viewer.label ?? "");
                    setEditing(true);
                  }}
                  className="flex min-h-11 items-center gap-2 rounded-xl bg-surface-2 px-4 text-sm font-medium transition hover:brightness-110"
                >
                  Éditer date / libellé
                </button>
                {visionEnabled && !viewer.analyzed && (
                  <button
                    type="button"
                    onClick={() => void analyzeCapture(viewer)}
                    disabled={analyzing}
                    className="flex min-h-11 items-center gap-2 rounded-xl bg-gold px-4 text-sm font-semibold text-night transition hover:brightness-110 disabled:opacity-50"
                  >
                    {analyzing ? "Analyse…" : "Analyser"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void removeCapture(viewer)}
                  className="flex min-h-11 items-center gap-2 rounded-xl border border-piste-red/50 px-4 text-sm font-medium text-piste-red transition hover:bg-piste-red/10"
                >
                  Supprimer
                </button>
              </div>
            )}
            {visionEnabled && !viewer.analyzed && !editing && (
              <p className="mt-2 text-xs text-muted">
                Analyser envoie l’image à Google Gemini (gemini-2.5-flash) pour
                en extraire durée, FC, calories, zones et sauts.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function CapturesIcon() {
  return (
    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="5.5" width="17" height="13" rx="3" stroke="currentColor" strokeWidth="1.4" />
      <path d="M3.5 15.5l4.2-4.2a1.4 1.4 0 0 1 2 0l3.1 3.1m0 0l2.2-2.2a1.4 1.4 0 0 1 2 0l3.5 3.5" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <circle cx="15.5" cy="9.5" r="1.4" fill="currentColor" />
    </svg>
  );
}
