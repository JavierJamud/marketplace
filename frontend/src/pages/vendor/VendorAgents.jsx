import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, MessageCircle, Mail, FileSearch, UserRound, Camera, IdCard, Video, Hash, Wallet } from "lucide-react";
import toast from "../../lib/toast.jsx";
import { api } from "../../lib/api.js";
import { Button } from "../../components/ui/Button.jsx";
import { Input } from "../../components/ui/Input.jsx";
import { Select } from "../../components/ui/Select.jsx";
import { Chip, ChipRow } from "../../components/ui/Chip.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { EmptyHelp } from "../../components/ui/EmptyHelp.jsx";
import ToggleSwitch from "../../components/admin/ToggleSwitch.jsx";
import { PrivateDocument } from "../../components/PrivateDocument.jsx";
import { AgentChatLogs } from "../../components/AgentChatLogs.jsx";
import { AgentOrderList } from "../../components/AgentOrderList.jsx";
import { currencyCodesFor, currencyLabel } from "../../lib/catalog.js";

// Agentes de ventas de la tienda (solo el dueño): quién pidió trabajar con ella, su verificación de identidad, y cuánto, en qué
// moneda y con qué método se le paga a cada uno. La tienda paga lo suyo y decide cuánto gana cada agente: no hay mínimo ni máximo.
const KEY = ["vendor-agent-program"];
const PAYOUTS_KEY = ["vendor-agent-payouts"];
const DOC_TYPES = { NATIONAL_ID: "Carné de identidad", PASSPORT: "Pasaporte", INTERNATIONAL_ID: "Documento de identidad" };
const METHODS = ["Zelle", "Efectivo", "Transferencia", "Tarjeta"];

function wa(phone, text) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}

function TermsForm({ initial, permissions, busy, submitLabel, onSubmit, onCancel }) {
  const [canCreate, setCanCreate] = useState(!!permissions?.canCreateOrders);
  const [canManage, setCanManage] = useState(!!permissions?.canManageOrders);
  const [type, setType] = useState(initial?.type ?? "PERCENT");
  const [value, setValue] = useState(initial?.value != null ? String(initial.value) : "");
  const [currency, setCurrency] = useState(initial?.currency ?? currencyCodesFor(null)[0] ?? "USD");
  const [method, setMethod] = useState(initial?.payoutMethod ?? "");
  const [payoutNote, setPayoutNote] = useState(initial?.payoutNote ?? "");
  const [note, setNote] = useState("");
  const n = Number(String(value).replace(",", "."));
  const valid = Number.isFinite(n) && n > 0 && !(type === "PERCENT" && n > 100) && method.trim().length >= 2 && !!currency;

  return (
    <form
      className="mt-3 space-y-3 border-t border-surface-container-high pt-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid) return;
        onSubmit({ permissions: { canCreateOrders: canCreate, canManageOrders: canManage }, terms: { commissionType: type, commissionValue: n, commissionCurrency: currency, payoutMethod: method.trim(), payoutNote: payoutNote.trim() || undefined }, note: note.trim() || undefined });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Cómo gana" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="PERCENT">Porcentaje de cada venta</option>
          <option value="FIXED">Monto fijo por venta</option>
        </Select>
        <Input
          label={type === "PERCENT" ? "Porcentaje (%)" : "Monto por venta"}
          required
          inputMode="decimal"
          maxLength={8}
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/[^0-9.,]/g, ""))}
          error={type === "PERCENT" && n > 100 ? "No puede pasar de 100." : undefined}
        />
        <Select label="Moneda en que le pagas" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {currencyCodesFor(initial?.currency).map((c) => (
            <option key={c} value={c}>{currencyLabel(c)}</option>
          ))}
        </Select>
        <div>
          <Input label="Método de pago" required list="agent-methods" maxLength={60} value={method} onChange={(e) => setMethod(e.target.value)} placeholder="Ej.: Zelle, efectivo" />
          <datalist id="agent-methods">{METHODS.map((m) => <option key={m} value={m} />)}</datalist>
        </div>
      </div>
      <Input label="Indicación para cobrar (opcional)" maxLength={300} value={payoutNote} onChange={(e) => setPayoutNote(e.target.value)} placeholder="Ej.: me escribes y coordinamos la entrega" />
      <div className="space-y-0.5 rounded-xl border border-surface-container-high px-3 py-1">
        <div className="flex items-center justify-between gap-3"><span className="text-[13px] text-on-surface">Puede crear pedidos en mi tienda</span><ToggleSwitch isActive={canCreate} label="Puede crear pedidos" onToggle={() => setCanCreate((v) => !v)} /></div>
        <div className="flex items-center justify-between gap-3"><span className="text-[13px] text-on-surface">Puede recibir y aprobar los pedidos de su código</span><ToggleSwitch isActive={canManage} label="Puede aprobar pedidos" onToggle={() => setCanManage((v) => !v)} /></div>
      </div>
      <Input label="Mensaje para el agente (opcional)" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      <p className="text-[12px] leading-[17px] text-outline">
        {type === "PERCENT" ? "Gana ese porcentaje del precio de cada unidad vendida con su código (4 % de un producto de 25 USD son 1 USD por unidad). Tú decides el porcentaje; puede ser distinto para cada agente." : "Gana ese monto por cada pedido hecho con su código."} Cada sábado te pide lo acumulado y tú le pagas con el método que elijas.
      </p>
      <div className="flex items-center justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>Cancelar</Button>
        <Button type="submit" size="sm" disabled={!valid || busy}>{busy ? "Guardando..." : submitLabel}</Button>
      </div>
    </form>
  );
}

