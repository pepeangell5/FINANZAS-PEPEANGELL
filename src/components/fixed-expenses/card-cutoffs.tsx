import { FormEvent, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

type CardCutoff = {
  id: string;
  name: string;
  cutoff_day: number;
};

type CategoryColor = {
  name: string;
  color: string;
};

const cutoffColumns = "id, name, cutoff_day";
const fieldClass =
  "h-10 w-full rounded-lg border border-white/10 bg-black/35 px-3 text-sm text-white";

function normalizeCardName(name: string) {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function cardNameWithoutSuffix(name: string) {
  return name.replace(/(?: (?:credito|debito|card|plan|fisica|virtual))+$/u, "");
}

function getCardColors(name: string, categories: CategoryColor[]) {
  const normalized = normalizeCardName(name);
  const baseName = cardNameWithoutSuffix(normalized);
  const exact = categories.find((category) => normalizeCardName(category.name) === normalized);
  const matches = exact
    ? [exact]
    : categories.filter(
        (category) => cardNameWithoutSuffix(normalizeCardName(category.name)) === baseName,
      );

  const colors = new Map<string, CategoryColor>();
  for (const category of matches) {
    if (category.color) colors.set(category.color.toLowerCase(), category);
  }

  return colors.size ? [...colors.values()] : [{ name, color: "#059669" }];
}

export function CardCutoffs({ categories }: { categories: CategoryColor[] }) {
  const [cards, setCards] = useState<CardCutoff[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [cardId, setCardId] = useState("");
  const [name, setName] = useState("");
  const [day, setDay] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);

  useEffect(() => {
    let active = true;

    async function loadCutoffs() {
      const { data, error } = await supabase
        .from("card_cutoffs")
        .select(cutoffColumns);

      if (!active) return;

      if (error) {
        setLoadError(true);
        return;
      }

      setCards(data ?? []);
    }

    void loadCutoffs();
    return () => {
      active = false;
    };
  }, []);

  const cutoffs = [...(cards ?? [])].sort(
    (a, b) => a.cutoff_day - b.cutoff_day || a.name.localeCompare(b.name, "es-MX"),
  );

  async function saveCutoff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isSaving) return;

    const cardName = name.trim();
    if (!cardName) {
      setNotice({ text: "Escribe el nombre de la tarjeta.", error: true });
      return;
    }

    const cutoffDay = Number(day);
    if (!Number.isInteger(cutoffDay) || cutoffDay < 1 || cutoffDay > 31) {
      setNotice({ text: "Escribe un día del 1 al 31.", error: true });
      return;
    }

    setIsSaving(true);
    setNotice(null);

    const values = { name: cardName, cutoff_day: cutoffDay };
    const table = supabase.from("card_cutoffs");
    const write = cardId ? table.update(values).eq("id", cardId) : table.insert(values);
    const { data, error } = await write.select(cutoffColumns).single();

    setIsSaving(false);
    if (error || !data) {
      setNotice({
        text: error?.code === "23505"
          ? "Ya existe una tarjeta con ese nombre. Selecciónala para editar su corte."
          : "No se pudo guardar el día de corte. Intenta de nuevo.",
        error: true,
      });
      return;
    }

    setCards((current) => [
      ...(current ?? []).filter((card) => card.id !== data.id),
      data,
    ]);
    setCardId(data.id);
    setName(data.name);
    setDay(String(data.cutoff_day));
    setNotice({ text: "Día de corte guardado.", error: false });
  }

  return (
    <section aria-labelledby="card-cutoffs-heading" className="space-y-4">
      <div>
        <h3 id="card-cutoffs-heading" className="text-lg font-semibold text-white">
          Cortes de tarjetas
        </h3>
        <p className="mt-1 text-sm text-neutral-400">Día de corte habitual de cada tarjeta.</p>
      </div>

      {loadError ? (
        <p role="alert" className="text-sm text-red-100">
          No se pudieron cargar los cortes. Vuelve a abrir la pestaña para reintentar.
        </p>
      ) : cards === null ? (
        <p role="status" className="text-sm text-neutral-400">Cargando cortes de tarjetas…</p>
      ) : cutoffs.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-4 text-sm text-neutral-400">
          Aún no hay días de corte registrados.
        </p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {cutoffs.map((card) => (
            <li key={card.id} className="flex items-start gap-2.5 rounded-2xl border border-white/10 bg-black/20 p-4">
              <span aria-hidden="true" className="mt-2 flex shrink-0 items-center gap-1.5">
                {getCardColors(card.name, categories).map(({ name, color }) => (
                  <span
                    key={color}
                    title={name}
                    className="h-2.5 w-2.5 rounded-full ring-1 ring-neutral-500/60"
                    style={{ backgroundColor: color }}
                  />
                ))}
              </span>
              <div className="min-w-0">
                <p className="break-words font-semibold text-white">{card.name}</p>
                <p className="mt-1 text-sm text-neutral-400">
                  Día <strong className="font-semibold text-pink-200">{card.cutoff_day}</strong> de cada mes
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}

      {cards !== null ? (
        <details className="rounded-xl border border-white/10 bg-black/20 p-4">
          <summary className="cursor-pointer text-sm font-semibold text-pink-200">
            Configurar días de corte
          </summary>
          <form className="mt-4 space-y-3" onSubmit={saveCutoff}>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem_auto] xl:items-end">
              <div className="grid min-w-0 gap-1.5 text-sm text-neutral-300">
                <label htmlFor="cutoff-card">Tarjeta a configurar</label>
                <select
                  id="cutoff-card"
                  className={fieldClass}
                  value={cardId}
                  onChange={(event) => {
                    const id = event.target.value;
                    const card = cards.find((item) => item.id === id);
                    setCardId(id);
                    setName(card?.name ?? "");
                    setDay(card ? String(card.cutoff_day) : "");
                    setNotice(null);
                  }}
                  disabled={isSaving}
                >
                  <option value="">Nueva tarjeta</option>
                  {cutoffs.map((card) => (
                    <option key={card.id} value={card.id}>{card.name}</option>
                  ))}
                </select>
              </div>
              <div className="grid min-w-0 gap-1.5 text-sm text-neutral-300">
                <label htmlFor="cutoff-name">Nombre</label>
                <input
                  id="cutoff-name"
                  type="text"
                  maxLength={120}
                  className={fieldClass}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setNotice(null);
                  }}
                  disabled={isSaving}
                  required
                />
              </div>
              <div className="grid min-w-0 gap-1.5 text-sm text-neutral-300">
                <label htmlFor="cutoff-day">Día de corte</label>
                <input
                  id="cutoff-day"
                  type="number"
                  min={1}
                  max={31}
                  step={1}
                  inputMode="numeric"
                  className={fieldClass}
                  value={day}
                  onChange={(event) => {
                    setDay(event.target.value);
                    setNotice(null);
                  }}
                  disabled={isSaving}
                  required
                />
              </div>
              <button
                type="submit"
                disabled={isSaving}
                className="h-10 rounded-lg bg-pink-300 px-4 text-sm font-semibold text-neutral-950 disabled:opacity-60"
              >
                {isSaving ? "Guardando…" : "Guardar corte"}
              </button>
            </div>
            {notice ? (
              <p role="status" className={notice.error ? "text-sm text-red-100" : "text-sm text-emerald-100"}>
                {notice.text}
              </p>
            ) : null}
          </form>
        </details>
      ) : null}
    </section>
  );
}
