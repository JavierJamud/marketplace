import { useState } from "react";
import { EmptyHelp } from "../../components/ui/EmptyHelp.jsx";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ReceiptText } from "lucide-react";
import { api } from "../../lib/api.js";
import { IconCircle } from "../../components/dashboard/DashboardCard.jsx";
import { Button } from "../../components/ui/Button.jsx";
import { Chip, ChipRow } from "../../components/ui/Chip.jsx";
import { SearchBox } from "../../components/ui/SearchBox.jsx";
import { EmptyState } from "../../components/ui/EmptyState.jsx";
import { ListSkeleton } from "../../components/ui/Skeleton.jsx";
import { Modal } from "../../components/vendor/invoices/Modal.jsx";
import { InvoiceDetail } from "../../components/vendor/invoices/InvoiceDetail.jsx";
import { InvoiceSettingsForm } from "../../components/vendor/invoices/InvoiceSettingsForm.jsx";
import { useDebouncedSearch } from "../../lib/useListParams.js";
import { FRESH, INVOICES_KEY, INVOICE_SETTINGS_KEY, dayLabel, totalsLabel } from "../../lib/invoices.js";

// Panel de la tienda > Facturas: las emitidas, las suspendidas y los datos con la firma.
export default function VendorInvoices() {
  const { vendor } = useOutletContext();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const view = ["suspendidas", "datos"].includes(params.get("vista")) ? params.get("vista") : "activas";
  const openId = params.get("ver");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [search, setSearch] = useDebouncedSearch(q, (value) => {
    setQ(value);
    setPage(1);
  });

  const settings = useQuery({ queryKey: INVOICE_SETTINGS_KEY, queryFn: async () => (await api.get("/vendor-invoices/settings")).data, ...FRESH });
  const status = view === "suspendidas" ? "suspended" : "active";
  const list = useQuery({
    queryKey: [...INVOICES_KEY, status, q, page],
    queryFn: async () => (await api.get("/vendor-invoices", { params: { status, q: q || undefined, page } })).data,
    enabled: view !== "datos",
    placeholderData: (previous) => previous,
    ...FRESH,
  });
  const detail = useQuery({ queryKey: [...INVOICES_KEY, "one", openId], queryFn: async () => (await api.get(`/vendor-invoices/${openId}`)).data.invoice, enabled: !!openId, ...FRESH });

  const show = (next) => {
    const out = new URLSearchParams();
    if (next !== "activas") out.set("vista", next);
    setParams(out, { replace: true });
    setPage(1);
  };
  const open = (id) => {
    const out = new URLSearchParams(params);
    if (id) out.set("ver", id);
    else out.delete("ver");
    setParams(out, { replace: true });
  };

  const permissions = settings.data?.permissions;
  const invoices = list.data?.invoices ?? [];

  return (
    <div className="max-w-[980px]">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <IconCircle icon={ReceiptText} tone="teal" />
          <h1 className="font-display text-[22px] font-extrabold leading-tight tracking-tight text-on-surface sm:text-[26px]">Facturas</h1>
        </div>
      </div>

      <ChipRow className="mb-4">
        <Chip active={view === "activas"} onClick={() => show("activas")}>Emitidas</Chip>
        <Chip active={view === "suspendidas"} count={list.data?.suspended || undefined} onClick={() => show("suspendidas")}>Suspendidas</Chip>
        <Chip active={view === "datos"} onClick={() => show("datos")}>Datos y firma</Chip>
      </ChipRow>

      {view === "datos" ? (
        settings.data ? <InvoiceSettingsForm data={settings.data} /> : settings.isError ? <p role="alert" className="text-body-md text-error">No se pudieron cargar los datos.</p> : <ListSkeleton />
      ) : (
        <>
          <SearchBox className="mb-3" value={search} onChange={setSearch} label="Buscar facturas" placeholder="Número, cliente, identificación o pedido" />
          {view === "suspendidas" && <p className="mb-3 text-[12.5px] text-outline">Las facturas que pediste eliminar. Se borran solas a los {settings.data?.purgeDays ?? 30} días; antes puedes restaurarlas.</p>}
          {list.isPending && <ListSkeleton />}
          {list.isError && (
            <div className="flex flex-col items-start gap-2">
              <p role="alert" className="text-body-md text-error">No se pudieron cargar las facturas.</p>
              <button type="button" onClick={() => list.refetch()} className="min-h-11 rounded-lg border border-outline-variant px-4 text-label-md font-semibold">Reintentar</button>
            </div>
          )}
          {list.data && invoices.length === 0 && (
            <EmptyState
              icon={ReceiptText}
              title={q ? "Ninguna factura coincide" : view === "suspendidas" ? "No hay facturas suspendidas" : "Todavía no hay facturas"}
              help={!q && view !== "suspendidas" ? <EmptyHelp title="¿Qué es una factura?">Es el documento que le das a tu cliente por una venta ya hecha: lleva tus datos fiscales, lo que compró y el total. Se genera desde un pedido, con el botón Factura, y puedes enviarla por correo o por WhatsApp.</EmptyHelp> : undefined}
              description={q || view === "suspendidas" ? null : "Emítela desde un pedido ya vendido (en preparación, listo o entregado), con el botón Factura. Toda factura lleva el número de su pedido."}
            />
          )}
          <ul className="flex flex-col gap-2">
            {invoices.map((i) => (
              <li key={i.id}>
                <button type="button" onClick={() => open(i.id)} className="flex w-full items-start justify-between gap-3 rounded-xl border border-surface-container-high bg-surface-container-lowest px-3.5 py-3 text-left hover:border-tertiary-accent">
                  <span className="min-w-0">
                    <span className="block break-words text-[14px] font-bold text-on-surface">{i.clientName}</span>
                    <span className="block text-[12.5px] text-on-surface-variant">
                      <span className="whitespace-nowrap">{i.number}</span> · <span className="whitespace-nowrap">{dayLabel(i.issueDate)}</span>
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1">
                      {[i.orderCode && `Pedido ${i.orderCode}`, i.pointName, i.version > 1 && "Modificada", i.signed && "Firmada", i.clientSigned && "Firmó el cliente", i.lastSentAt && "Enviada por correo"].filter(Boolean).map((tag) => (
                        <span key={tag} className="rounded-full bg-surface-container px-2 py-0.5 text-[11px] font-semibold text-on-surface-variant">{tag}</span>
                      ))}
                      {i.orderCancelled && <span className="rounded-full bg-error/10 px-2 py-0.5 text-[11px] font-bold text-error">Pedido anulado</span>}
                    </span>
                  </span>
                  <span className="flex-shrink-0 text-right text-[14px] font-extrabold text-on-surface">
                    {i.totals.map((t) => (
                      <span key={t.currency} className="block whitespace-nowrap">{totalsLabel([t])}</span>
                    ))}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {list.data && (page > 1 || list.data.hasMore) && (
            <div className="mt-3 flex items-center justify-between gap-3">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage((p) => p - 1)}>Anteriores</Button>
              <span className="text-[12.5px] text-outline">Página {page}</span>
              <Button variant="outline" disabled={!list.data.hasMore} onClick={() => setPage((p) => p + 1)}>Siguientes</Button>
            </div>
          )}
        </>
      )}

      {openId && (
        <Modal title={detail.data ? `Factura ${detail.data.number}` : "Factura"} onClose={() => open(null)}>
          {detail.isPending && <ListSkeleton />}
          {detail.isError && <p role="alert" className="text-body-md text-error">{detail.error.response?.data?.error ?? "No se pudo abrir la factura."}</p>}
          {detail.data && settings.data && (
            <InvoiceDetail
              invoice={detail.data}
              storeName={vendor.companyName}
              emailAllowed={settings.data.emailAllowed}
              canWrite={detail.data.orderId ? permissions.order : permissions.manual}
              purgeDays={settings.data.purgeDays}
              onEdit={() => navigate(`/vendedor/facturas/${detail.data.id}/editar`)}
              onChanged={() => detail.refetch()}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