const money = (n, c) => `${Number(n).toLocaleString("es-CU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${c}`;

// Bono o corrección del saldo de un agente (+ o -), siempre con una nota. Queda disponible al instante.
function AdjustForm({ membershipId, onDone }) {
  const queryClient = useQueryClient();
  const [currency, setCurrency] = useState(currencyCodesFor(null)[0] ?? "USD");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const n = Number(String(amount).replace(",", "."));
  const valid = Number.isFinite(n) && n !== 0 && note.trim().length >= 3;
  const save = useMutation({
    mutationFn: async () => (await api.post(`/sales-agents/vendor/requests/${membershipId}/adjust`, { currency, amount: n, note: note.trim() })).data,
    onSuccess: () => {
      toast.success("Saldo ajustado.");
      queryClient.invalidateQueries({ queryKey: KEY });
      onDone();
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo ajustar."),
  });
  return (
    <form className="mt-3 space-y-3 border-t border-surface-container-high pt-3" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate(); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Select label="Moneda" value={currency} onChange={(e) => setCurrency(e.target.value)}>
          {currencyCodesFor(null).map((c) => <option key={c} value={c}>{currencyLabel(c)}</option>)}
        </Select>
        <Input label="Monto (usa - para quitar)" inputMode="decimal" maxLength={12} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.,-]/g, ""))} />
      </div>
      <Input label="Motivo" required maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: bono por buen mes" />
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancelar</Button>
        <Button type="submit" size="sm" disabled={!valid || save.isPending}>{save.isPending ? "Guardando..." : "Guardar ajuste"}</Button>
      </div>
    </form>
  );
}

