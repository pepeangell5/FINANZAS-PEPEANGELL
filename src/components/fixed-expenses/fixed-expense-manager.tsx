"use client";

import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClockAlert,
  Pencil,
  Plus,
  ReceiptText,
  Repeat2,
  Trash2,
  X,
} from "lucide-react";
import { BrandedSectionHeading } from "@/components/app/branded-section-heading";
import { CardCutoffs } from "@/components/fixed-expenses/card-cutoffs";
import { cutoffColumns, findPaymentCutoff, type CardCutoff } from "@/lib/card-cutoffs";
import {
  formatCurrency,
  formatDate,
  getTodayDateInput,
} from "@/lib/format";
import { parseMoneyInput } from "@/lib/money";
import { supabase } from "@/lib/supabase/client";
import { normalizeSpanishLabel } from "@/lib/text/spanish-labels";

type Category = {
  id: string;
  name: string;
  color: string;
};

type PaymentMethod = {
  id: string;
  name: string;
};

type FixedExpense = {
  id: string;
  category_id: string | null;
  concept: string;
  amount: number;
  due_date: string;
  expense_id: string | null;
  is_recurring: boolean;
  note: string | null;
  paid_at: string | null;
  partial_parent_id: string | null;
  recurring_parent_id: string | null;
  status: "pending" | "paid";
};

type FixedExpenseRow = Omit<
  FixedExpense,
  "amount" | "is_recurring" | "recurring_parent_id" | "partial_parent_id"
> & {
  amount: number | string;
  is_recurring?: boolean | null;
  recurring_parent_id?: string | null;
  partial_parent_id?: string | null;
};

type ViewMode = "all" | "pending" | "overdue" | "paid" | "cutoffs";

type PendingConfirmation = {
  action: "delete" | "mark-paid" | "reopen";
  payment: FixedExpense;
} | null;

const inputClass =
  "h-11 w-full rounded-lg border border-white/10 bg-black/35 px-3 text-sm text-white outline-none transition placeholder:text-neutral-600 focus:border-emerald-300/70 focus:ring-2 focus:ring-emerald-300/15";

const basePaymentSelect =
  "id, category_id, concept, amount, due_date, expense_id, note, paid_at, status";

const recurringPaymentSelect = `${basePaymentSelect}, is_recurring, recurring_parent_id`;
const paymentsWithPartialsSelect = `${recurringPaymentSelect}, partial_parent_id`;

const paymentConcepts = [
  "Renta",
  "Luz",
  "Agua",
  "Internet",
  "Nómina",
  "Tarjeta de crédito",
  "Préstamo",
  "Proveedor",
  "Suscripción",
  "Otro pago",
];

const viewOptions: Array<{ label: string; value: ViewMode }> = [
  { label: "Todos", value: "all" },
  { label: "Pendientes", value: "pending" },
  { label: "Atrasados", value: "overdue" },
  { label: "Pagados", value: "paid" },
  { label: "Cortes", value: "cutoffs" },
];

function getViewOptionClass(value: ViewMode, isActive: boolean) {
  if (value === "pending") {
    return isActive
      ? "border-yellow-300 bg-yellow-300 text-yellow-950"
      : "border-yellow-300/30 bg-yellow-300/10 text-yellow-100 hover:border-yellow-300/60";
  }

  if (value === "overdue") {
    return isActive
      ? "border-red-300 bg-red-300 text-red-950"
      : "border-red-300/30 bg-red-300/10 text-red-100 hover:border-red-300/60";
  }

  if (value === "paid") {
    return isActive
      ? "border-emerald-300 bg-emerald-300 text-emerald-950"
      : "border-emerald-300/30 bg-emerald-300/10 text-emerald-100 hover:border-emerald-300/60";
  }

  return isActive
    ? "border-pink-300 bg-pink-300 text-neutral-950"
    : "border-white/10 bg-black/20 text-neutral-300 hover:border-white/20 hover:bg-white/[0.04]";
}

function getDayDifference(dueDate: string, today: string) {
  const due = new Date(`${dueDate}T00:00:00`).getTime();
  const current = new Date(`${today}T00:00:00`).getTime();

  return Math.round((due - current) / 86_400_000);
}

function formatMonthLabel(value: string) {
  const [year, month] = value.split("-").map(Number);
  const label = new Intl.DateTimeFormat("es-MX", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));

  return `${label.charAt(0).toUpperCase()}${label.slice(1)}`;
}

function shiftMonth(value: string, offset: number) {
  const [year, month] = value.split("-").map(Number);
  const nextMonth = new Date(year, month - 1 + offset, 1);

  return `${nextMonth.getFullYear()}-${String(nextMonth.getMonth() + 1).padStart(2, "0")}`;
}

function getPaymentStatus(payment: FixedExpense, today: string) {
  if (payment.status === "paid") {
    return {
      className: "border-emerald-300/25 bg-emerald-300/10 text-emerald-100",
      label: "Pagado",
      tone: "paid",
    };
  }

  const days = getDayDifference(payment.due_date, today);

  if (days < 0) {
    const count = Math.abs(days);

    return {
      className: "border-red-400/35 bg-red-500/15 text-red-100",
      label: `-${count} ${count === 1 ? "día" : "días"} atrasado`,
      tone: "overdue",
    };
  }

  if (days === 0) {
    return {
      className: "border-red-400/35 bg-red-500/15 text-red-100",
      label: "Vence hoy",
      tone: "today",
    };
  }

  if (days <= 3) {
    return {
      className: "border-yellow-300/35 bg-yellow-300/15 text-yellow-100",
      label: `Faltan ${days} ${days === 1 ? "día" : "días"}`,
      tone: "warning",
    };
  }

  return {
    className: "border-white/10 bg-white/[0.04] text-neutral-200",
    label: `Faltan ${days} días`,
    tone: "pending",
  };
}

