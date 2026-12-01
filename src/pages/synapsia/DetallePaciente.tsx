import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle
} from "@/components/ui/alert-dialog";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle
} from "@/components/ui/dialog";
import PinPrompt from "@/components/synapsia/PinPrompt";
import {
  ArrowLeft, LogOut, Save, Pencil, Phone, Mail, Cake, MapPin,
  DollarSign, Calendar, ShieldAlert, UserCheck, FileText, Plus,
  History, CreditCard, Download, AlertCircle, Receipt, Check, Trash2,
  DoorOpen, DoorClosed, RotateCcw, PauseCircle
} from "lucide-react";
import synapsiaIcon from "@/assets/synapsia-icon.svg";
import NavigationDropdown from "@/components/synapsia/NavigationDropdown";
import logoAlcatraces from "@/assets/logo-alcatraces.jpg";
import logoSenior from "@/assets/logo-senior-living.jpg";
import logoBenesse from "@/assets/logo-benesse.jpg";
import { toast } from "@/hooks/use-toast";
import { format, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { printStatement, downloadStatementPDF } from "@/utils/estadoCuentaPDF";
import { fmt } from "@/lib/utils";

interface PatientData {
  id: string; full_name: string; phone: string | null; email: string | null;
  date_of_birth: string | null; notes: string | null; health_unit_id: string | null;
  is_active: boolean; created_at: string | null;
  tutor_name: string; tutor_phone: string; tutor_email: string; tutor_relationship: string;
  address: string; monthly_fee: string; payment_date: string;
  tipo_estancia: string; tipo_pago: string; paga: string;
  main_notes: string;
}

interface FeePayment {
  id: string; amount: number; method: string; reference: string | null;
  paid_at: string; notes: string | null;
  fee_id: string;
  fee?: { amount: number; patient_name: string };
}

interface PatientInvoice {
  id: string; invoice_number: string | null; invoice_date: string;
  amount: number; concept: string | null; status: string; category: string | null;
  verified_by: string | null; verified_at: string | null; source: string | null;
  uploaded_by: string | null; created_by_name?: string;
  quantity: number | null; unit: string | null; unit_price: number | null;
}

interface PatientStay {
  id: string; patient_id: string; health_unit_id: string | null;
  admitted_at: string; discharged_at: string | null;
  discharge_reason: string | null; notes: string | null;
  created_at?: string; updated_at?: string;
}

const UNIT_LOGOS: Record<string, string> = {
  "CT Alcatraces": logoAlcatraces,
  "Senior Living": logoSenior,
  "Centro Benesse": logoBenesse,
};

export default function DetallePaciente() {
  const { unitId, patientId } = useParams<{ unitId: string; patientId: string }>();
  const { user, signOut, hasRole } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialTab = searchParams.get("tab") || "";
  const [tab, setTab] = useState(["resumen", "estado-cuenta", "nota-venta", "historial", "estancias"].includes(initialTab) ? initialTab : "resumen");
  const [unitName, setUnitName] = useState("");
  const [logoDataUrl, setLogoDataUrl] = useState("");
  const [patient, setPatient] = useState<PatientData | null>(null);
  const [stays, setStays] = useState<PatientStay[]>([]);
  const [staysError, setStaysError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinAction, setPinAction] = useState<"edit" | null>(null);
  const [saving, setSaving] = useState(false);
  const [payments, setPayments] = useState<FeePayment[]>([]);
  const [incomeEntries, setIncomeEntries] = useState<any[]>([]);
  const [invoices, setInvoices] = useState<PatientInvoice[]>([]);
  const [newInvoiceOpen, setNewInvoiceOpen] = useState(false);
  const [invForm, setInvForm] = useState({ concept: "", amount: 0, invoice_date: format(new Date(), "yyyy-MM-dd"), category: "", quantity: 1, unit: "pieza", unit_price: 0 });
  const [servicePrices, setServicePrices] = useState<any[]>([]);
  const [manualPrice, setManualPrice] = useState(false);
  const [medicalItems, setMedicalItems] = useState<{ id: string; name: string; unit_price: number }[]>([]);
  const [medItemSearch, setMedItemSearch] = useState("");
  const [editingInvoice, setEditingInvoice] = useState<PatientInvoice | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [periodKey, setPeriodKey] = useState("este-mes");
  const [periodStart, setPeriodStart] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [periodEnd, setPeriodEnd] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [customStart, setCustomStart] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [customEnd, setCustomEnd] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [invoicePeriodKey, setInvoicePeriodKey] = useState("este-mes");
  const [invoiceStart, setInvoiceStart] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [invoiceEnd, setInvoiceEnd] = useState(() => format(new Date(), "yyyy-MM-dd"));
  const [invoiceCustomStart, setInvoiceCustomStart] = useState(() => format(new Date(), "yyyy-MM-01"));
  const [invoiceCustomEnd, setInvoiceCustomEnd] = useState(() => format(new Date(), "yyyy-MM-dd"));

  // Estancias / bajas / reingresos
  const [stayDialogOpen, setStayDialogOpen] = useState(false);
  const [stayMode, setStayMode] = useState<"baja" | "reingreso" | "editar">("baja");
  const [editingStay, setEditingStay] = useState<PatientStay | null>(null);
  const [stayForm, setStayForm] = useState({ admitted_at: "", discharged_at: "", discharge_reason: "", notes: "" });
  const [savingStay, setSavingStay] = useState(false);
  const [overrideBalance, setOverrideBalance] = useState(false);

  // Pago directo del adeudo (se registra como ingreso del paciente)
  const [payOpen, setPayOpen] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payForm, setPayForm] = useState({ amount: 0, paid_at: format(new Date(), "yyyy-MM-dd"), method: "transferencia", reference: "", notes: "" });

  const [form, setForm] = useState({
    full_name: "", phone: "", email: "", date_of_birth: "", address: "",
    tutor_name: "", tutor_phone: "", tutor_email: "", tutor_relationship: "",
    monthly_fee: "", payment_date: "", tipo_estancia: "", tipo_pago: "", paga: "", notes: "",
  });

  useEffect(() => {
    if (periodKey === "este-mes") {
      setPeriodStart(format(new Date(), "yyyy-MM-01"));
      setPeriodEnd(format(new Date(), "yyyy-MM-dd"));
    } else if (periodKey === "mes-pasado") {
      const d = new Date();
      setPeriodStart(format(new Date(d.getFullYear(), d.getMonth() - 1, 1), "yyyy-MM-dd"));
      setPeriodEnd(format(new Date(d.getFullYear(), d.getMonth(), 0), "yyyy-MM-dd"));
    } else if (periodKey === "este-ano") {
      setPeriodStart(`${new Date().getFullYear()}-01-01`);
      setPeriodEnd(`${new Date().getFullYear()}-12-31`);
    }
  }, [periodKey]);

  useEffect(() => {
    if (invoicePeriodKey === "este-mes") {
      setInvoiceStart(format(new Date(), "yyyy-MM-01"));
      setInvoiceEnd(format(new Date(), "yyyy-MM-dd"));
    } else if (invoicePeriodKey === "mes-pasado") {
      const d = new Date();
      setInvoiceStart(format(new Date(d.getFullYear(), d.getMonth() - 1, 1), "yyyy-MM-dd"));
      setInvoiceEnd(format(new Date(d.getFullYear(), d.getMonth(), 0), "yyyy-MM-dd"));
    } else if (invoicePeriodKey === "este-ano") {
      setInvoiceStart(`${new Date().getFullYear()}-01-01`);
      setInvoiceEnd(`${new Date().getFullYear()}-12-31`);
    }
  }, [invoicePeriodKey]);

  useEffect(() => {
    if (!patientId) return;
    loadPatient();
    loadStays();
    loadServicePrices();
    loadMedicalItems();
    if (unitId) loadUnit();
  }, [patientId]);

  useEffect(() => {
    if (!patientId || !patient) return;
    loadPayments();
    loadIncomeEntries();
    loadInvoices();
  }, [patientId, patient]);

  async function loadUnit() {
    const { data } = await (supabase.from as any)("health_units").select("name").eq("id", unitId).maybeSingle();
    const name = data ? (data as any).name : "";
    setUnitName(name);
    const logoPath = UNIT_LOGOS[name];
    if (logoPath) {
      try {
        const resp = await fetch(logoPath);
        const blob = await resp.blob();
        const reader = new FileReader();
        reader.onloadend = () => setLogoDataUrl(reader.result as string);
        reader.readAsDataURL(blob);
      } catch {}
    }
  }

  async function loadPatient() {
    const { data } = await (supabase.from as any)("patients").select("*").eq("id", patientId).maybeSingle();
    if (!data) return;
    const p = data as any;
    let meta: any = {};
    if (p.notes) { try { meta = JSON.parse(p.notes); } catch {} }
    const pd: PatientData = {
      id: p.id, full_name: p.full_name, phone: p.phone, email: p.email,
      date_of_birth: p.date_of_birth, notes: p.notes, health_unit_id: p.health_unit_id,
      is_active: p.is_active ?? true, created_at: p.created_at || null,
      tutor_name: meta._tutor?.name || "", tutor_phone: meta._tutor?.phone || "",
      tutor_email: meta._tutor?.email || "", tutor_relationship: meta._tutor?.relationship || "",
      address: meta._address || "", monthly_fee: meta._monthly_fee || "",
      payment_date: meta._payment_date || "",
      tipo_estancia: meta._tipo_estancia || "", tipo_pago: meta._tipo_pago || "", paga: meta._paga || "",
      main_notes: meta._main || "",
    };
    setPatient(pd);
    setForm({
      full_name: pd.full_name, phone: pd.phone || "", email: pd.email || "",
      date_of_birth: pd.date_of_birth ? pd.date_of_birth.slice(0, 10) : "",
      address: pd.address, tutor_name: pd.tutor_name, tutor_phone: pd.tutor_phone,
      tutor_email: pd.tutor_email, tutor_relationship: pd.tutor_relationship,
      monthly_fee: pd.monthly_fee, payment_date: pd.payment_date,
      tipo_estancia: pd.tipo_estancia, tipo_pago: pd.tipo_pago, paga: pd.paga,
      notes: pd.main_notes,
    });
  }

  async function loadStays() {
    if (!patientId) return;
    const { data, error } = await (supabase.from as any)("patient_stays")
      .select("*")
      .eq("patient_id", patientId)
      .order("admitted_at", { ascending: true });
    if (error) {
      setStaysError(error.message);
      return;
    }
    setStaysError(null);
    setStays((data as any) || []);
  }

  async function loadPayments() {
    if (!patientId || !patient) return;
    const { data: fees } = await (supabase.from as any)("client_fees")
      .select("id, amount, patient_name, patient_id")
      .eq("health_unit_id", unitId);
    if (!fees) return;
    const nameLower = patient.full_name.toLowerCase();
    const feeIds = (fees as any[])
      .filter((f: any) => f.patient_id === patientId || (!f.patient_id && (f.patient_name || "").toLowerCase().includes(nameLower)))
      .map((f: any) => f.id);
    if (feeIds.length === 0) { setPayments([]); return; }
    const { data: pmts } = await (supabase.from as any)("client_fee_payments")
      .select("*, fee:client_fees(amount, patient_name)")
      .in("fee_id", feeIds)
      .order("paid_at", { ascending: false });
    setPayments((pmts as any) || []);
  }

  async function loadIncomeEntries() {
    if (!patientId) return;
    const { data } = await (supabase.from as any)("expense_entries")
      .select("*")
      .eq("patient_id", patientId)
      .eq("entry_type", "ingreso")
      .order("expense_date", { ascending: false });
    setIncomeEntries((data as any) || []);
  }

  async function loadInvoices() {
    const { data } = await (supabase.from as any)("patient_invoices")
      .select("*").eq("patient_id", patientId)
      .order("invoice_date", { ascending: false });
    const invs = (data as any) || [];
    if (invs.length) {
      const uids = [...new Set(invs.map((i: any) => i.uploaded_by))];
      const { data: profs } = await (supabase.from as any)("profiles")
        .select("user_id, full_name, email").in("user_id", uids);
      const nameMap: Record<string, string> = {};
      (profs as any[] || []).forEach((p: any) => { nameMap[p.user_id] = p.full_name || p.email; });
      invs.forEach((i: any) => { i.created_by_name = nameMap[i.uploaded_by] || i.uploaded_by?.slice(0, 8) || "—"; });
    }
    setInvoices(invs);
  }

  const todayStr = format(new Date(), "yyyy-MM-dd");
  const activeStay = stays.find(s => !s.discharged_at) || null;
  const isPatientActive = stays.length > 0 ? !!activeStay : (patient?.is_active ?? true);

  const periodInvoices = useMemo(() => {
    const start = tab === "estado-cuenta" ? periodStart : invoiceStart;
    const end = tab === "estado-cuenta" ? periodEnd : invoiceEnd;
    return invoices.filter(i => i.invoice_date >= start && i.invoice_date <= end);
  }, [invoices, tab, periodStart, periodEnd, invoiceStart, invoiceEnd]);

  const periodPayments = useMemo(
    () => payments.filter(p => (p.paid_at || "").slice(0, 10) >= periodStart && (p.paid_at || "").slice(0, 10) <= periodEnd),
    [payments, periodStart, periodEnd]
  );

  const periodIncomeEntries = useMemo(
    () => incomeEntries.filter(e => e.expense_date >= periodStart && e.expense_date <= periodEnd),
    [incomeEntries, periodStart, periodEnd]
  );

  const allTransactions = useMemo(() => {
    const charges = invoices.map(i => ({ date: i.invoice_date, charge: Number(i.amount || 0), payment: 0 }));
    const feePayments = payments.map(p => ({ date: (p.paid_at || "").slice(0, 10), charge: 0, payment: Number(p.amount || 0) }));
    const incomes = incomeEntries.map(e => ({ date: e.expense_date, charge: 0, payment: Number(e.amount || 0) }));
    return [...charges, ...feePayments, ...incomes].filter(t => !!t.date);
  }, [invoices, payments, incomeEntries]);

  const balanceBefore = (dateStr: string) =>
    allTransactions.filter(t => t.date < dateStr).reduce((s, t) => s + t.charge - t.payment, 0);

  const balanceThrough = (dateStr: string) =>
    allTransactions.filter(t => t.date <= dateStr).reduce((s, t) => s + t.charge - t.payment, 0);

  const currentBalance = useMemo(
    () => allTransactions.filter(t => t.date <= todayStr).reduce((s, t) => s + t.charge - t.payment, 0),
    [allTransactions, todayStr]
  );

  const previousBalance = balanceBefore(periodStart);

  const staySummaries = useMemo(() => {
    return stays.map((s, index) => {
      const end = s.discharged_at || todayStr;
      const opening = allTransactions.filter(t => t.date < s.admitted_at).reduce((x, t) => x + t.charge - t.payment, 0);
      const period = allTransactions.filter(t => t.date >= s.admitted_at && t.date <= end);
      const charges = period.reduce((x, t) => x + t.charge, 0);
      const paymentsTotal = period.reduce((x, t) => x + t.payment, 0);
      return {
        stay: s,
        index: index + 1,
        opening,
        charges,
        payments: paymentsTotal,
        closing: opening + charges - paymentsTotal,
        isActive: !s.discharged_at,
        end,
      };
    });
  }, [stays, allTransactions, todayStr]);

  const gapSummaries = useMemo(() => {
    const gaps: { from: string; to: string; charges: number; payments: number; balance: number }[] = [];
    for (let i = 0; i < stays.length - 1; i++) {
      const currentEnd = stays[i].discharged_at;
      const nextStart = stays[i + 1].admitted_at;
      if (!currentEnd || currentEnd >= nextStart) continue;
      const period = allTransactions.filter(t => t.date > currentEnd && t.date < nextStart);
      if (period.length === 0) continue;
      const charges = period.reduce((x, t) => x + t.charge, 0);
      const paymentsTotal = period.reduce((x, t) => x + t.payment, 0);
      gaps.push({ from: currentEnd, to: nextStart, charges, payments: paymentsTotal, balance: charges - paymentsTotal });
    }
    const lastStay = stays[stays.length - 1];
    if (lastStay?.discharged_at) {
      const period = allTransactions.filter(t => t.date > lastStay.discharged_at! && t.date <= todayStr);
      if (period.length > 0) {
        const charges = period.reduce((x, t) => x + t.charge, 0);
        const paymentsTotal = period.reduce((x, t) => x + t.payment, 0);
        gaps.push({ from: lastStay.discharged_at, to: todayStr, charges, payments: paymentsTotal, balance: charges - paymentsTotal });
      }
    }
    return gaps;
  }, [stays, allTransactions, todayStr]);

  const readmissionBalance = stayMode === "reingreso" && stayForm.admitted_at
    ? balanceThrough(stayForm.admitted_at)
    : 0;

  function buildStatementData() {
    if (!patient || !unitId) return null as any;
    const rows: { date: string; rawDate: string; quantity: number; description: string; charge: number; payment: number; unitPrice?: number }[] = [];
    const isNotaVenta = tab === "nota-venta";
    periodInvoices.forEach(inv => {
      rows.push({
        date: format(parseISO(inv.invoice_date), "dd/MM/yyyy"),
        rawDate: inv.invoice_date,
        quantity: inv.quantity || 1,
        description: inv.concept || "—",
        charge: Number(inv.amount),
        payment: 0,
        unitPrice: inv.unit_price != null ? Number(inv.unit_price) : undefined,
      });
    });
    if (!isNotaVenta) {
      if (Math.abs(previousBalance) > 0.005) {
        rows.push({
          date: "—",
          rawDate: "0000-00-00",
          quantity: 1,
          description: "SALDO ANTERIOR (estancias previas)",
          charge: previousBalance > 0 ? previousBalance : 0,
          payment: previousBalance < 0 ? Math.abs(previousBalance) : 0,
        });
      }
      periodPayments.forEach(p => {
        const d = new Date(p.paid_at);
        rows.push({
          date: format(d, "dd/MM/yyyy"),
          rawDate: (p.paid_at || "").slice(0, 10),
          quantity: 1,
          description: `PAGO - ${(p.method || "").toUpperCase()}`,
          charge: 0,
          payment: Number(p.amount),
        });
      });
      periodIncomeEntries.forEach(e => {
        rows.push({
          date: format(parseISO(e.expense_date), "dd/MM/yyyy"),
          rawDate: e.expense_date,
          quantity: 1,
          description: `INGRESO - ${e.description || e.category || ""}`,
          charge: 0,
          payment: Number(e.amount),
        });
      });
    }
    rows.sort((a, b) => a.rawDate.localeCompare(b.rawDate));
    const totalCharges = rows.reduce((s, r) => s + r.charge, 0);
    const totalPayments = rows.reduce((s, r) => s + r.payment, 0);
    return {
      unit: {
        name: unitName || "UNIDAD DE SALUD",
        address: "",
        phone: "",
        email: "",
        logoUrl: logoDataUrl,
      },
      patient: {
        name: patient.full_name,
        address: patient.address,
        locality: "TOLUCA",
        state: "MÉXICO",
        country: "MÉXICO",
        phone: patient.phone || "",
        email: patient.email || "",
      },
      clientNumber: patientId?.slice(0, 8).toUpperCase() || "—",
      date: new Date(),
      creditLimit: 60000,
      creditAvailable: Math.max(0, 60000 - (totalCharges - totalPayments)),
      overdueBalance: !isNotaVenta && previousBalance > 0 ? previousBalance : 0,
      totalBalance: totalCharges - totalPayments,
      rows,
      title: tab === "nota-venta" ? "Nota de Gastos" : "Estado de Cuenta",
      includeAbonos: !isNotaVenta,
    };
  }

  async function loadServicePrices() {
    if (!unitId) return;
    const { data } = await (supabase.from as any)("service_prices")
      .select("*").eq("health_unit_id", unitId).eq("is_active", true).order("category").order("concept");
    setServicePrices((data as any) || []);
  }

  async function loadMedicalItems() {
    const { data } = await (supabase.from as any)("medical_items")
      .select("id, name, unit_price").order("name");
    setMedicalItems((data as any) || []);
  }

  async function handleSave() {
    const metaNotes = JSON.stringify({
      _tutor: { name: form.tutor_name, phone: form.tutor_phone, email: form.tutor_email, relationship: form.tutor_relationship },
      _address: form.address,
      _monthly_fee: form.monthly_fee,
      _payment_date: form.payment_date,
      _tipo_estancia: form.tipo_estancia,
      _tipo_pago: form.tipo_pago,
      _paga: form.paga,
      _main: form.notes,
    });
    const { error } = await (supabase.from as any)("patients").update({
      full_name: form.full_name,
      phone: form.phone || null,
      email: form.email || null,
      date_of_birth: form.date_of_birth || null,
      notes: metaNotes,
    }).eq("id", patientId);
    if (error) { toast({ title: "Error", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Paciente actualizado" });
    setEditing(false);
    loadPatient();
  }

  async function handleNewInvoice() {
    if (!patientId || !unitId || !patient) return;
    if (!isPatientActive) {
      toast({ title: "Paciente dado de baja", description: "No se pueden acumular gastos mientras el paciente está de baja. Registra primero el reingreso.", variant: "destructive" });
      return;
    }
    if (!invForm.concept.trim() || !invForm.amount || !invForm.invoice_date) { toast({ title: "Completa concepto, monto y fecha", variant: "destructive" }); return; }
    const { error } = await (supabase.from as any)("patient_invoices").insert({
      patient_id: patientId,
      patient_name: patient.full_name,
      health_unit_id: unitId,
      amount: invForm.amount,
      concept: invForm.concept,
      category: invForm.category || null,
      invoice_date: invForm.invoice_date,
      status: "pendiente",
      uploaded_by: user!.id,
      quantity: invForm.quantity,
      unit: invForm.unit,
      unit_price: invForm.unit_price,
    });
    if (error) { toast({ title: "Error", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Gasto extra registrado" });
    setInvForm({ concept: "", amount: 0, invoice_date: format(new Date(), "yyyy-MM-dd"), category: "", quantity: 1, unit: "pieza", unit_price: 0 });
    setNewInvoiceOpen(false);
    setManualPrice(false);
    loadInvoices();
  }

  async function handleEditInvoice() {
    if (!editingInvoice) return;
    if (!invForm.concept.trim() || !invForm.amount || !invForm.invoice_date) { toast({ title: "Completa concepto, monto y fecha", variant: "destructive" }); return; }
    const { error } = await (supabase.from as any)("patient_invoices").update({
      amount: invForm.amount,
      concept: invForm.concept,
      category: invForm.category || null,
      invoice_date: invForm.invoice_date,
      quantity: invForm.quantity,
      unit: invForm.unit,
      unit_price: invForm.unit_price,
    }).eq("id", editingInvoice.id);
    if (error) { toast({ title: "Error al editar", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Gasto actualizado" });
    setEditingInvoice(null);
    setInvForm({ concept: "", amount: 0, invoice_date: format(new Date(), "yyyy-MM-dd"), category: "", quantity: 1, unit: "pieza", unit_price: 0 });
    loadInvoices();
  }

  async function handleDeleteInvoice(id: string) {
    const { error } = await (supabase.from as any)("patient_invoices").delete().eq("id", id);
    if (error) { toast({ title: "Error al eliminar", description: error.message, variant: "destructive" }); return; }
    toast({ title: "Gasto eliminado" });
    setDeleteConfirmId(null);
    loadInvoices();
  }

  const canManageStays = hasRole("admin") || hasRole("dueno") || hasRole("administrativo");
  const canForceReadmission = hasRole("admin") || hasRole("dueno");
  const canRegisterPayment = hasRole("admin") || hasRole("dueno") || hasRole("administrativo") || hasRole("asistente_admin");

  function openBajaDialog() {
    const current = stays.find(s => !s.discharged_at);
    setStayMode("baja");
    setEditingStay(current || null);
    setOverrideBalance(false);
    setStayForm({
      admitted_at: current?.admitted_at || (patient?.created_at ? patient.created_at.slice(0, 10) : format(new Date(), "yyyy-MM-dd")),
      discharged_at: format(new Date(), "yyyy-MM-dd"),
      discharge_reason: "",
      notes: "",
    });
    setStayDialogOpen(true);
  }

  function openReadmissionDialog() {
    setStayMode("reingreso");
    setEditingStay(null);
    setOverrideBalance(false);
    setStayForm({
      admitted_at: format(new Date(), "yyyy-MM-dd"),
      discharged_at: "",
      discharge_reason: "",
      notes: "",
    });
    setStayDialogOpen(true);
  }

  function openEditStayDialog(stay: PatientStay) {
    setStayMode("editar");
    setEditingStay(stay);
    setOverrideBalance(false);
    setStayForm({
      admitted_at: stay.admitted_at,
      discharged_at: stay.discharged_at || "",
      discharge_reason: stay.discharge_reason || "",
      notes: stay.notes || "",
    });
    setStayDialogOpen(true);
  }

  async function handleSaveStay() {
    if (!patientId) return;
    if (stayMode !== "baja" && !stayForm.admitted_at) {
      toast({ title: "Falta la fecha de ingreso", variant: "destructive" });
      return;
    }
    if (stayMode === "baja" && !stayForm.discharged_at) {
      toast({ title: "Falta la fecha de baja", variant: "destructive" });
      return;
    }
    setSavingStay(true);
    try {
      let error: any = null;
      if (stayMode === "baja") {
        const res = await (supabase.rpc as any)("register_patient_discharge", {
          _patient_id: patientId,
          _discharged_at: stayForm.discharged_at,
          _reason: stayForm.discharge_reason || null,
          _notes: stayForm.notes || null,
        });
        error = res.error;
        if (!error) toast({ title: "Baja registrada", description: "El paciente deja de acumular mensualidades y gastos. Su saldo pendiente se conserva." });
      } else if (stayMode === "reingreso") {
        const res = await (supabase.rpc as any)("register_patient_readmission", {
          _patient_id: patientId,
          _admitted_at: stayForm.admitted_at,
          _notes: stayForm.notes || null,
          _override_balance: overrideBalance,
        });
        error = res.error;
        if (!error) toast({ title: "Reingreso registrado", description: "La estancia quedó activa y las cuotas pausadas se reactivaron." });
      } else if (editingStay) {
        const res = await (supabase.rpc as any)("update_patient_stay", {
          _stay_id: editingStay.id,
          _admitted_at: stayForm.admitted_at,
          _discharged_at: stayForm.discharged_at || null,
          _reason: stayForm.discharge_reason || null,
          _notes: stayForm.notes || null,
        });
        error = res.error;
        if (!error) toast({ title: "Estancia actualizada", description: "Los cortes de estado de cuenta se recalcularon con las nuevas fechas." });
      }
      if (error) throw error;
      setStayDialogOpen(false);
      await Promise.all([loadPatient(), loadStays()]);
    } catch (e: any) {
      toast({ title: "No se pudo guardar la estancia", description: e?.message || "Error desconocido", variant: "destructive" });
    } finally {
      setSavingStay(false);
    }
  }

  function openPaymentDialog(amount?: number) {
    setPayForm({
      amount: amount && amount > 0 ? Number(amount.toFixed(2)) : (currentBalance > 0 ? Number(currentBalance.toFixed(2)) : 0),
      paid_at: format(new Date(), "yyyy-MM-dd"),
      method: "transferencia",
      reference: "",
      notes: "",
    });
    setPayOpen(true);
  }

  async function handleRegisterPayment() {
    if (!patientId || !unitId || !patient || !user) return;
    if (!canRegisterPayment) {
      toast({ title: "Sin permiso", description: "Tu rol no puede registrar pagos de adeudo.", variant: "destructive" });
      return;
    }
    if (!payForm.amount || payForm.amount <= 0) {
      toast({ title: "Monto inválido", description: "Ingresa un monto mayor a cero.", variant: "destructive" });
      return;
    }
    if (!payForm.paid_at) {
      toast({ title: "Falta la fecha del pago", variant: "destructive" });
      return;
    }
    setPaying(true);
    const payDate = parseISO(payForm.paid_at);
    const { error } = await (supabase.from as any)("expense_entries").insert({
      entry_type: "ingreso",
      description: `Pago de adeudo — ${patient.full_name}`,
      amount: payForm.amount,
      category: "Pago de adeudo",
      notes: payForm.notes || null,
      operation_date: payForm.paid_at,
      expense_date: payForm.paid_at,
      period_year: payDate.getFullYear(),
      period_month: payDate.getMonth() + 1,
      patient_id: patientId,
      patient_name: patient.full_name,
      health_unit_id: unitId,
      created_by: user.id,
    });
    setPaying(false);
    if (error) {
      toast({ title: "Error al registrar el pago", description: error.message, variant: "destructive" });
      return;
    }
    toast({ title: "Pago registrado", description: `Se abonaron ${fmt(payForm.amount)} al estado de cuenta.` });
    setPayOpen(false);
    await Promise.all([loadPayments(), loadIncomeEntries()]);
  }

  if (!patient) return (
    <div className="min-h-screen flex items-center justify-center">
      <p className="text-muted-foreground">Cargando...</p>
    </div>
  );

  const totalInvoiced = invoices.reduce((s, i) => s + Number(i.amount), 0);
  const totalPaid = payments.reduce((s, p) => s + Number(p.amount), 0) + incomeEntries.reduce((s, e) => s + Number(e.amount), 0);
  const monthlyFeeNum = parseFloat(patient.monthly_fee) || 0;
  const lastStay = [...stays].sort((a, b) => b.admitted_at.localeCompare(a.admitted_at))[0] || null;
  const lastDischarge = lastStay?.discharged_at || null;

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <Button variant="ghost" size="icon" onClick={() => navigate(`/synapsia/unidades/${unitId}/registro-paciente`)}>
              <ArrowLeft className="w-4 h-4" />
            </Button>
            <img src={synapsiaIcon} alt="" className="w-9 h-9" />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold">{patient.full_name}</h1>
                <Badge variant={isPatientActive ? "secondary" : "outline"} className={isPatientActive ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}>
                  {isPatientActive ? "Activo" : "Baja"}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">{user?.email}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <NavigationDropdown />
            <Button variant="ghost" size="icon" onClick={signOut}><LogOut className="w-4 h-4" /></Button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {!isPatientActive && (
          <Card className="mb-4 border-amber-300 bg-amber-50">
            <CardContent className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2">
                <PauseCircle className="w-5 h-5 text-amber-700 mt-0.5 shrink-0" />
                <div>
                  <p className="text-sm font-semibold text-amber-900">
                    Paciente dado de baja{lastDischarge ? ` el ${format(parseISO(lastDischarge), "PP", { locale: es })}` : ""}
                  </p>
                  <p className="text-xs text-amber-800">
                    No acumula mensualidades ni gastos. Saldo pendiente: <strong>{fmt(currentBalance)}</strong>.
                    {" "}Debe cubrirse antes de registrar un reingreso.
                  </p>
                </div>
              </div>
              <div className="flex gap-2 shrink-0">
                {currentBalance > 0 && canRegisterPayment && (
                  <Button size="sm" variant="outline" onClick={() => openPaymentDialog()}>
                    <DollarSign className="w-4 h-4 mr-1" /> Registrar pago
                  </Button>
                )}
                {canForceReadmission && (
                  <Button size="sm" onClick={openReadmissionDialog}>
                    <RotateCcw className="w-4 h-4 mr-1" /> Reingreso
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="mb-6">
            <TabsTrigger value="resumen"><UserCheck className="w-4 h-4 mr-1" />Resumen</TabsTrigger>
            <TabsTrigger value="estancias"><DoorOpen className="w-4 h-4 mr-1" />Estancias</TabsTrigger>
            <TabsTrigger value="estado-cuenta"><DollarSign className="w-4 h-4 mr-1" />Estado de cuenta</TabsTrigger>
            <TabsTrigger value="nota-venta"><Receipt className="w-4 h-4 mr-1" />Nota de gastos</TabsTrigger>
            <TabsTrigger value="historial"><History className="w-4 h-4 mr-1" />Historial</TabsTrigger>
          </TabsList>

          {/* === RESUMEN === */}
          <TabsContent value="resumen">
            {!editing ? (
              <div className="space-y-6">
                <Card>
                  <CardHeader className="flex flex-row items-center justify-between">
                    <CardTitle className="text-base">Datos del paciente</CardTitle>
                    <Button size="sm" variant="outline" onClick={() => { setPinAction("edit"); setPinOpen(true); }}>
                      <Pencil className="w-4 h-4 mr-1" /> Editar
                    </Button>
                  </CardHeader>
                  <CardContent>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-sm">
                      <div><span className="text-muted-foreground">Nombre:</span><p className="font-medium">{patient.full_name}</p></div>
                      <div><span className="text-muted-foreground">Teléfono:</span><p>{patient.phone || "—"}</p></div>
                      <div><span className="text-muted-foreground">Email:</span><p>{patient.email || "—"}</p></div>
                      <div><span className="text-muted-foreground">Fecha nac.:</span><p>{patient.date_of_birth ? format(parseISO(patient.date_of_birth), "PP", { locale: es }) : "—"}</p></div>
                      <div><span className="text-muted-foreground">Dirección:</span><p>{patient.address || "—"}</p></div>
                      <div><span className="text-muted-foreground">Mensualidad:</span><p className="font-bold text-green-700">${monthlyFeeNum.toLocaleString()}</p></div>
                      <div><span className="text-muted-foreground">Día de pago:</span><p className="font-medium">Día {patient.payment_date || "—"} de cada mes</p></div>
                      <div><span className="text-muted-foreground">Tipo estancia:</span><p>{patient.tipo_estancia || "—"}</p></div>
                      <div><span className="text-muted-foreground">Tipo pago:</span><p>{patient.tipo_pago || "—"}</p></div>
                      <div className="sm:col-span-2"><span className="text-muted-foreground">Paga:</span><p className="font-medium">{patient.paga || "—"}</p></div>
                      <div>
                        <span className="text-muted-foreground">Estancia actual:</span>
                        <p className="font-medium">
                          {activeStay
                            ? `Activa desde ${format(parseISO(activeStay.admitted_at), "PP", { locale: es })}`
                            : lastDischarge
                              ? `Baja desde ${format(parseISO(lastDischarge), "PP", { locale: es })}`
                              : "Sin estancia registrada"}
                        </p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Saldo pendiente:</span>
                        <p className={`font-bold ${currentBalance > 0.005 ? "text-red-700" : "text-green-700"}`}>{fmt(currentBalance)}</p>
                      </div>
                    </div>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader><CardTitle className="text-base flex items-center gap-2"><ShieldAlert className="w-5 h-5" /> Tutor responsable</CardTitle></CardHeader>
                  <CardContent>
                    <div className="grid sm:grid-cols-2 gap-4 text-sm">
                      <div><span className="text-muted-foreground">Nombre:</span><p className="font-medium">{patient.tutor_name || "—"}</p></div>
                      <div><span className="text-muted-foreground">Parentesco:</span><p>{patient.tutor_relationship || "—"}</p></div>
                      <div><span className="text-muted-foreground">Teléfono:</span><p>{patient.tutor_phone || "—"}</p></div>
                      <div><span className="text-muted-foreground">Email:</span><p>{patient.tutor_email || "—"}</p></div>
                    </div>
                  </CardContent>
                </Card>

                {patient.main_notes && (
                  <Card>
                    <CardHeader><CardTitle className="text-base">Notas</CardTitle></CardHeader>
                    <CardContent><p className="text-sm whitespace-pre-wrap">{patient.main_notes}</p></CardContent>
                  </Card>
                )}

                {/* Indicadores rápidos */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Card><CardContent className="py-4"><p className="text-xs text-muted-foreground">Mensualidad</p><p className="text-xl font-bold text-green-700">${monthlyFeeNum.toLocaleString()}</p></CardContent></Card>
                  <Card><CardContent className="py-4"><p className="text-xs text-muted-foreground">Pagado histórico</p><p className="text-xl font-bold">${totalPaid.toLocaleString()}</p></CardContent></Card>
                  <Card><CardContent className="py-4"><p className="text-xs text-muted-foreground">Facturado extra</p><p className="text-xl font-bold text-amber-700">${totalInvoiced.toLocaleString()}</p></CardContent></Card>
                  <Card><CardContent className="py-4"><p className="text-xs text-muted-foreground">Gastos extras</p><p className="text-xl font-bold">{invoices.length}</p></CardContent></Card>
                </div>
              </div>
            ) : (
              <form onSubmit={(e) => { e.preventDefault(); handleSave(); }} className="space-y-6">
                <Card>
                  <CardHeader><CardTitle className="text-base">Editar paciente</CardTitle></CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="sm:col-span-2"><Label>Nombre</Label><Input value={form.full_name} onChange={e => setForm({ ...form, full_name: e.target.value.toUpperCase() })} /></div>
                      <div><Label>Teléfono</Label><Input value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} /></div>
                      <div><Label>Email</Label><Input value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></div>
                      <div><Label>Fecha nac.</Label><Input type="date" value={form.date_of_birth} onChange={e => setForm({ ...form, date_of_birth: e.target.value })} /></div>
                      <div><Label>Dirección</Label><Input value={form.address} onChange={e => setForm({ ...form, address: e.target.value.toUpperCase() })} /></div>
                      <div><Label>Mensualidad $</Label><Input type="number" min="0" step="0.01" value={form.monthly_fee} onChange={e => setForm({ ...form, monthly_fee: e.target.value })} /></div>
                      <div><Label>Día de pago (1-31)</Label><Input type="number" min="1" max="31" value={form.payment_date} onChange={e => setForm({ ...form, payment_date: e.target.value })} placeholder="Ej: 5" /></div>
                      <div><Label>Tipo estancia</Label>
                        <Select value={form.tipo_estancia} onValueChange={v => setForm({ ...form, tipo_estancia: v })}>
                          <SelectTrigger><SelectValue placeholder="Seleccionar..." /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="PERMANENTE">PERMANENTE</SelectItem>
                            <SelectItem value="ESTANCIA DE DIA">ESTANCIA DE DÍA</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>
                      <div><Label>Tipo pago</Label><Input value={form.tipo_pago} onChange={e => setForm({ ...form, tipo_pago: e.target.value.toUpperCase() })} placeholder="MENSUAL, QUINCENAL, ETC" /></div>
                      <div className="sm:col-span-2"><Label>Paga</Label><Input value={form.paga} onChange={e => setForm({ ...form, paga: e.target.value.toUpperCase() })} placeholder="DESCRIPCIÓN" /></div>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div><Label>Tutor nombre</Label><Input value={form.tutor_name} onChange={e => setForm({ ...form, tutor_name: e.target.value.toUpperCase() })} /></div>
                      <div><Label>Parentesco</Label>
                        <Select value={form.tutor_relationship} onValueChange={v => setForm({ ...form, tutor_relationship: v })}>
                          <SelectTrigger><SelectValue placeholder="Seleccionar..." /></SelectTrigger>
                          <SelectContent>
                            {["MADRE","PADRE","HIJO(A)","HERMANO(A)","CONYUGE","FAMILIAR","TUTOR LEGAL","OTRO"].map(r => <SelectItem key={r} value={r}>{r}</SelectItem>)}
                          </SelectContent>
                        </Select>
                      </div>
                      <div><Label>Tutor teléfono</Label><Input value={form.tutor_phone} onChange={e => setForm({ ...form, tutor_phone: e.target.value })} /></div>
                      <div><Label>Tutor email</Label><Input value={form.tutor_email} onChange={e => setForm({ ...form, tutor_email: e.target.value })} /></div>
                    </div>
                    <div><Label>Notas</Label><Textarea rows={2} value={form.notes} onChange={e => setForm({ ...form, notes: e.target.value.toUpperCase() })} /></div>
                  </CardContent>
                </Card>
                <div className="flex justify-end gap-3">
                  <Button type="button" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>
                  <Button type="submit" disabled={saving}><Save className="w-4 h-4 mr-1" />Guardar</Button>
                </div>
              </form>
            )}
          </TabsContent>

          {/* === ESTANCIAS / BAJAS Y REINGRESOS === */}
          <TabsContent value="estancias">
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-lg font-semibold flex items-center gap-2"><DoorOpen className="w-5 h-5" /> Bajas y reingresos</h3>
                  <p className="text-sm text-muted-foreground">Corrige las fechas de ingreso y baja; los cortes de estado de cuenta se recalculan.</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {currentBalance > 0 && canRegisterPayment && (
                    <Button variant="outline" onClick={() => openPaymentDialog()}>
                      <DollarSign className="w-4 h-4 mr-1" /> Registrar pago de adeudo
                    </Button>
                  )}
                  {canManageStays && isPatientActive && (
                    <Button variant="destructive" onClick={openBajaDialog}>
                      <DoorClosed className="w-4 h-4 mr-1" /> Registrar baja
                    </Button>
                  )}
                  {canForceReadmission && !isPatientActive && (
                    <Button onClick={openReadmissionDialog}>
                      <RotateCcw className="w-4 h-4 mr-1" /> Registrar reingreso
                    </Button>
                  )}
                </div>
              </div>

              <Card className="border-blue-200 bg-blue-50/50">
                <CardContent className="py-3">
                  <p className="text-sm font-medium text-blue-900">Cómo se calcula la cuenta</p>
                  <p className="text-xs text-blue-800 mt-1">
                    Mientras el paciente está de baja no se acumulan mensualidades ni gastos. El saldo pendiente
                    de las estancias anteriores se conserva y debe cubrirse antes de autorizar un reingreso.
                  </p>
                  <p className="text-xs text-blue-800 mt-1">
                    Mensualidad pactada: <strong>{fmt(monthlyFeeNum)}</strong>{" — "}
                    {isPatientActive ? "activa y acumulándose." : "pausada por la baja."}
                  </p>
                </CardContent>
              </Card>

              {staysError && (
                <Card className="border-red-300 bg-red-50">
                  <CardContent className="py-3 text-sm text-red-900">
                    <p className="font-semibold">No se pudo cargar el historial de estancias.</p>
                    <p className="text-xs mt-1">{staysError}</p>
                    <p className="text-xs mt-1">Verifica que la migración <code>20261201000001_create_patient_stays.sql</code> esté aplicada en Supabase.</p>
                  </CardContent>
                </Card>
              )}

              {stays.length === 0 && !staysError && (
                <Card>
                  <CardContent className="py-8 text-center text-sm text-muted-foreground">
                    Aún no hay estancias registradas para este paciente.
                  </CardContent>
                </Card>
              )}

              {staySummaries.map(({ stay, index, opening, charges, payments: paid, closing, isActive }) => (
                <Card key={stay.id} className={isActive ? "border-green-300" : ""}>
                  <CardHeader className="pb-2 flex flex-row items-start justify-between gap-2">
                    <div>
                      <CardTitle className="text-base flex items-center gap-2">
                        Estancia #{index}
                        <Badge variant={isActive ? "secondary" : "outline"} className={isActive ? "bg-green-100 text-green-800" : "bg-amber-100 text-amber-800"}>
                          {isActive ? "Activa" : "Baja"}
                        </Badge>
                      </CardTitle>
                      <CardDescription>
                        {format(parseISO(stay.admitted_at), "PP", { locale: es })}
                        {" — "}
                        {isActive ? "actualidad" : (stay.discharged_at ? format(parseISO(stay.discharged_at), "PP", { locale: es }) : "—")}
                      </CardDescription>
                    </div>
                    {canManageStays && (
                      <Button size="sm" variant="outline" onClick={() => openEditStayDialog(stay)}>
                        <Pencil className="w-3.5 h-3.5 mr-1" /> Editar fechas
                      </Button>
                    )}
                  </CardHeader>
                  <CardContent>
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                      <div>
                        <p className="text-xs text-muted-foreground">Saldo inicial</p>
                        <p className={`font-semibold ${opening > 0.005 ? "text-red-700" : opening < -0.005 ? "text-green-700" : ""}`}>{fmt(opening)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Cargos del periodo</p>
                        <p className="font-semibold text-amber-700">{fmt(charges)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Pagos del periodo</p>
                        <p className="font-semibold text-green-700">{fmt(paid)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-muted-foreground">Saldo al cierre</p>
                        <p className={`font-bold ${closing > 0.005 ? "text-red-700" : "text-green-700"}`}>{fmt(closing)}</p>
                      </div>
                    </div>
                    {(stay.discharge_reason || stay.notes) && (
                      <div className="mt-3 text-xs text-muted-foreground space-y-1">
                        {stay.discharge_reason && <p><span className="font-medium text-foreground">Motivo de baja:</span> {stay.discharge_reason}</p>}
                        {stay.notes && <p><span className="font-medium text-foreground">Notas:</span> {stay.notes}</p>}
                      </div>
                    )}
                  </CardContent>
                </Card>
              ))}

              {gapSummaries.map((gap, i) => (
                <Card key={`gap-${i}`} className="border-amber-300 bg-amber-50/40">
                  <CardHeader className="pb-2">
                    <CardTitle className="text-sm flex items-center gap-2 text-amber-900">
                      <AlertCircle className="w-4 h-4" /> Periodo sin estancia (baja)
                    </CardTitle>
                    <CardDescription>
                      {format(parseISO(gap.from), "PP", { locale: es })} — {format(parseISO(gap.to), "PP", { locale: es })}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="text-sm text-amber-900">
                    Hay movimientos registrados durante la baja: cargos {fmt(gap.charges)} y pagos {fmt(gap.payments)}.
                    Saldo del periodo: <strong>{fmt(gap.balance)}</strong>.
                  </CardContent>
                </Card>
              ))}

              {!isPatientActive && currentBalance > 0.005 && (
                <Card className="border-red-300 bg-red-50">
                  <CardContent className="py-3 text-sm text-red-900">
                    <p className="font-semibold">Adeudo pendiente: {fmt(currentBalance)}</p>
                    <p className="text-xs mt-1">
                      Este saldo no desaparece con la baja. Es requisito cubrirlo para autorizar el reingreso.
                    </p>
                  </CardContent>
                </Card>
              )}
            </div>
          </TabsContent>

          {/* === ESTADO DE CUENTA === */}
          <TabsContent value="estado-cuenta">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-3">
                <Select value={periodKey} onValueChange={v => setPeriodKey(v)}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Período" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="este-mes">Este mes</SelectItem>
                    <SelectItem value="mes-pasado">Mes pasado</SelectItem>
                    <SelectItem value="este-ano">Este año</SelectItem>
                    <SelectItem value="custom">Personalizado</SelectItem>
                  </SelectContent>
                </Select>
                {periodKey === "custom" && (
                  <div className="flex items-center gap-2">
                    <Input type="date" className="w-36" value={customStart} onChange={e => { setCustomStart(e.target.value); setPeriodStart(e.target.value); }} />
                    <span>—</span>
                    <Input type="date" className="w-36" value={customEnd} onChange={e => { setCustomEnd(e.target.value); setPeriodEnd(e.target.value); }} />
                  </div>
                )}
              </div>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => printStatement(buildStatementData())}>
                  <Download className="w-4 h-4 mr-1" /> Imprimir
                </Button>
                <Button variant="outline" size="sm" onClick={() => downloadStatementPDF(buildStatementData())}>
                  <FileText className="w-4 h-4 mr-1" /> PDF
                </Button>
              </div>
            </div>
            <Card className="mb-4">
              <CardContent className="py-3">
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Saldo anterior al periodo</p>
                    <p className={`font-bold ${previousBalance > 0.005 ? "text-red-700" : previousBalance < -0.005 ? "text-green-700" : ""}`}>{fmt(previousBalance)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Cargos del periodo</p>
                    <p className="font-semibold text-amber-700">{fmt(periodInvoices.reduce((s, i) => s + Number(i.amount), 0))}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Pagos del periodo</p>
                    <p className="font-semibold text-green-700">
                      {fmt(
                        periodPayments.reduce((s, p) => s + Number(p.amount), 0) +
                        periodIncomeEntries.reduce((s, e) => s + Number(e.amount), 0)
                      )}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Saldo total a la fecha</p>
                    <p className={`font-bold ${currentBalance > 0.005 ? "text-red-700" : "text-green-700"}`}>{fmt(currentBalance)}</p>
                  </div>
                </div>
                {previousBalance > 0.005 && (
                  <p className="text-xs text-amber-700 mt-2">
                    El saldo anterior corresponde a estancias previas y se incluye en el estado de cuenta y en el PDF.
                  </p>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <CreditCard className="w-4 h-4" /> Pagos registrados
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {periodPayments.length === 0 ? (
                  <CardContent className="text-center text-muted-foreground py-8">Sin pagos registrados en el período.</CardContent>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground text-xs">
                          <th className="text-left px-4 py-2 font-medium">Fecha</th>
                          <th className="text-left px-4 py-2 font-medium">Método</th>
                          <th className="text-left px-4 py-2 font-medium">Referencia</th>
                          <th className="text-right px-4 py-2 font-medium">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {periodPayments.map(p => (
                          <tr key={p.id} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="px-4 py-2">{format(new Date(p.paid_at), "PP", { locale: es })}</td>
                            <td className="px-4 py-2 capitalize">{p.method || "—"}</td>
                            <td className="px-4 py-2 font-mono text-xs">{p.reference || "—"}</td>
                            <td className="px-4 py-2 text-right font-mono font-medium">${Number(p.amount).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <FileText className="w-4 h-4" /> Gastos registrados
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {periodInvoices.length === 0 ? (
                  <CardContent className="text-center text-muted-foreground py-8">Sin gastos registrados en el período.</CardContent>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground text-xs">
                          <th className="text-left px-4 py-2 font-medium">Fecha</th>
                          <th className="text-left px-4 py-2 font-medium">Concepto</th>
                          <th className="text-left px-4 py-2 font-medium">Categoría</th>
                          <th className="text-right px-4 py-2 font-medium">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {periodInvoices.map(inv => (
                          <tr key={inv.id} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="px-4 py-2">{format(parseISO(inv.invoice_date), "PP", { locale: es })}</td>
                            <td className="px-4 py-2 text-xs">{inv.concept || "—"}</td>
                            <td className="px-4 py-2 text-xs text-muted-foreground">{inv.category || "—"}</td>
                            <td className="px-4 py-2 text-right font-mono font-medium">${Number(inv.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="text-sm flex items-center gap-2">
                  <Receipt className="w-4 h-4" /> Ingresos asignados
                </CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                {periodIncomeEntries.length === 0 ? (
                  <CardContent className="text-center text-muted-foreground py-8">Sin ingresos asignados en el período.</CardContent>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground text-xs">
                          <th className="text-left px-4 py-2 font-medium">Fecha</th>
                          <th className="text-left px-4 py-2 font-medium">Descripción</th>
                          <th className="text-left px-4 py-2 font-medium">Categoría</th>
                          <th className="text-right px-4 py-2 font-medium">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {periodIncomeEntries.map(e => (
                          <tr key={e.id} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="px-4 py-2">{format(parseISO(e.expense_date), "PP", { locale: es })}</td>
                            <td className="px-4 py-2 text-xs">{e.description || "—"}</td>
                            <td className="px-4 py-2 text-xs text-muted-foreground">{e.category || "—"}</td>
                            <td className="px-4 py-2 text-right font-mono font-medium text-green-700">${Number(e.amount).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          {/* === NOTA DE VENTA === */}
          <TabsContent value="nota-venta">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-lg font-semibold">Gastos extras del paciente</h3>
                  <p className="text-sm text-muted-foreground">Agrega consumos adicionales (enfermería, alimentación, servicios, etc.)</p>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => printStatement(buildStatementData())}>
                    <Download className="w-4 h-4 mr-1" /> Imprimir
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => downloadStatementPDF(buildStatementData())}>
                    <FileText className="w-4 h-4 mr-1" /> PDF
                  </Button>
                  {isPatientActive && (hasRole("admin") || hasRole("dueno") || hasRole("administrativo") || hasRole("asistente_admin")) && (
                    <Button onClick={() => { setEditingInvoice(null); setNewInvoiceOpen(true); }}><Plus className="w-4 h-4 mr-1" /> Agregar gasto</Button>
                  )}
                </div>
              </div>

              {!isPatientActive && (
                <Card className="border-amber-300 bg-amber-50">
                  <CardContent className="py-3 text-sm text-amber-900 flex items-center gap-2">
                    <PauseCircle className="w-4 h-4" />
                    Paciente dado de baja: no se acumulan nuevos gastos ni mensualidades. Registra el reingreso para continuar.
                  </CardContent>
                </Card>
              )}

              {/* Filtro de fecha */}
              <div className="flex items-center gap-3">
                <Select value={invoicePeriodKey} onValueChange={v => setInvoicePeriodKey(v)}>
                  <SelectTrigger className="w-44"><SelectValue placeholder="Período" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="este-mes">Este mes</SelectItem>
                    <SelectItem value="mes-pasado">Mes pasado</SelectItem>
                    <SelectItem value="este-ano">Este año</SelectItem>
                    <SelectItem value="custom">Personalizado</SelectItem>
                  </SelectContent>
                </Select>
                {invoicePeriodKey === "custom" && (
                  <div className="flex items-center gap-2">
                    <Input type="date" className="w-36" value={invoiceCustomStart} onChange={e => { setInvoiceCustomStart(e.target.value); setInvoiceStart(e.target.value); }} />
                    <span>—</span>
                    <Input type="date" className="w-36" value={invoiceCustomEnd} onChange={e => { setInvoiceCustomEnd(e.target.value); setInvoiceEnd(e.target.value); }} />
                  </div>
                )}
              </div>

              {/* Mensualidad sugerida */}
              {isPatientActive && patient?.monthly_fee && !newInvoiceOpen && (
                <Card className="border-teal-200 bg-teal-50/40">
                  <CardContent className="py-3 flex items-center justify-between">
                    <div>
                      <p className="text-xs text-muted-foreground">Mensualidad pactada</p>
                      <p className="text-lg font-bold text-teal-800">${Number(patient.monthly_fee).toLocaleString()}</p>
                    </div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="outline" className="border-teal-300 text-teal-800" onClick={() => {
                        setNewInvoiceOpen(true);
                        setInvForm({ concept: "MENSUALIDAD", amount: Number(patient.monthly_fee), invoice_date: format(new Date(), "yyyy-MM-dd"), category: "COLEGIATURA", quantity: 1, unit: "pieza", unit_price: Number(patient.monthly_fee) });
                      }}>
                        <Plus className="w-4 h-4 mr-1" /> Agregar a la nota
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => {
                        setInvForm({ concept: "", amount: 0, invoice_date: format(new Date(), "yyyy-MM-dd"), category: "", quantity: 1, unit: "pieza", unit_price: 0 });
                        setManualPrice(true);
                        setNewInvoiceOpen(true);
                      }}>
                        <Plus className="w-4 h-4 mr-1" /> Otro monto
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              {newInvoiceOpen && (
                <Card>
                  <CardHeader>
                    <CardTitle className="text-sm">{editingInvoice ? "Editar gasto" : "Nuevo gasto extra"}</CardTitle>
                    <CardDescription>
                      {!manualPrice ? "Selecciona un servicio del catálogo de precios" : "Ingresa el concepto manualmente"}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div>
                      <Label>Fecha del gasto</Label>
                      <Input type="date" value={invForm.invoice_date} onChange={e => setInvForm({ ...invForm, invoice_date: e.target.value })} />
                    </div>
                    {!manualPrice && servicePrices.length > 0 ? (
                      <div>
                        <Label>Servicio</Label>
                        <Select value={invForm.concept} onValueChange={v => {
                          const sp = servicePrices.find(p => p.id === v);
                          if (sp) setInvForm(prev => ({ ...prev, concept: sp.concept, unit_price: Number(sp.price), amount: Number(sp.price) * prev.quantity }));
                        }}>
                          <SelectTrigger><SelectValue placeholder="Seleccionar servicio..." /></SelectTrigger>
                          <SelectContent>
                            {servicePrices.map(p => (
                              <SelectItem key={p.id} value={p.id}>
                                {p.concept} — ${Number(p.price).toLocaleString()}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    ) : (
                      <>
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div><Label>Concepto</Label>
                          <Input value={invForm.concept} onChange={e => setInvForm({ ...invForm, concept: e.target.value })} placeholder="Ej: Terapia física, Pañales, etc." />
                        </div>
                        <div><Label>Categoría</Label>
                          <Input value={invForm.category} onChange={e => setInvForm({ ...invForm, category: e.target.value })} placeholder="Ej: Enfermería, Alimentación, etc." />
                        </div>
                      </div>
                      {invForm.category === "Medicamentos" && (
                        <div>
                          <Label>Seleccionar medicamento/insumo</Label>
                          <div className="relative">
                            <Input
                              value={medItemSearch}
                              onChange={e => setMedItemSearch(e.target.value)}
                              placeholder="Buscar medicamento..."
                              className="h-9"
                              list="patient-medical-items"
                            />
                            <datalist id="patient-medical-items">
                              {medicalItems.map(mi => (
                                <option key={mi.id} value={mi.name} />
                              ))}
                            </datalist>
                          </div>
                          <div className="flex flex-wrap gap-1.5 mt-2 max-h-32 overflow-y-auto">
                            {medicalItems
                              .filter(mi => medItemSearch && mi.name.toLowerCase().includes(medItemSearch.toLowerCase()))
                              .slice(0, 20)
                              .map(mi => (
                                <button
                                  key={mi.id}
                                  type="button"
                                  className="text-xs px-2 py-1 rounded border hover:bg-primary hover:text-primary-foreground transition-colors"
                                  onClick={() => {
                                    setInvForm(prev => ({ ...prev, concept: mi.name, unit_price: mi.unit_price, amount: mi.unit_price * prev.quantity }));
                                    setMedItemSearch("");
                                  }}
                                >
                                  {mi.name} — ${Number(mi.unit_price).toLocaleString("en-US", { minimumFractionDigits: 2 })}
                                </button>
                              ))}
                          </div>
                        </div>
                      )}
                      <div className="grid sm:grid-cols-2 gap-3">
                        <div><Label>Precio unitario $</Label>
                          <Input type="number" min="0" step="0.01" value={invForm.unit_price || ""} onChange={e => {
                            const up = parseFloat(e.target.value) || 0;
                            setInvForm({ ...invForm, unit_price: up, amount: up * invForm.quantity });
                          }} />
                        </div>
                        <div><Label>Cantidad</Label>
                          <Input type="number" min="1" step="1" value={invForm.quantity} onChange={e => {
                            const qty = parseInt(e.target.value) || 1;
                            setInvForm({ ...invForm, quantity: qty, amount: invForm.unit_price * qty });
                          }} />
                        </div>
                        <div><Label>Unidad</Label>
                          <Select value={invForm.unit} onValueChange={v => setInvForm({ ...invForm, unit: v })}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="pieza">Pieza</SelectItem>
                              <SelectItem value="tarro">Tarro</SelectItem>
                              <SelectItem value="caja">Caja</SelectItem>
                              <SelectItem value="personalizado">Personalizado</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>
                        <div><Label>Monto total $</Label><Input type="number" min="0" step="0.01" value={invForm.amount} onChange={e => setInvForm({ ...invForm, amount: parseFloat(e.target.value) || 0 })} /></div>
                      </div>
                      </>
                    )}
                    {!manualPrice && servicePrices.length > 0 && (
                      <p className="text-xs text-muted-foreground text-right">
                        <button type="button" onClick={() => setManualPrice(true)} className="underline">Ingresar manualmente</button>
                      </p>
                    )}
                    {manualPrice && servicePrices.length > 0 && (
                      <p className="text-xs text-muted-foreground text-right">
                        <button type="button" onClick={() => { setManualPrice(false); setInvForm({ concept: "", amount: 0, invoice_date: format(new Date(), "yyyy-MM-dd"), category: "", quantity: 1, unit: "pieza", unit_price: 0 }); }} className="underline">Usar catálogo de precios</button>
                      </p>
                    )}
                    <div className="flex justify-end gap-2">
                      <Button variant="outline" onClick={() => { setNewInvoiceOpen(false); setManualPrice(false); setEditingInvoice(null); }}>Cancelar</Button>
                      <Button onClick={editingInvoice ? handleEditInvoice : handleNewInvoice}>{editingInvoice ? "Guardar cambios" : "Registrar"}</Button>
                    </div>
                  </CardContent>
                </Card>
              )}

              <AlertDialog open={!!deleteConfirmId} onOpenChange={open => { if (!open) setDeleteConfirmId(null); }}>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Eliminar gasto</AlertDialogTitle>
                    <AlertDialogDescription>¿Estás seguro de que deseas eliminar este registro? Esta acción no se puede deshacer.</AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancelar</AlertDialogCancel>
                    <AlertDialogAction onClick={() => deleteConfirmId && handleDeleteInvoice(deleteConfirmId)} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Eliminar</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>

              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Gastos registrados</CardTitle>
                  <CardDescription>Total: ${periodInvoices.reduce((s, i) => s + Number(i.amount), 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</CardDescription>
                </CardHeader>
                <CardContent className="p-0">
                  {periodInvoices.length === 0 ? (
                    <CardContent className="text-center text-muted-foreground py-8">Sin gastos extras registrados.</CardContent>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b text-muted-foreground text-xs">
                            <th className="text-left px-4 py-2 font-medium">Fecha</th>
                            <th className="text-left px-4 py-2 font-medium">Concepto</th>
                            <th className="text-left px-4 py-2 font-medium">Categoría</th>
                            <th className="text-center px-4 py-2 font-medium">Cant.</th>
                            <th className="text-left px-4 py-2 font-medium">Unidad</th>
                            <th className="text-right px-4 py-2 font-medium">P. Unit.</th>
                            <th className="text-left px-4 py-2 font-medium">Estado</th>
                            <th className="text-center px-4 py-2 font-medium">Validación</th>
                            <th className="text-left px-4 py-2 font-medium">Registró</th>
                            <th className="text-right px-4 py-2 font-medium">Monto</th>
                            {(hasRole("admin") || hasRole("dueno") || hasRole("administrativo") || hasRole("asistente_admin")) && (
                              <th className="text-center px-4 py-2 font-medium">Acciones</th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {periodInvoices.map(inv => (
                            <tr key={inv.id} className="border-b last:border-0 hover:bg-muted/50">
                              <td className="px-4 py-2">{format(parseISO(inv.invoice_date), "PP", { locale: es })}</td>
                              <td className="px-4 py-2 text-xs">{inv.concept || "—"}</td>
                              <td className="px-4 py-2 text-xs text-muted-foreground">{inv.category || "—"}</td>
                              <td className="px-4 py-2 text-xs text-center">{inv.quantity || 1}</td>
                              <td className="px-4 py-2 text-xs text-muted-foreground">{inv.unit || "pieza"}</td>
                              <td className="px-4 py-2 text-xs text-right font-mono">{inv.unit_price ? `$${Number(inv.unit_price).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}</td>
                              <td className="px-4 py-2">
                                <Badge variant={inv.status === "verificada" ? "secondary" : inv.status === "erronea" ? "destructive" : "outline"}>
                                  {inv.status}
                                </Badge>
                              </td>
                              <td className="px-4 py-2 text-center">
                                {inv.verified_by ? (
                                  <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-medium">
                                    <Check className="w-3 h-3" /> Validado
                                  </span>
                                ) : inv.status === "pendiente" ? (
                                  <span className="text-xs text-muted-foreground">—</span>
                                ) : (
                                  <span className="text-xs text-muted-foreground">—</span>
                                )}
                              </td>
                              <td className="px-4 py-2 text-xs text-muted-foreground">{inv.created_by_name || "—"}</td>
                              <td className="px-4 py-2 text-right font-mono font-medium text-sm tabular-nums">${Number(inv.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                              {(hasRole("admin") || hasRole("dueno") || hasRole("administrativo") || hasRole("asistente_admin")) && (
                                <td className="px-4 py-2 text-center">
                                  <div className="flex items-center justify-center gap-1">
                                    <button onClick={() => {
                                      setEditingInvoice(inv);
                                      setInvForm({ concept: inv.concept || "", amount: inv.amount, invoice_date: inv.invoice_date, category: inv.category || "", quantity: inv.quantity || 1, unit: inv.unit || "pieza", unit_price: inv.unit_price || 0 });
                                      setNewInvoiceOpen(true);
                                    }} className="p-1 rounded hover:bg-muted" title="Editar">
                                      <Pencil className="w-4 h-4 text-muted-foreground" />
                                    </button>
                                    <button onClick={() => setDeleteConfirmId(inv.id)} className="p-1 rounded hover:bg-destructive/10" title="Eliminar">
                                      <Trash2 className="w-4 h-4 text-destructive" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>
          </TabsContent>

          {/* === HISTORIAL === */}
          <TabsContent value="historial">
            <Card>
              <CardHeader>
                <CardTitle className="text-base flex items-center gap-2">
                  <History className="w-5 h-5" /> Historial de notas y gastos
                </CardTitle>
                <CardDescription>Todos los registros asociados al paciente</CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                  {invoices.length === 0 ? (
                  <CardContent className="text-center text-muted-foreground py-8">Sin historial disponible.</CardContent>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="border-b text-muted-foreground text-xs">
                          <th className="text-left px-4 py-2 font-medium">Fecha</th>
                          <th className="text-left px-4 py-2 font-medium">Tipo</th>
                          <th className="text-left px-4 py-2 font-medium">Concepto</th>
                          <th className="text-left px-4 py-2 font-medium">Estado</th>
                          <th className="text-center px-4 py-2 font-medium">Validación</th>
                          <th className="text-right px-4 py-2 font-medium">Monto</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoices.map(inv => (
                          <tr key={inv.id} className="border-b last:border-0 hover:bg-muted/50">
                            <td className="px-4 py-2">{format(parseISO(inv.invoice_date), "PP", { locale: es })}</td>
                            <td className="px-4 py-2">Gasto extra</td>
                            <td className="px-4 py-2 text-xs">{inv.concept || "—"}</td>
                            <td className="px-4 py-2">
                              <Badge variant={inv.status === "verificada" ? "secondary" : inv.status === "erronea" ? "destructive" : "outline"}>
                                {inv.status}
                              </Badge>
                            </td>
                            <td className="px-4 py-2 text-center">
                              {inv.verified_by ? (
                                <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-medium">
                                  <Check className="w-3 h-3" /> Validado
                                </span>
                              ) : (
                                <span className="text-xs text-muted-foreground">—</span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right font-mono font-medium text-sm tabular-nums">${Number(inv.amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      {/* === DIALOG: BAJA / REINGRESO / EDITAR ESTANCIA === */}
      <Dialog open={stayDialogOpen} onOpenChange={setStayDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {stayMode === "baja" ? "Registrar baja del paciente" : stayMode === "reingreso" ? "Registrar reingreso" : "Editar estancia"}
            </DialogTitle>
            <DialogDescription>
              {stayMode === "baja"
                ? "La baja detiene la acumulación de mensualidades y gastos. El saldo pendiente se conserva y deberá cubrirse antes de un reingreso."
                : stayMode === "reingreso"
                  ? "Al registrar el reingreso la estancia vuelve a estar activa y se reactivan las cuotas pausadas por la baja."
                  : "Corrige las fechas de la estancia. Los cortes de estado de cuenta se recalculan automáticamente."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {(stayMode === "reingreso" || stayMode === "editar") && (
              <div className="space-y-2">
                <Label>Fecha de ingreso *</Label>
                <Input type="date" value={stayForm.admitted_at} onChange={e => setStayForm({ ...stayForm, admitted_at: e.target.value })} />
              </div>
            )}
            {stayMode === "baja" && (
              <div className="space-y-2">
                <Label>Fecha de ingreso (referencia)</Label>
                <Input type="date" value={stayForm.admitted_at} disabled />
              </div>
            )}
            {stayMode !== "reingreso" && (
              <div className="space-y-2">
                <Label>Fecha de baja {stayMode === "editar" ? "(vacía = estancia activa)" : "*"}</Label>
                <Input type="date" value={stayForm.discharged_at} onChange={e => setStayForm({ ...stayForm, discharged_at: e.target.value })} />
              </div>
            )}

            {stayMode === "reingreso" && (
              <div className={`rounded-lg border p-3 text-sm ${readmissionBalance > 0.005 ? "border-red-300 bg-red-50 text-red-900" : "border-green-300 bg-green-50 text-green-900"}`}>
                <p className="font-semibold">Adeudo al reingreso: {fmt(readmissionBalance)}</p>
                <p className="text-xs mt-1">
                  {readmissionBalance > 0.005
                    ? "El paciente tiene un saldo pendiente de estancias anteriores. Debe cubrirlo antes del reingreso."
                    : "El paciente no tiene adeudo pendiente al día del reingreso."}
                </p>
                {readmissionBalance > 0.005 && canForceReadmission && (
                  <label className="flex items-start gap-2 mt-2 text-xs cursor-pointer">
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={overrideBalance}
                      onChange={e => setOverrideBalance(e.target.checked)}
                    />
                    <span>Autorizar el reingreso con adeudo pendiente (queda registrado en las notas).</span>
                  </label>
                )}
              </div>
            )}

            <div className="space-y-2">
              <Label>Motivo de baja</Label>
              <Input
                value={stayForm.discharge_reason}
                onChange={e => setStayForm({ ...stayForm, discharge_reason: e.target.value })}
                placeholder="Alta médica, decisión familiar, administrativa..."
              />
            </div>
            <div className="space-y-2">
              <Label>Notas</Label>
              <Textarea rows={3} value={stayForm.notes} onChange={e => setStayForm({ ...stayForm, notes: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setStayDialogOpen(false)}>Cancelar</Button>
            <Button onClick={handleSaveStay} disabled={savingStay}>
              {savingStay ? "Guardando..." : stayMode === "baja" ? "Registrar baja" : stayMode === "reingreso" ? "Registrar reingreso" : "Guardar cambios"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* === DIALOG: PAGO DE ADEUDO === */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Registrar pago de adeudo</DialogTitle>
            <DialogDescription>
              Se registrará como ingreso del paciente y se reflejará en su estado de cuenta y en el corte de estancias.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Monto *</Label>
              <Input type="number" min="0" step="0.01" value={payForm.amount || ""} onChange={e => setPayForm({ ...payForm, amount: parseFloat(e.target.value) || 0 })} />
            </div>
            <div className="space-y-2">
              <Label>Fecha</Label>
              <Input type="date" value={payForm.paid_at} onChange={e => setPayForm({ ...payForm, paid_at: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Método</Label>
              <Select value={payForm.method} onValueChange={v => setPayForm({ ...payForm, method: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="efectivo">Efectivo</SelectItem>
                  <SelectItem value="transferencia">Transferencia</SelectItem>
                  <SelectItem value="tarjeta">Tarjeta</SelectItem>
                  <SelectItem value="cheque">Cheque</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Referencia</Label>
              <Input value={payForm.reference} onChange={e => setPayForm({ ...payForm, reference: e.target.value })} />
            </div>
            <div className="space-y-2">
              <Label>Notas</Label>
              <Textarea rows={2} value={payForm.notes} onChange={e => setPayForm({ ...payForm, notes: e.target.value })} />
            </div>
            <p className="text-xs text-muted-foreground">
              Saldo actual: <strong>{fmt(currentBalance)}</strong>. Después del pago: <strong>{fmt(currentBalance - (payForm.amount || 0))}</strong>.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPayOpen(false)}>Cancelar</Button>
            <Button onClick={handleRegisterPayment} disabled={paying}>{paying ? "Registrando..." : "Registrar pago"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PinPrompt
        open={pinOpen}
        onOpenChange={setPinOpen}
        title="Editar paciente"
        description="Ingresa tu PIN de seguridad para editar los datos del paciente."
        onConfirm={async () => { setEditing(true); }}
      />
    </div>
  );
}