// Pedidos de pago de los agentes: los sábados cada agente le pide a la tienda lo que ganó con ella. Se paga con el método acordado y
// se marca aquí; el agente recibe un correo.
function PayoutsTab() {
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState(null);
  const [reason, setReason] = useState("");
  const { data, isLoading } = useQuery({ queryKey: PAYOUTS_KEY, queryFn: async () => (await api.get("/sales-agents/vendor/payouts")).data });
  const resolve = useMutation({
    mutationFn: async ({ id, body }) => (await api.post(`/sales-agents/vendor/payouts/${id}/resolve`, body)).data,
    onSuccess: (_r, v) => {
      toast.success(v.body.action === "pay" ? "Marcado como pagado. Le avisamos al agente." : "Pedido rechazado.");
      setRejecting(null);
      setReason("");
      queryClient.invalidateQueries({ queryKey: PAYOUTS_KEY });
      queryClient.invalidateQueries({ queryKey: ["vendor-agent-orders"] });
      queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });
  const rows = data?.requests ?? [];
  if (isLoading) return <ListSkeleton rows={3} />;
  if (!rows.length) return <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">Ningún agente ha pedido su pago todavía. Se piden los sábados.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => {
        const chat = wa(r.agent.phone, `Hola ${r.agent.fullName.split(" ")[0]}, te escribo sobre tu pedido de pago de ${money(r.amount, r.currency)}.`);
        return (
          <li key={r.id} className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-container text-on-surface-variant"><Wallet className="h-5 w-5" aria-hidden="true" /></div>
              <div className="min-w-0 flex-1">
                <p className="text-[14.5px] font-bold text-on-surface">{money(r.amount, r.currency)} <span className="font-semibold text-on-surface-variant">· {r.agent.fullName}</span></p>
                <p className="mt-0.5 text-[12px] text-outline">
                  {new Date(r.createdAt).toLocaleDateString("es-CU")} · {r.agent.code}
                  {r.payoutMethod ? ` · Se paga por ${r.payoutMethod}` : ""}
                  {r.status !== "PENDING" ? ` · ${{ PAID: "Pagado", REJECTED: "Rechazado", CANCELLED: "Retirado por el agente" }[r.status]}` : ""}
                </p>
                {r.payoutNote && <p className="mt-0.5 text-[12px] text-outline">{r.payoutNote}</p>}
                {r.status === "REJECTED" && r.note && <p className="mt-0.5 text-[12px] text-outline">Motivo: {r.note}</p>}
              </div>
            </div>
            {r.status === "PENDING" && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {chat && (
                  <a href={chat} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded border border-outline px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
                    <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
                  </a>
                )}
                <Button size="sm" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: r.id, body: { action: "pay" } })}>Marcar como pagado</Button>
                <Button size="sm" variant="outline" onClick={() => setRejecting(rejecting === r.id ? null : r.id)}>Rechazar</Button>
              </div>
            )}
            {rejecting === r.id && (
              <form className="mt-3 space-y-2 border-t border-surface-container-high pt-3" onSubmit={(e) => { e.preventDefault(); if (reason.trim()) resolve.mutate({ id: r.id, body: { action: "reject", note: reason.trim() } }); }}>
                <Input label="Motivo (se lo enviamos)" required maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setRejecting(null)}>Cancelar</Button>
                  <Button type="submit" size="sm" variant="danger" disabled={!reason.trim() || resolve.isPending}>Rechazar pedido</Button>
                </div>
              </form>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Documents({ agent }) {
  const base = `/sales-agents/${agent.id}/file`;
  return (
    <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      <PrivateDocument label="Selfie" Icon={Camera} available={agent.hasFiles.selfie} endpoint={`${base}/selfie`} />
      <PrivateDocument label="Documento (frente)" Icon={IdCard} available={agent.hasFiles.idFront} endpoint={`${base}/idFront`} />
      {agent.hasFiles.idBack && <PrivateDocument label="Documento (reverso)" Icon={IdCard} available endpoint={`${base}/idBack`} />}
      {agent.hasFiles.video && <PrivateDocument label="Video" Icon={Video} available kind="video" endpoint={`${base}/video`} />}
    </div>
  );
}

function AgentCard({ req, onResolve, busy }) {
  const [mode, setMode] = useState(null); // "approve" | "update" | "reject"
  const [docs, setDocs] = useState(false);
  const [orders, setOrders] = useState(false);
  const [reason, setReason] = useState("");
  const a = req.agent;
  const chat = wa(a.phone, `Hola ${a.fullName.split(" ")[0]}, te escribo de la tienda sobre tu solicitud como agente de ventas.`);
  const done = (body) => onResolve(req.id, body, () => setMode(null));

  return (
    <li className="rounded-xl border border-surface-container-high bg-surface-container-lowest p-3.5">
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-surface-container text-on-surface-variant">
          <UserRound className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[14.5px] font-bold text-on-surface">{a.fullName}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-outline">
            <span className="inline-flex items-center gap-1"><Hash className="h-3 w-3" aria-hidden="true" />{a.code}</span>
            <span>{DOC_TYPES[a.idDocumentType] ?? "Documento"} {a.idNumber}</span>
            <span>{new Date(req.createdAt).toLocaleDateString("es-CU")}</span>
          </p>
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {chat && (
            <a href={chat} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1.5 rounded border border-outline px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
              <MessageCircle className="h-4 w-4" aria-hidden="true" /> WhatsApp
            </a>
          )}
          <a href={`mailto:${a.email}`} className="inline-flex min-h-9 items-center gap-1.5 rounded border border-outline px-3 text-[12.5px] font-semibold text-on-surface hover:bg-surface-container">
          <Mail className="h-4 w-4" aria-hidden="true" /> Correo
        </a>
      </div>

      {req.dataConsentAt && <p className="mt-2 text-[12px] text-outline">Aceptó compartir sus datos contigo el {new Date(req.dataConsentAt).toLocaleDateString("es")}.</p>}
      {req.message && <p className="mt-2.5 rounded-lg bg-surface-container px-3 py-2 text-[13px] leading-[19px] text-on-surface-variant">“{req.message}”</p>}
      {req.terms?.text && (
        <p className="mt-2.5 flex items-start gap-1.5 text-[13px] text-on-surface-variant">
          <BadgeCheck className="mt-0.5 h-4 w-4 flex-shrink-0 text-verified" aria-hidden="true" />
          <span><strong className="text-on-surface">Gana:</strong> {req.terms.text}{req.terms.payoutNote ? ` · ${req.terms.payoutNote}` : ""}</span>
        </p>
      )}
      {req.balances?.length > 0 && (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] text-on-surface-variant">
          <Wallet className="mt-0.5 h-4 w-4 flex-shrink-0 text-tertiary-accent" aria-hidden="true" />
          <span><strong className="text-on-surface">Le debes:</strong> {req.balances.filter((b) => b.total > 0).map((b) => money(b.total, b.currency)).join(" + ") || "nada por ahora"}{req.balances.some((b) => b.processing > 0) ? " (parte en proceso)" : ""}</span>
        </p>
      )}
      {req.reviewNote && <p className="mt-2 text-[12.5px] text-outline">Tu mensaje: {req.reviewNote}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <Button size="sm" variant="outline" onClick={() => setDocs((v) => !v)}>
          <FileSearch className="h-4 w-4" aria-hidden="true" /> {docs ? "Ocultar verificación" : "Ver verificación"}
        </Button>
        {(req.status === "PENDING" || req.status === "REJECTED") && mode !== "approve" && <Button size="sm" onClick={() => setMode("approve")}>Aprobar</Button>}
        {req.status === "PENDING" && mode !== "reject" && <Button size="sm" variant="outline" onClick={() => setMode("reject")}>Rechazar</Button>}
        {(req.status === "APPROVED" || req.status === "PAUSED") && mode !== "update" && <Button size="sm" variant="outline" onClick={() => setMode("update")}>Cambiar condiciones</Button>}
        {(req.status === "APPROVED" || req.status === "PAUSED") && <Button size="sm" variant="outline" onClick={() => setOrders((v) => !v)}>{orders ? "Ocultar pedidos" : "Ver pedidos"}</Button>}
        {(req.status === "APPROVED" || req.status === "PAUSED") && mode !== "adjust" && <Button size="sm" variant="outline" onClick={() => setMode("adjust")}>Ajustar saldo</Button>}
        {req.status === "APPROVED" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => done({ action: "pause" })}>Pausar</Button>}
        {req.status === "PAUSED" && <Button size="sm" disabled={busy} onClick={() => done({ action: "resume" })}>Reactivar</Button>}
      </div>

      {docs && <Documents agent={a} />}
      {orders && <AgentOrderList url={`/sales-agents/vendor/requests/${req.id}/commissions`} queryKey={["vendor-agent-orders", req.id]} />}
      {(mode === "approve" || mode === "update") && (
        <TermsForm
          initial={req.terms}
          permissions={req.permissions}
          busy={busy}
          submitLabel={mode === "approve" ? "Aprobar agente" : "Guardar cambios"}
          onCancel={() => setMode(null)}
          onSubmit={(body) => done({ action: mode, ...body })}
        />
      )}
      {mode === "adjust" && <AdjustForm membershipId={req.id} onDone={() => setMode(null)} />}
      {mode === "reject" && (
        <form className="mt-3 space-y-2 border-t border-surface-container-high pt-3" onSubmit={(e) => { e.preventDefault(); done({ action: "reject", note: reason.trim() || undefined }); }}>
          <Input label="Motivo (opcional, se lo enviamos)" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setMode(null)}>Cancelar</Button>
            <Button type="submit" size="sm" variant="danger" disabled={busy}>Rechazar</Button>
          </div>
        </form>
      )}
    </li>
  );
}

