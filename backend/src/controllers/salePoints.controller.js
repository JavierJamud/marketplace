import { assertStaffMayEditPoint, staffPointOfRequest } from "../lib/staffPoint.js";
import { pointReport } from "../services/pointReport.service.js";
import { saveStock, stockPanel, transferStock } from "../services/pointStockPanel.service.js";
import { z } from "zod";
import { resolveMyVendor } from "../utils/resolveVendor.js";
import { createPoint, deletePoint, listPoints, updatePoint } from "../services/salePoints.service.js";
import { logActivity, actorRoleForVendorAction } from "../lib/activityLog.js";

// Puntos de venta de la tienda (Bloque 162). Verlos: dueño y personal (el formulario de productos los necesita). Crearlos,
// cambiarlos y borrarlos: solo el dueño (ver vendors.routes.js).

async function log(req, vendor, action, description) {
  await logActivity({ actorId: req.user.id, actorRole: actorRoleForVendorAction(req), vendorId: vendor.id, action, description });
}

export async function listMySalePoints(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json(await listPoints(vendor));
}

export async function createMySalePoint(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const result = await createPoint(vendor, req.body);
  await log(req, vendor, "sale_point_created", `Creó el punto de venta "${String(req.body?.name ?? "").trim()}"`);
  res.status(201).json(result);
}

export async function updateMySalePoint(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const result = await updatePoint(vendor, req.params.id, req.body);
  const point = result.points.find((p) => p.id === req.params.id);
  await log(req, vendor, "sale_point_updated", `Editó el punto de venta "${point?.name ?? ""}"`);
  res.json(result);
}

export async function deleteMySalePoint(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const moveStockTo = z.string().min(1).max(40).optional().parse(req.query.moveStockTo || undefined);
  const name = (await listPoints(vendor)).points.find((p) => p.id === req.params.id)?.name ?? "";
  const result = await deletePoint(vendor, req.params.id, moveStockTo ?? null);
  await log(req, vendor, "sale_point_deleted", `Borró el punto de venta "${name}"`);
  res.json(result);
}

export async function getMyPointStock(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json(await stockPanel(vendor, await staffPointOfRequest(req)));
}

export async function saveMyPointStock(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const result = await saveStock(vendor, req.body, (pointId) => assertStaffMayEditPoint(req, pointId));
  if (result.saved) await log(req, vendor, "point_stock_updated", `Cambió ${result.saved === 1 ? "una existencia" : `${result.saved} existencias`} en los puntos de venta`);
  res.json(result);
}

export async function transferMyPointStock(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  const r = await transferStock(vendor, req.body, (pointId) => assertStaffMayEditPoint(req, pointId));
  await log(req, vendor, "point_stock_moved", `Pasó ${r.moved} de "${r.productName}"${r.size ? ` (talla ${r.size})` : ""} de ${r.from} a ${r.to}`);
  res.json(r);
}

export async function getMyPointReport(req, res) {
  const vendor = await resolveMyVendor(req.user.id);
  res.json(await pointReport(vendor, req.query.days, await staffPointOfRequest(req)));
}