function sortPayments(items: FixedExpense[], today: string) {
  return [...items].sort((a, b) => {
    if (a.status !== b.status) {
      return a.status === "pending" ? -1 : 1;
    }

    const aDays = getDayDifference(a.due_date, today);
    const bDays = getDayDifference(b.due_date, today);

    return aDays - bDays;
  });
}

function buildGeneratedExpenseNote(note: string | null) {
  const suffix = "Generado desde pagos pendientes.";
  const cleanNote = note?.trim();

  return cleanNote ? `${cleanNote} | ${suffix}` : suffix;
}

function isMissingRecurringColumnsError(message: string) {
  return (
    message.includes("is_recurring") ||
    message.includes("recurring_parent_id")
  );
}

async function fetchCardCutoffs(signal?: AbortSignal): Promise<CardCutoff[] | "error"> {
  const request = supabase.from("card_cutoffs").select(cutoffColumns);
  const { data, error } = await (signal ? request.abortSignal(signal) : request);
  return error ? "error" : (data ?? []);
}

export function FixedExpenseManager() {
  const dueDateInputRef = useRef<HTMLInputElement>(null);
  const paidDateInputRef = useRef<HTMLInputElement>(null);
  const formSectionRef = useRef<HTMLElement>(null);
  const [payments, setPayments] = useState<FixedExpense[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [cardCutoffs, setCardCutoffs] = useState<CardCutoff[] | "error" | null>(null);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [concept, setConcept] = useState("");
  const [amount, setAmount] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [dueDate, setDueDate] = useState(getTodayDateInput());
  const [paidAmount, setPaidAmount] = useState("");
  const [paidDate, setPaidDate] = useState(getTodayDateInput());
  const [paidPaymentMethodId, setPaidPaymentMethodId] = useState("");
  const [isRecurring, setIsRecurring] = useState(false);
  const [note, setNote] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("pending");
  const [selectedMonth, setSelectedMonth] = useState(() =>
    getTodayDateInput().slice(0, 7),
  );
  const [showAllMonths, setShowAllMonths] = useState(false);
  const [editingPayment, setEditingPayment] = useState<FixedExpense | null>(null);
  const [confirmation, setConfirmation] = useState<PendingConfirmation>(null);
  const [confirmationError, setConfirmationError] = useState("");
  const [isPostingPayment, setIsPostingPayment] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [hasRecurringColumns, setHasRecurringColumns] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const today = getTodayDateInput();
  const editingPaymentId = editingPayment?.id ?? null;
  const enteredPaymentAmount = parseMoneyInput(paidAmount);
  const confirmationBalance = confirmation?.payment.amount ?? 0;
  const isPartialAmount = enteredPaymentAmount > 0 && enteredPaymentAmount < confirmationBalance;

  const categoryById = useMemo(() => {
    return new Map(categories.map((category) => [category.id, category]));
  }, [categories]);

  const partialTotals = useMemo(() => {
    const totals = new Map<string, number>();

    for (const payment of payments) {
      if (!payment.partial_parent_id) continue;
      const current = totals.get(payment.partial_parent_id) ?? 0;
      totals.set(payment.partial_parent_id, current + payment.amount);
    }

    return totals;
  }, [payments]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchCardCutoffs(controller.signal).then((result) => {
      if (!controller.signal.aborted) setCardCutoffs(result);
    });
    return () => controller.abort();
  }, []);

  const defaultFixedCategoryId = useMemo(() => {
    return (
      categories.find(
        (category) =>
          normalizeSpanishLabel(category.name).trim().toLowerCase() ===
          "gastos fijos personales",
      )?.id ?? categories[0]?.id ?? ""
    );
  }, [categories]);

  const summary = useMemo(() => {
    return payments.reduce(
      (result, payment) => {
        if (payment.status === "paid") {
          result.paid += 1;
          result.paidTotal += payment.amount;
          return result;
        }

        const days = getDayDifference(payment.due_date, today);

        result.pending += 1;
        result.pendingTotal += payment.amount;

        if (payment.is_recurring) {
          result.recurring += 1;
          result.recurringTotal += payment.amount;
        }

        if (days < 0) {
          result.overdue += 1;
          result.overdueTotal += payment.amount;
        } else if (days <= 3) {
          result.warning += 1;
          result.warningTotal += payment.amount;
        }

        return result;
      },
      {
        overdue: 0,
        overdueTotal: 0,
        paid: 0,
        paidTotal: 0,
        pending: 0,
        pendingTotal: 0,
        recurring: 0,
        recurringTotal: 0,
        warning: 0,
        warningTotal: 0,
      },
    );
  }, [payments, today]);

  const periodPayments = useMemo(() => {
    if (showAllMonths) {
      return payments;
    }

    return payments.filter((payment) =>
      payment.due_date.startsWith(selectedMonth),
    );
  }, [payments, selectedMonth, showAllMonths]);

  const periodSummary = useMemo(() => {
    return periodPayments.reduce(
      (result, payment) => {
        if (payment.status === "paid") {
          result.paid += 1;
          result.paidTotal += payment.amount;
        } else {
          result.pending += 1;
          result.pendingTotal += payment.amount;
        }

        return result;
      },
      { paid: 0, paidTotal: 0, pending: 0, pendingTotal: 0 },
    );
  }, [periodPayments]);

  const periodLabel = showAllMonths
    ? "Todos los meses"
    : formatMonthLabel(selectedMonth);

  const displayedPayments = useMemo(() => {
    if (viewMode === "cutoffs") return [];

    const sorted = sortPayments(periodPayments, today);

    if (viewMode === "pending") {
      return sorted.filter((payment) => payment.status === "pending");
    }

    if (viewMode === "paid") {
      return sorted.filter((payment) => payment.status === "paid");
    }

    if (viewMode === "overdue") {
      return sorted.filter(
        (payment) =>
          payment.status === "pending" &&
          getDayDifference(payment.due_date, today) < 0,
      );
    }

    return sorted;
  }, [periodPayments, today, viewMode]);

  const fetchData = useCallback(async () => {
    const [initialPaymentsResult, categoriesResult, paymentMethodsResult] = await Promise.all([
      supabase
        .from("fixed_expenses")
        .select(paymentsWithPartialsSelect)
        .order("due_date", { ascending: true }),
      supabase.from("categories").select("id, name, color").order("name"),
      supabase.from("payment_methods").select("id, name").order("name"),
    ]);

    const paymentsResult = initialPaymentsResult.error?.message.includes("partial_parent_id")
      ? await supabase.from("fixed_expenses").select(recurringPaymentSelect).order("due_date")
      : initialPaymentsResult;

    if (
      paymentsResult.error &&
      isMissingRecurringColumnsError(paymentsResult.error.message)
    ) {
      const fallbackPaymentsResult = await supabase
        .from("fixed_expenses")
        .select(basePaymentSelect)
        .order("due_date", { ascending: true });

      return {
        categoriesData: (categoriesResult.data ?? []) as Category[],
        paymentMethodsData: (paymentMethodsResult.data ?? []) as PaymentMethod[],
        hasRecurringColumns: false,
        paymentsData: (fallbackPaymentsResult.data ?? []) as FixedExpenseRow[],
        paymentsError: fallbackPaymentsResult.error?.message ?? null,
      };
    }

    return {
      categoriesData: (categoriesResult.data ?? []) as Category[],
      paymentMethodsData: (paymentMethodsResult.data ?? []) as PaymentMethod[],
      hasRecurringColumns: true,
      paymentsData: (paymentsResult.data ?? []) as FixedExpenseRow[],
      paymentsError: paymentsResult.error?.message ?? null,
    };
  }, []);

  const applyData = useCallback(
    (
      paymentsData: FixedExpenseRow[] | null,
      categoriesData: Category[],
      paymentMethodsData: PaymentMethod[],
    ) => {
      setPayments(
        (paymentsData ?? []).map((payment) => ({
          ...payment,
          amount: Number(payment.amount),
          is_recurring: Boolean(payment.is_recurring),
          recurring_parent_id: payment.recurring_parent_id ?? null,
          partial_parent_id: payment.partial_parent_id ?? null,
        })),
      );
      setCategories(categoriesData);
      setPaymentMethods(paymentMethodsData);
      const defaultCategoryId =
        categoriesData.find(
          (category) =>
            normalizeSpanishLabel(category.name).trim().toLowerCase() ===
            "gastos fijos personales",
        )?.id ?? categoriesData[0]?.id ?? "";
      setCategoryId((current) => current || defaultCategoryId);
      setPaidPaymentMethodId(
        (current) => current || paymentMethodsData[0]?.id || "",
      );
    },
    [],
  );

  const loadData = useCallback(async () => {
    setIsLoading(true);
    setMessage("");

    const result = await fetchData();
    setHasRecurringColumns(result.hasRecurringColumns);

    if (result.paymentsError) {
      setCategories(result.categoriesData);
      setPaymentMethods(result.paymentMethodsData);
      setMessage("No se pudieron cargar los pagos pendientes.");
      setIsLoading(false);
      return;
    }

    applyData(
      result.paymentsData,
      result.categoriesData,
      result.paymentMethodsData,
    );
    if (!result.hasRecurringColumns) {
      setMessage("Los pagos se cargaron. Falta correr el SQL mensual en Supabase.");
    }
    setIsLoading(false);
  }, [applyData, fetchData]);

  useEffect(() => {
    let shouldIgnore = false;

    fetchData().then((result) => {
      if (shouldIgnore) {
        return;
      }

      setHasRecurringColumns(result.hasRecurringColumns);

      if (result.paymentsError) {
        setCategories(result.categoriesData);
        setPaymentMethods(result.paymentMethodsData);
        setMessage("No se pudieron cargar los pagos pendientes.");
        setIsLoading(false);
        return;
      }

      applyData(
        result.paymentsData,
        result.categoriesData,
        result.paymentMethodsData,
      );
      if (!result.hasRecurringColumns) {
        setMessage(
          "Los pagos se cargaron. Falta correr el SQL mensual en Supabase.",
        );
      }
      setIsLoading(false);
    });

    return () => {
      shouldIgnore = true;
    };
  }, [applyData, fetchData]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSaving(true);
    setMessage("");

    const parsedAmount = parseMoneyInput(amount);
    const cleanConcept = concept.trim();
    const cleanNote = note.trim();

    if (!cleanConcept) {
      setMessage("Escribe un concepto para identificar el pago.");
      setIsSaving(false);
      return;
    }

    if (!parsedAmount || parsedAmount <= 0) {
      setMessage("Escribe un monto mayor a cero.");
      setIsSaving(false);
      return;
    }

    if (!dueDate) {
      setMessage("Selecciona la fecha de pago.");
      setIsSaving(false);
      return;
    }

    if (!categoryId) {
      setMessage("Selecciona una categoría para este pago.");
      setIsSaving(false);
      return;
    }

    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user.id;

    if (!userId) {
      setMessage("No se pudo validar la sesión actual.");
      setIsSaving(false);
      return;
    }

    const paymentPayload = {
      amount: parsedAmount,
      category_id: categoryId,
      concept: cleanConcept,
      due_date: dueDate,
      note: cleanNote || null,
    };

    const recurringPaymentPayload = hasRecurringColumns
      ? {
          ...paymentPayload,
          is_recurring: isRecurring,
        }
      : paymentPayload;

    const { data: updatedPayment, error } = editingPayment
      ? await supabase
          .from("fixed_expenses")
          .update(recurringPaymentPayload)
          .eq("id", editingPayment.id)
          .eq("amount", editingPayment.amount)
          .eq("status", editingPayment.status)
          .select("id")
          .maybeSingle()
      : await supabase.from("fixed_expenses").insert({
          ...recurringPaymentPayload,
          status: "pending",
          user_id: userId,
        });

    if (error) {
      setMessage("No se pudo guardar el pago pendiente.");
      setIsSaving(false);
      return;
    }

    if (editingPayment && !updatedPayment) {
      setIsSaving(false);
      cancelEdit();
      await loadData();
      setMessage("El pendiente cambió mientras lo editabas. Abre el registro actualizado.");
      return;
    }

    if (editingPayment?.expense_id) {
      const { error: expenseError } = await supabase
        .from("expenses")
        .update({
          amount: parsedAmount,
          category_id: categoryId,
          concept: cleanConcept,
          note: buildGeneratedExpenseNote(cleanNote),
        })
        .eq("id", editingPayment.expense_id);

      if (expenseError) {
        setMessage(
          "El pago se guardó, pero no se pudo actualizar el gasto ligado.",
        );
        setIsSaving(false);
        await loadData();
        return;
      }
    }

    cancelEdit();
    setIsFormOpen(false);
    setMessage(
      editingPaymentId
        ? "Pago pendiente actualizado correctamente."
        : "Pago pendiente guardado correctamente.",
    );
    setIsSaving(false);
    await loadData();
  }

  function handleEdit(payment: FixedExpense) {
    setIsFormOpen(true);
    setEditingPayment(payment);
    setConcept(payment.concept);
    setAmount(String(payment.amount));
    setCategoryId(payment.category_id ?? "");
    setDueDate(payment.due_date);
    setIsRecurring(hasRecurringColumns ? payment.is_recurring : false);
    setNote(payment.note ?? "");
    setMessage("Editando pago pendiente seleccionado.");
    window.setTimeout(() => {
      formSectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    }, 0);
  }

  function cancelEdit() {
    setEditingPayment(null);
    setConcept("");
    setAmount("");
    setCategoryId(defaultFixedCategoryId);
    setDueDate(getTodayDateInput());
    setIsRecurring(false);
    setNote("");
    setIsFormOpen(false);
  }

  function toggleForm() {
    if (isFormOpen && editingPaymentId) {
      cancelEdit();
      return;
    }

    setIsFormOpen((current) => !current);
  }

  function requestDelete(payment: FixedExpense) {
    setConfirmationError("");
    setConfirmation({ action: "delete", payment });
  }

  function requestPaidChange(payment: FixedExpense) {
    setConfirmationError("");
    setPaidAmount(String(payment.amount));
    setPaidDate(getTodayDateInput());
    setPaidPaymentMethodId(paymentMethods[0]?.id ?? "");
    setConfirmation({
      action: payment.status === "paid" ? "reopen" : "mark-paid",
      payment,
    });
  }

  function closeConfirmation() {
    setConfirmation(null);
    setConfirmationError("");
    setPaidAmount("");
    setPaidDate(getTodayDateInput());
    setPaidPaymentMethodId(paymentMethods[0]?.id ?? "");
  }

  async function deletePayment(payment: FixedExpense) {
    if (partialTotals.has(payment.id)) {
      setMessage("Para eliminar este pendiente, deshaz primero sus abonos.");
      return;
    }

    if (payment.partial_parent_id) {
      const { error } = await supabase.from("fixed_expenses").delete().eq("id", payment.id);

      if (error) {
        setMessage(error.code === "PFP03" ? error.message : "No se pudo deshacer el abono.");
        return;
      }

      await loadData();
      setMessage("Abono retirado y saldo pendiente actualizado.");
      return;
    }

    if (payment.expense_id) {
      const { error: deleteExpenseError } = await supabase
        .from("expenses")
        .delete()
        .eq("id", payment.expense_id);

      if (deleteExpenseError) {
        setMessage("No se pudo eliminar el gasto ligado a este pago.");
        return;
      }
    }

    const { error } = await supabase
      .from("fixed_expenses")
      .delete()
      .eq("id", payment.id);

    if (error) {
      setMessage("No se pudo eliminar el pago pendiente.");
      return;
    }

    setPayments((current) => current.filter((item) => item.id !== payment.id));
    setMessage(
      payment.expense_id
        ? "Pago pendiente y gasto ligado eliminados."
        : "Pago pendiente eliminado.",
    );
  }

  async function handleConfirmedAction() {
    if (!confirmation || isPostingPayment) {
      return;
    }

    const { action, payment } = confirmation;

    if (action === "delete") {
      closeConfirmation();
      await deletePayment(payment);
      return;
    }

    if (action === "mark-paid") {
      if (!paidDate) {
        setConfirmationError("Selecciona la fecha real de pago.");
        return;
      }

      if (paidDate > today) {
        setConfirmationError("La fecha de pago no puede ser futura.");
        return;
      }

      if (!paidPaymentMethodId) {
        setConfirmationError("Selecciona el método utilizado para pagar.");
        return;
      }

      if (!Number.isFinite(enteredPaymentAmount) || enteredPaymentAmount <= 0 || enteredPaymentAmount > payment.amount) {
        setConfirmationError("Escribe un importe mayor a cero y hasta el saldo pendiente.");
        return;
      }

      setIsPostingPayment(true);
      setConfirmationError("");
      const { data, error } = await supabase.rpc("register_pending_payment", {
        p_payment_id: payment.id,
        p_amount: enteredPaymentAmount,
        p_expected_balance: payment.amount,
        p_paid_date: paidDate,
        p_payment_method_id: paidPaymentMethodId,
      });

      if (error?.code === "PFP01") {
        closeConfirmation();
        await loadData();
        setMessage("El saldo cambió. Revisa el importe actualizado y vuelve a registrar el pago.");
      } else if (error) {
        setConfirmationError(
          error.code === "PFP02" ? error.message : "No se pudo registrar el pago. Intenta de nuevo.",
        );
      } else {
        closeConfirmation();
        await loadData();
        setMessage(
          data === "partial"
            ? "Abono registrado como gasto y descontado del saldo pendiente."
            : data === "paid_recurring"
              ? "Pago liquidado y siguiente mes preparado."
              : "Pago liquidado y registrado en gastos.",
        );
      }
      setIsPostingPayment(false);
      return;
    }

    closeConfirmation();
    await reopenPayment(payment);
  }

  async function reopenPayment(payment: FixedExpense) {
    if (payment.is_recurring && hasRecurringColumns) {
      const { error: childDeleteError } = await supabase
        .from("fixed_expenses")
        .delete()
        .eq("recurring_parent_id", payment.id)
        .eq("status", "pending");

      if (childDeleteError) {
        setMessage("No se pudo retirar el pago generado del siguiente mes.");
        return;
      }
    }

    const { error } = await supabase
      .from("fixed_expenses")
      .update({
        expense_id: null,
        paid_at: null,
        status: "pending",
      })
      .eq("id", payment.id);

    if (error) {
      setMessage("No se pudo reabrir el pago.");
      return;
    }

    if (payment.expense_id) {
      const { error: deleteExpenseError } = await supabase
        .from("expenses")
        .delete()
        .eq("id", payment.expense_id);

      if (deleteExpenseError) {
        await supabase
          .from("fixed_expenses")
          .update({
            expense_id: payment.expense_id,
            paid_at: payment.paid_at,
            status: "paid",
          })
          .eq("id", payment.id);
        setMessage("No se pudo quitar el gasto ligado a este pago.");
        return;
      }
    }

    await loadData();
    setMessage("Pago reabierto y gasto ligado retirado.");
  }

  function renderPaymentCard(payment: FixedExpense) {
    const category = payment.category_id
      ? (categoryById.get(payment.category_id) ?? null)
      : null;
    const paymentStatus = getPaymentStatus(payment, today);
    const amountAlreadyPaid = partialTotals.get(payment.id);
    const cutoff = payment.status === "pending" && Array.isArray(cardCutoffs)
      ? findPaymentCutoff(cardCutoffs, payment.concept, category?.name)
      : undefined;

    return (
      <div
        key={payment.id}
        className={`rounded-2xl border p-4 transition ${
          paymentStatus.tone === "overdue" || paymentStatus.tone === "today"
            ? "border-red-400/25 bg-red-500/[0.06]"
            : "border-white/10 bg-black/20"
        }`}
      >
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg font-semibold text-white">
                {payment.concept}
              </h3>
              <span
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${paymentStatus.className}`}
              >
                {payment.partial_parent_id ? "Abono" : paymentStatus.label}
              </span>
            </div>

            <div className="mt-3 flex flex-wrap gap-2 text-sm text-neutral-400">
              <span className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1">
                Pago: {formatDate(payment.due_date)}
              </span>
              {cutoff ? (
                <span className="flex items-center gap-2 rounded-full border border-pink-300/40 bg-white/[0.03] px-3 py-1 text-pink-200">
                  <CalendarDays aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Corte: día {cutoff.cutoff_day} de cada mes</span>
                </span>
              ) : null}
              {category ? (
                <span className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: category.color }}
                  />
                  {normalizeSpanishLabel(category.name)}
                </span>
              ) : null}
              {payment.paid_at ? (
                <span className="rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-emerald-100">
                  Pagado el {formatDate(payment.paid_at)}
                </span>
              ) : null}
              {payment.is_recurring ? (
                <span className="flex items-center gap-2 rounded-full border border-emerald-300/20 bg-emerald-300/10 px-3 py-1 text-emerald-100">
                  <Repeat2 className="h-3.5 w-3.5" />
                  Mensual
                </span>
              ) : null}
            </div>

            {payment.note ? (
              <p className="mt-3 text-sm text-neutral-400">{payment.note}</p>
            ) : null}
          </div>

          <div className="flex flex-col gap-3 lg:items-end">
            <div className="lg:text-right">
              <p className="text-2xl font-bold text-white">
                {formatCurrency(payment.amount)}
              </p>
              {payment.status === "pending" && amountAlreadyPaid ? (
                <p className="mt-1 text-xs text-neutral-400">
                  Saldo pendiente · {formatCurrency(amountAlreadyPaid)} abonados
                </p>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => payment.partial_parent_id ? requestDelete(payment) : requestPaidChange(payment)}
                className={`flex h-9 items-center justify-center gap-2 rounded-lg border px-3 text-sm font-semibold transition ${
                  payment.status === "paid"
                    ? "border-white/10 text-neutral-300 hover:bg-white/[0.04]"
                    : "border-emerald-300/30 bg-emerald-300 text-neutral-950 hover:bg-emerald-200"
                }`}
              >
                <Check className="h-4 w-4" />
                {payment.partial_parent_id
                  ? "Deshacer abono"
                  : payment.status === "paid" ? "Reabrir" : "Registrar pago"}
              </button>
              {!payment.partial_parent_id ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleEdit(payment)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-neutral-400 transition hover:border-emerald-300/40 hover:bg-emerald-300/10 hover:text-emerald-200"
                    aria-label={`Editar pago ${payment.concept}`}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => requestDelete(payment)}
                    className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 text-neutral-400 transition hover:border-red-300/40 hover:bg-red-300/10 hover:text-red-200"
                    aria-label={`Eliminar pago ${payment.concept}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section
        ref={formSectionRef}
        className="scroll-mt-6 rounded-2xl border border-white/10 bg-white/[0.035] p-5 shadow-xl shadow-black/20"
      >
        <div className={isFormOpen || message ? "mb-6" : ""}>
          <BrandedSectionHeading
            title={editingPaymentId ? "Editar pago" : "Nuevo pago pendiente"}
            description="Registra deudas, servicios o compromisos con fecha de pago."
            trailing={
              <button
                type="button"
                onClick={toggleForm}
                className="flex h-10 items-center justify-center gap-2 rounded-lg border border-white/10 px-3 text-sm font-semibold text-neutral-200 transition hover:border-emerald-300/40 hover:bg-emerald-300/10 hover:text-emerald-100"
                aria-expanded={isFormOpen}
              >
                {isFormOpen ? "Ocultar" : "Abrir"}
                {isFormOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </button>
            }
          />
        </div>

        {message ? (
          <p className="mb-4 rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-neutral-200">
            {message}
          </p>
        ) : null}

        {isFormOpen ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block">
              <span className="text-sm font-medium text-neutral-300">
                Concepto
              </span>
              <input
                type="text"
                list="fixed-payment-concepts"
                value={concept}
                onChange={(event) => setConcept(event.target.value)}
                placeholder="Ej. Tarjeta, renta, proveedor"
                required
                className={`${inputClass} mt-2`}
              />
              <datalist id="fixed-payment-concepts">
                {paymentConcepts.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>

            <label className="block">
              <span className="text-sm font-medium text-neutral-300">
                {editingPaymentId && partialTotals.has(editingPaymentId) ? "Saldo pendiente" : "Monto"}
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0.00"
                required
                className={`${inputClass} mt-2 text-lg font-semibold`}
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium text-neutral-300">
                Fecha de pago
              </span>
              <div className="mt-2 flex gap-2">
                <input
                  ref={dueDateInputRef}
                  type="date"
                  value={dueDate}
                  onChange={(event) => setDueDate(event.target.value)}
                  required
                  className={inputClass}
                />
                <button
                  type="button"
                  onClick={() => dueDateInputRef.current?.showPicker?.()}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/35 text-neutral-300 transition hover:border-emerald-300/60 hover:text-emerald-200"
                  aria-label="Abrir calendario"
                >
                  <CalendarDays className="h-4 w-4" />
                </button>
              </div>
            </label>

            {hasRecurringColumns ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-black/25 p-4 transition hover:border-emerald-300/30 hover:bg-emerald-300/[0.04]">
                <input
                  type="checkbox"
                  checked={isRecurring}
                  onChange={(event) => setIsRecurring(event.target.checked)}
                  className="mt-1 h-4 w-4 accent-emerald-300"
                />
                <span>
                  <span className="block text-sm font-semibold text-white">
                    Repetir cada mes
                  </span>
                  <span className="mt-1 block text-sm text-neutral-400">
                    Al marcarlo pagado, se preparará automáticamente el pago del
                    siguiente mes.
                  </span>
                </span>
              </label>
            ) : (
              <p className="rounded-xl border border-yellow-300/20 bg-yellow-300/10 px-4 py-3 text-sm text-yellow-100">
                Para activar pagos mensuales, primero corre el SQL mensual en
                Supabase. Los pagos normales seguirán funcionando.
              </p>
            )}

            <label className="block">
              <span className="text-sm font-medium text-neutral-300">
                Categoría
              </span>
              <select
                value={categoryId}
                onChange={(event) => setCategoryId(event.target.value)}
                required
                className={`${inputClass} mt-2`}
              >
                <option value="">Selecciona una categoría</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {normalizeSpanishLabel(category.name)}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="text-sm font-medium text-neutral-300">
                Nota opcional
              </span>
              <input
                type="text"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Detalle corto"
                className={`${inputClass} mt-2`}
              />
            </label>

            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="submit"
                disabled={isSaving}
                className="flex h-12 flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-300 px-4 text-sm font-bold text-neutral-950 shadow-lg shadow-emerald-950/40 transition hover:-translate-y-0.5 hover:bg-emerald-200 disabled:translate-y-0 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                {isSaving
                  ? "Guardando..."
                  : editingPaymentId
                    ? "Guardar cambios"
                    : "Guardar pago"}
              </button>
              {editingPaymentId ? (
                <button
                  type="button"
                  onClick={cancelEdit}
                  className="flex h-12 items-center justify-center gap-2 rounded-lg border border-white/10 px-4 text-sm font-semibold text-neutral-200 transition hover:border-white/20 hover:bg-white/[0.04]"
                >
                  <X className="h-4 w-4" />
                  Cancelar
                </button>
              ) : null}
            </div>
          </form>
        ) : null}
      </section>

      <section className="space-y-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <button
            type="button"
            onClick={() => {
              setShowAllMonths(true);
              setViewMode("pending");
            }}
            className={`rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 ${
              viewMode === "pending"
                ? "border-yellow-300/40 bg-yellow-300/15"
                : "border-yellow-300/20 bg-yellow-300/[0.06]"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-yellow-100">Pendiente total</p>
              <ReceiptText className="h-5 w-5 text-yellow-100" />
            </div>
            <p className="mt-3 text-2xl font-bold text-white">
              {formatCurrency(summary.pendingTotal)}
            </p>
            <p className="mt-1 text-sm text-neutral-500">
              {summary.pending} pagos abiertos
            </p>
            <p className="mt-3 text-xs font-semibold text-yellow-100">
              Ver pendientes
            </p>
          </button>

          <button
            type="button"
            onClick={() => {
              setShowAllMonths(true);
              setViewMode("paid");
            }}
            className={`rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 ${
              viewMode === "paid"
                ? "border-emerald-300/30 bg-emerald-300/10"
                : "border-white/10 bg-white/[0.035]"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-neutral-400">Pagado total</p>
              <Check className="h-5 w-5 text-emerald-200" />
            </div>
            <p className="mt-3 text-2xl font-bold text-white">
              {formatCurrency(summary.paidTotal)}
            </p>
            <p className="mt-1 text-sm text-neutral-500">
              {summary.paid} movimientos pagados
            </p>
            <p className="mt-3 text-xs font-semibold text-emerald-100">
              Ver pagados
            </p>
          </button>

          <div className="rounded-2xl border border-yellow-300/25 bg-yellow-300/10 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-yellow-100">Próximos</p>
              <CalendarClock className="h-5 w-5 text-yellow-100" />
            </div>
            <p className="mt-3 text-2xl font-bold text-yellow-50">
              {summary.warning}
            </p>
            <p className="mt-1 text-sm text-yellow-100/75">
              {formatCurrency(summary.warningTotal)}
            </p>
          </div>

          <div className="rounded-2xl border border-emerald-300/20 bg-emerald-300/10 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-emerald-100">Mensuales</p>
              <Repeat2 className="h-5 w-5 text-emerald-100" />
            </div>
            <p className="mt-3 text-2xl font-bold text-emerald-50">
              {summary.recurring}
            </p>
            <p className="mt-1 text-sm text-emerald-100/75">
              {formatCurrency(summary.recurringTotal)}
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAllMonths(true);
              setViewMode("overdue");
            }}
            className={`rounded-2xl border p-4 text-left transition hover:-translate-y-0.5 ${
              viewMode === "overdue"
                ? "border-red-300/40 bg-red-500/15"
                : "border-red-400/25 bg-red-500/10"
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-red-100">Atrasados</p>
              <ClockAlert className="h-5 w-5 text-red-100" />
            </div>
            <p className="mt-3 text-2xl font-bold text-red-50">
              {summary.overdue}
            </p>
            <p className="mt-1 text-sm text-red-100/75">
              {formatCurrency(summary.overdueTotal)}
            </p>
            <p className="mt-3 text-xs font-semibold text-red-100">
              Ver atrasados
            </p>
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.035] p-5 shadow-xl shadow-black/20">
          <div className="mb-6 flex flex-col gap-4">
            <BrandedSectionHeading
              title="Pagos registrados"
              description="Semáforo automático: amarillo cuando se acerca, rojo cuando vence o se atrasa."
            />

            <div className="border-y border-white/10 py-4">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase text-neutral-500">
                    Período
                  </p>
                  <p className="mt-1 text-lg font-semibold text-white">
                    {periodLabel}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMonth((current) => shiftMonth(current, -1));
                      setShowAllMonths(false);
                    }}
                    title="Mes anterior"
                    aria-label="Mostrar mes anterior"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/20 text-neutral-300 transition hover:border-pink-300/50 hover:text-pink-100"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <input
                    type="month"
                    value={selectedMonth}
                    onChange={(event) => {
                      if (event.target.value) {
                        setSelectedMonth(event.target.value);
                        setShowAllMonths(false);
                      }
                    }}
                    aria-label="Seleccionar mes de pagos"
                    className="h-10 min-w-[168px] rounded-lg border border-white/10 bg-black/35 px-3 text-sm text-white outline-none transition focus:border-pink-300/70 focus:ring-2 focus:ring-pink-300/15"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMonth((current) => shiftMonth(current, 1));
                      setShowAllMonths(false);
                    }}
                    title="Mes siguiente"
                    aria-label="Mostrar mes siguiente"
                    className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/20 text-neutral-300 transition hover:border-pink-300/50 hover:text-pink-100"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedMonth(today.slice(0, 7));
                      setShowAllMonths(false);
                    }}
                    className={`h-10 rounded-lg border px-3 text-sm font-medium transition ${
                      !showAllMonths && selectedMonth === today.slice(0, 7)
                        ? "border-pink-300 bg-pink-300 text-neutral-950"
                        : "border-white/10 bg-black/20 text-neutral-300 hover:border-pink-300/50 hover:text-pink-100"
                    }`}
                  >
                    Mes actual
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAllMonths(true)}
                    className={`h-10 rounded-lg border px-3 text-sm font-medium transition ${
                      showAllMonths
                        ? "border-pink-300 bg-pink-300 text-neutral-950"
                        : "border-white/10 bg-black/20 text-neutral-300 hover:border-pink-300/50 hover:text-pink-100"
                    }`}
                  >
                    Todos los meses
                  </button>
                </div>
              </div>

              <div className="mt-4 grid border-t border-white/10 pt-4 sm:grid-cols-2 sm:divide-x sm:divide-white/10">
                <button
                  type="button"
                  onClick={() => setViewMode("pending")}
                  className="px-1 py-2 text-left transition hover:text-yellow-100 sm:pr-5"
                >
                  <span className="text-sm text-yellow-100">
                    Pendientes del período
                  </span>
                  <span className="mt-1 block text-xl font-bold text-white">
                    {formatCurrency(periodSummary.pendingTotal)}
                  </span>
                  <span className="mt-1 block text-xs text-neutral-500">
                    {periodSummary.pending} por pagar
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("paid")}
                  className="border-t border-white/10 px-1 py-2 text-left transition hover:text-emerald-100 sm:border-t-0 sm:pl-5"
                >
                  <span className="text-sm text-emerald-100">
                    Pagados del período
                  </span>
                  <span className="mt-1 block text-xl font-bold text-white">
                    {formatCurrency(periodSummary.paidTotal)}
                  </span>
                  <span className="mt-1 block text-xs text-neutral-500">
                    {periodSummary.paid} registrados
                  </span>
                </button>
              </div>
            </div>

            <div>
              <p id="payment-view-label" className="mb-2 text-xs font-semibold uppercase text-neutral-500">
                Estado
              </p>
              <div role="group" aria-labelledby="payment-view-label" className="flex flex-wrap gap-2">
                {viewOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={viewMode === option.value}
                    onClick={() => setViewMode(option.value)}
                    className={`h-10 rounded-lg border px-3 text-sm font-medium transition ${getViewOptionClass(
                      option.value,
                      viewMode === option.value,
                    )}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {viewMode === "cutoffs" ? (
            <CardCutoffs
              cards={cardCutoffs === "error" ? null : cardCutoffs}
              categories={categories}
              loadError={cardCutoffs === "error"}
              onRetry={() => {
                setCardCutoffs(null);
                void fetchCardCutoffs().then(setCardCutoffs);
              }}
              onSaved={(saved) => setCardCutoffs((current) => [
                ...(Array.isArray(current) ? current.filter((card) => card.id !== saved.id) : []),
                saved,
              ])}
            />
          ) : isLoading ? (
            <p className="rounded-xl border border-white/10 bg-black/25 px-4 py-3 text-sm text-neutral-300">
              Cargando pagos pendientes...
            </p>
          ) : displayedPayments.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-black/20 p-8 text-center">
              <p className="text-lg font-semibold text-white">
                No hay pagos en esta vista.
              </p>
              <p className="mt-2 text-sm text-neutral-400">
                {viewMode === "paid"
                  ? "Aún no hay pagos marcados como pagados."
                  : "Agrega un pago pendiente o cambia el filtro."}
              </p>
              <button
                type="button"
                onClick={() => {
                  setMessage("");
                  setIsFormOpen(true);
                }}
                className="mt-5 inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-300 px-4 text-sm font-bold text-neutral-950 transition hover:-translate-y-0.5 hover:bg-emerald-200"
              >
                <Plus className="h-4 w-4" />
                Registrar pago pendiente
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {displayedPayments.map((payment) => renderPaymentCard(payment))}
            </div>
          )}
        </div>
      </section>

      {confirmation ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4 py-6 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="payment-confirmation-title"
            className="max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-neutral-950 p-5 shadow-2xl shadow-black/60"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p id="payment-confirmation-title" className="text-lg font-semibold text-white">
                  {confirmation.action === "delete"
                    ? confirmation.payment.partial_parent_id ? "Deshacer abono" : "Confirmar eliminación"
                    : confirmation.action === "reopen"
                      ? "Confirmar reapertura"
                      : "Registrar pago"}
                </p>
                <p className="mt-2 text-sm leading-6 text-neutral-400">
                  {confirmation.action === "delete"
                    ? confirmation.payment.partial_parent_id
                      ? "El importe volverá al saldo pendiente y se retirará el gasto ligado."
                      : confirmation.payment.expense_id
                      ? "Este pago ya fue cubierto. Al eliminarlo también se eliminará el gasto ligado."
                      : "Este pago pendiente se eliminará de la lista."
                    : confirmation.action === "reopen"
                      ? "Este pago volverá a quedar pendiente y se retirará el gasto ligado."
                      : "Puedes abonar una parte o liquidar el saldo."}
                </p>
              </div>
              <button
                type="button"
                onClick={closeConfirmation}
                disabled={isPostingPayment}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-white/10 text-neutral-400 transition hover:bg-white/[0.04] hover:text-white"
                aria-label="Cerrar confirmación"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-5 rounded-xl border border-white/10 bg-black/25 p-4">
              <p className="font-semibold text-white">
                {confirmation.payment.concept}
              </p>
              <p className="mt-1 text-sm text-neutral-400">
                {formatCurrency(confirmation.payment.amount)} · Pago:{" "}
                {formatDate(confirmation.payment.due_date)}
              </p>
            </div>

            {confirmation.action === "mark-paid" ? (
              <div className="mt-5 block">
                <label className="mb-4 block">
                  <span className="text-sm font-medium text-neutral-300">Importe a pagar</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={paidAmount}
                    onChange={(event) => {
                      setPaidAmount(event.target.value);
                      setConfirmationError("");
                    }}
                    className={`${inputClass} mt-2`}
                    disabled={isPostingPayment}
                  />
                  {isPartialAmount ? (
                    <span className="mt-2 block text-sm text-neutral-400" aria-live="polite">
                      Quedarán {formatCurrency(confirmationBalance - enteredPaymentAmount)} pendientes.
                    </span>
                  ) : null}
                </label>
                <span className="text-sm font-medium text-neutral-300">
                  Fecha real de pago
                </span>
                <div className="mt-2 flex gap-2">
                  <input
                    ref={paidDateInputRef}
                    type="date"
                    aria-label="Fecha real de pago"
                    value={paidDate}
                    max={today}
                    disabled={isPostingPayment}
                    onChange={(event) => {
                      setPaidDate(event.target.value);
                      setConfirmationError("");
                    }}
                    className={inputClass}
                  />
                  <button
                    type="button"
                    disabled={isPostingPayment}
                    onClick={() => paidDateInputRef.current?.showPicker?.()}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-black/35 text-neutral-300 transition hover:border-emerald-300/60 hover:text-emerald-200"
                    aria-label="Abrir calendario de fecha real de pago"
                  >
                    <CalendarDays className="h-4 w-4" />
                  </button>
                </div>
                <label className="mt-4 block">
                  <span className="text-sm font-medium text-neutral-300">
                    Método de pago
                  </span>
                  <select
                    value={paidPaymentMethodId}
                    disabled={isPostingPayment}
                    onChange={(event) => {
                      setPaidPaymentMethodId(event.target.value);
                      setConfirmationError("");
                    }}
                    className={`${inputClass} mt-2`}
                  >
                    <option value="">Selecciona un método</option>
                    {paymentMethods.map((method) => (
                      <option key={method.id} value={method.id}>
                        {method.name}
                      </option>
                    ))}
                  </select>
                </label>
                {confirmationError ? (
                  <span role="alert" className="mt-2 block text-sm text-red-200">
                    {confirmationError}
                  </span>
                ) : (
                  <span className="mt-2 block text-xs text-neutral-500">
                    Usa la fecha en que realmente se pagó.
                  </span>
                )}
              </div>
            ) : null}

            <div className="mt-5 flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={closeConfirmation}
                disabled={isPostingPayment}
                className="flex h-11 flex-1 items-center justify-center rounded-lg border border-white/10 px-4 text-sm font-semibold text-neutral-200 transition hover:border-white/20 hover:bg-white/[0.04]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmedAction}
                disabled={isPostingPayment}
                className={`flex h-11 flex-1 items-center justify-center rounded-lg px-4 text-sm font-bold transition hover:-translate-y-0.5 disabled:opacity-60 ${
                  confirmation.action === "delete"
                    ? "bg-red-300 text-red-950 hover:bg-red-200"
                    : "bg-emerald-300 text-neutral-950 hover:bg-emerald-200"
                }`}
              >
                {isPostingPayment
                  ? "Guardando…"
                  : confirmation.action === "delete"
                    ? confirmation.payment.partial_parent_id ? "Sí, deshacer abono" : "Sí, eliminar"
                    : confirmation.action === "reopen"
                      ? "Sí, reabrir"
                      : isPartialAmount ? "Registrar abono" : "Liquidar saldo"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