export default function VendorAgents() {
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "chat" ? "CHAT" : params.get("tab") === "pagos" ? "PAYOUTS" : params.get("tab") === "activos" ? "ACTIVE" : params.get("tab") === "rechazadas" ? "REJECTED" : "PENDING";
  const setTab = (id) => setParams(id === "PENDING" ? {} : { tab: { CHAT: "chat", PAYOUTS: "pagos", ACTIVE: "activos", REJECTED: "rechazadas" }[id] }, { replace: true });
  const payouts = useQuery({ queryKey: PAYOUTS_KEY, queryFn: async () => (await api.get("/sales-agents/vendor/payouts")).data });
  const { data, isLoading, isError } = useQuery({ queryKey: KEY, queryFn: async () => (await api.get("/sales-agents/vendor/program")).data });

  const toggle = useMutation({
    mutationFn: async (acceptsAgents) => (await api.patch("/sales-agents/vendor/program", { acceptsAgents })).data,
    onSuccess: (r) => {
      queryClient.invalidateQueries({ queryKey: KEY });
      toast.success(r.acceptsAgents ? "Tu tienda recibe solicitudes de agentes." : "Cerraste las solicitudes de agentes.");
    },
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });
  const resolve = useMutation({
    mutationFn: async ({ id, body }) => (await api.post(`/sales-agents/vendor/requests/${id}/resolve`, body)).data,
    onError: (err) => toast.error(err.response?.data?.error ?? "No se pudo guardar."),
  });
  function onResolve(id, body, close) {
    resolve.mutate({ id, body }, {
      onSuccess: () => {
        toast.success({ approve: "Agente aprobado. Le avisamos por correo.", update: "Condiciones guardadas.", reject: "Solicitud rechazada.", pause: "Agente en pausa.", resume: "Agente reactivado." }[body.action]);
        queryClient.invalidateQueries({ queryKey: KEY });
        close?.();
      },
    });
  }

  const all = data?.requests ?? [];
  const groups = {
    PENDING: all.filter((r) => r.status === "PENDING"),
    ACTIVE: all.filter((r) => r.status === "APPROVED" || r.status === "PAUSED"),
    REJECTED: all.filter((r) => r.status === "REJECTED"),
  };
  const shown = groups[tab] ?? [];

  return (
    <div className="max-w-[820px] space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-[22px] font-extrabold tracking-tight text-on-surface">Agentes de ventas</h1>
          <p className="mt-0.5 text-[13.5px] text-on-surface-variant">Personas que venden tus productos con su código. Tú decides quién trabaja contigo, cuánto gana y cómo le pagas.</p>
        </div>
        <ToggleSwitch isActive={data?.acceptsAgents !== false} label="Recibir solicitudes de agentes" disabled={isLoading || isError || toggle.isPending} onToggle={() => toggle.mutate(!(data?.acceptsAgents !== false))} />
      </div>
      {data && data.acceptsAgents === false && (
        <p role="status" className="rounded-xl bg-surface-container p-3 text-[12.5px] text-on-surface-variant">Está apagado: tu tienda no muestra el botón “Ser agente” y no llegan solicitudes nuevas. Tus agentes actuales siguen igual.</p>
      )}

      <ChipRow label="Agentes">
        <Chip active={tab === "PENDING"} count={groups.PENDING.length} onClick={() => setTab("PENDING")}>Solicitudes</Chip>
        <Chip active={tab === "ACTIVE"} count={groups.ACTIVE.length} onClick={() => setTab("ACTIVE")}>Mis agentes</Chip>
        <Chip active={tab === "PAYOUTS"} count={payouts.data?.pending ?? 0} onClick={() => setTab("PAYOUTS")}>Pagos</Chip>
        <Chip active={tab === "CHAT"} onClick={() => setTab("CHAT")}>Chat IA</Chip>
        <Chip active={tab === "REJECTED"} count={groups.REJECTED.length} onClick={() => setTab("REJECTED")}>Rechazadas</Chip>
      </ChipRow>

      {tab === "CHAT" ? (
        <div>
          <p className="mb-2 text-[12.5px] text-on-surface-variant">Lo que tus agentes le preguntan al asistente de IA y lo que responde. Sirve para mejorar el servicio y entrenar a la IA. Los agentes saben que las tiendas con las que trabajan pueden verlo.</p>
          <AgentChatLogs base="/sales-agents/vendor/assistant-logs" />
        </div>
      ) : tab === "PAYOUTS" ? (
        <PayoutsTab />
      ) : isLoading ? (
        <ListSkeleton rows={3} />
      ) : isError ? (
        <p className="text-[13px] text-error">No se pudo cargar. Recarga la página.</p>
      ) : shown.length === 0 ? (
        <div className="space-y-3">
          <p className="rounded-xl border border-dashed border-surface-container-high p-6 text-center text-[13.5px] text-on-surface-variant">
            {tab === "PENDING" ? "No hay solicitudes por ahora." : tab === "ACTIVE" ? "Todavía no trabajas con agentes." : "No has rechazado a nadie."}
          </p>
          {tab !== "REJECTED" && (
            <EmptyHelp title="¿Cómo funciona?">
              Cuando alguien pida ser agente de tu tienda lo verás aquí y te avisamos por correo y WhatsApp. Revisas su verificación, fijas cuánto gana (un porcentaje o un monto por venta), en qué moneda y con qué método le pagas, y esa persona podrá compartir tus productos con su código. Cada sábado puede pedirte lo que ha ganado con tu tienda.
            </EmptyHelp>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {shown.map((r) => <AgentCard key={r.id} req={r} busy={resolve.isPending} onResolve={onResolve} />)}
        </ul>
      )}
    </div>
  );
}
