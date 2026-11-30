import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { AppError } from "../utils/AppError.js";
import { callingCodeFor, seedWorldCountries } from "../lib/countryCatalog.js";
import {
  listSuggestions,
  countPendingSuggestions,
  approveSuggestion,
  mergeSuggestion,
  rejectSuggestion,
} from "../services/locationSuggestions.service.js";

export async function listProvinces(_req, res) {
  const provinces = await prisma.province.findMany({
    where: { isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true, countryId: true, type: true },
  });
  res.json({ provinces });
}

// Dónde hay tiendas (y cuántas) para el selector "¿Dónde quieres comprar?" de los compradores: solo países, provincias o
// estados y municipios que tienen al menos una tienda pública con productos a la vista. Una sola consulta: la lista es corta.
// Lugares con tiendas (país, provincia o estado, municipio y cuántas tiendas hay en cada uno). Lo usan el selector del sitio y el
// asistente de chat.
export async function getServedLocations() {
  const rows = await prisma.vendorLocation.findMany({
    where: {
      vendor: {
        isBlocked: false,
        status: "ACTIVE",
        isPrivate: false,
        products: { some: { isActive: true, hiddenFromStore: false, overQuota: false, NOT: { availableForTableMenu: true, vendor: { menuPublic: false } } } },
      },
    },
    select: {
      vendorId: true,
      country: { select: { id: true, name: true, isActive: true } },
      province: { select: { id: true, name: true, type: true, isActive: true, countryId: true, country: { select: { id: true, name: true, isActive: true } } } },
      municipality: { select: { id: true, name: true, isActive: true, provinceId: true } },
    },
  });

  const countries = new Map();
  const provinces = new Map();
  const municipalities = new Map();
  const bump = (map, key, base, vendorId) => {
    if (!map.has(key)) map.set(key, { ...base, vendors: new Set() });
    map.get(key).vendors.add(vendorId);
  };
  for (const r of rows) {
    // Ubicaciones antiguas guardaban solo la provincia: el país sale de ella.
    const country = r.country ?? r.province?.country;
    if (country?.isActive) bump(countries, country.id, { id: country.id, name: country.name }, r.vendorId);
    if (r.province?.isActive) bump(provinces, r.province.id, { id: r.province.id, name: r.province.name, type: r.province.type, countryId: r.province.countryId ?? country?.id ?? null }, r.vendorId);
    if (r.municipality?.isActive) bump(municipalities, r.municipality.id, { id: r.municipality.id, name: r.municipality.name, provinceId: r.municipality.provinceId }, r.vendorId);
  }
  const out = (map) =>
    [...map.values()]
      .map(({ vendors, ...rest }) => ({ ...rest, count: vendors.size }))
      .sort((a, b) => a.name.localeCompare(b.name, "es"));
  return { countries: out(countries), provinces: out(provinces), municipalities: out(municipalities) };
}

export async function listServedLocations(_req, res) {
  res.set("Cache-Control", "public, max-age=60");
  res.json(await getServedLocations());
}

// Provincias de un país específico — usado por el selector encadenado del
// vendedor (elige país → ve las provincias de ese país).
export async function listProvincesByCountry(req, res) {
  const { countryId } = req.params;
  const provinces = await prisma.province.findMany({
    where: {
      countryId,
      isActive: true,
      OR: [{ type: "STATE" }, { municipalities: { some: { isActive: true } } }],
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true, countryId: true, type: true },
  });
  res.json({ provinces });
}

// Bloque 19: países activos — por defecto solo muestra países que tengan al
// menos una subdivisión (Estado o Provincia con municipios) activa (uso:
// VendorVerification.jsx/VendorSettings.jsx, donde el país SIEMPRE se
// resuelve eligiendo una Province real del catálogo, así que un país sin
// ninguna cargada sería un selector con una lista vacía adentro, un
// callejón sin salida).
// Bloque 114 (pedido explícito): el registro (Account.jsx/VendorOnboarding.jsx)
// ya NO depende de que el país tenga provincias cargadas — fuera de Cuba el
// estado/dirección se escriben a mano (ver registrationLocation.service.js)
// — así que ahí hace falta la lista SIN ese filtro (?all=true), para que un
// país recién agregado por el admin (todavía sin ninguna provincia/estado
// cargado) sea elegible de una, sin depender de que el admin cargue
// provincias que ya no se van a usar para ese país.
export async function listActiveCountries(req, res) {
  const requireSubdivisions = req.query.all !== "true";
  const countries = await prisma.country.findMany({
    where: {
      isActive: true,
      ...(requireSubdivisions
        ? {
            provinces: {
              some: {
                isActive: true,
                OR: [{ type: "STATE" }, { municipalities: { some: { isActive: true } } }],
              },
            },
          }
        : {}),
    },
    orderBy: { name: "asc" },
    select: { id: true, name: true, code: true },
  });
  // callingCode: código de marcado (sin "+") para armar el teléfono; los que no tienen uno conocido no sirven para teléfonos.
  res.json({ countries: countries.map((c) => ({ ...c, callingCode: callingCodeFor(c.code) })).filter((c) => requireSubdivisions || c.callingCode) });
}

export async function listMunicipalities(req, res) {
  const { provinceId } = req.params;
  // Solo lo que usan los selectores: un estado puede tener casi 2.000 ciudades.
  const municipalities = await prisma.municipality.findMany({
    where: { provinceId, isActive: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });
  res.set("Cache-Control", "public, max-age=60");
  res.json({ municipalities });
}

// Provincias vecinas, usadas por el buscador para recomendar productos
// cercanos cuando no hay stock en la provincia elegida.
export async function listAdjacentProvinces(req, res) {
  const { provinceId } = req.params;
  const adjacencies = await prisma.provinceAdjacency.findMany({
    where: { provinceAId: provinceId },
    include: { provinceB: { select: { id: true, name: true, code: true } } },
  });
  res.json({ provinces: adjacencies.map((a) => a.provinceB) });
}

// --- Admin (Bloque 18) ------------------------------------------------------
// La compra en el sitio sigue mostrando "Cuba" fijo como único país de
// entrega (ver Checkout.jsx) — esto es solo para que el admin deje cargado
// de antemano un catálogo de países/provincias/municipios más amplio, listo
// para el día que ZeuDin entregue a otro país sin tocar código.

export async function listCountries(_req, res) {
  const countries = await prisma.country.findMany({
    orderBy: { name: "asc" },
    include: { _count: { select: { provinces: true } } },
  });
  res.json({ countries: countries.map((c) => ({ ...c, callingCode: callingCodeFor(c.code) })) });
}

// Agrega al listado todos los países del mundo que falten (apagados). El admin enciende luego los que quiere recibir.
export async function seedWorldCountriesAction(_req, res) {
  res.json(await seedWorldCountries());
}

// El código del país tiene que ser ISO de 2 letras con código de marcado conocido: de ahí salen la bandera y el prefijo del
// teléfono, y listActiveCountries descarta para el registro los que no tienen prefijo. Antes se aceptaban 2 a 5 letras
// cualesquiera ("CUB", "USA") y el país quedaba creado y encendido pero invisible al registrarse, sin ningún aviso.
const ISO_CODE_MESSAGE = "Usa el código ISO de 2 letras (CU, US, ES).";
const isIsoCountryCode = (code) => /^[A-Z]{2}$/.test(code) && !!callingCodeFor(code);
const isoCountryCode = z.string().trim().toUpperCase().refine(isIsoCountryCode, ISO_CODE_MESSAGE);
// Nombres del catálogo: los selectores y las tarjetas no están pensados para textos largos.
const placeName = z.string().trim().min(2, "Escribe el nombre (al menos 2 letras).").max(80, "El nombre admite hasta 80 caracteres.");

const createCountrySchema = z.object({
  code: isoCountryCode,
  name: placeName,
});

export async function createCountry(req, res) {
  const data = createCountrySchema.parse(req.body);
  const existing = await prisma.country.findUnique({ where: { code: data.code } });
  if (existing) throw new AppError("Ya existe un país con ese código.", 409);

  const country = await prisma.country.create({ data });
  res.status(201).json({ country });
}

// El código se valida como ISO solo si cambia (ver updateCountry): el modal reenvía el código en cada guardado y un país
// viejo con código no ISO tiene que poder seguir editándose (por ejemplo, para apagarlo) sin que se le exija corregirlo.
const updateCountrySchema = z.object({
  code: z.string().trim().toUpperCase().min(2, ISO_CODE_MESSAGE).max(5, ISO_CODE_MESSAGE).optional(),
  name: placeName.optional(),
  isActive: z.boolean().optional(),
});

export async function updateCountry(req, res) {
  const { id } = req.params;
  const data = updateCountrySchema.parse(req.body);

  const existing = await prisma.country.findUnique({ where: { id } });
  if (!existing) throw new AppError("País no encontrado.", 404);

  if (data.code && data.code !== existing.code) {
    if (!isIsoCountryCode(data.code)) throw new AppError(ISO_CODE_MESSAGE, 400);
    const codeTaken = await prisma.country.findUnique({ where: { code: data.code } });
    if (codeTaken && codeTaken.id !== id) throw new AppError("Ya existe un país con ese código.", 409);
  }

  const country = await prisma.country.update({ where: { id }, data });
  res.json({ country });
}

// Bloque 244: qué cuenta como "este país está en uso" — compartido por el
// borrado de uno y el borrado masivo para que nunca difieran.
const COUNTRY_USAGE_COUNTS = { provinces: true, vendorDeliveries: true, registeredUsers: true, vendorLocations: true, vendorsRegisteredHere: true };

function countryBlockReason(c) {
  if (c.provinces > 0) return `Tiene ${c.provinces} provincia(s) cargada(s).`;
  if (c.registeredUsers > 0) return `${c.registeredUsers} persona(s) se registraron en este país.`;
  if (c.vendorLocations > 0 || c.vendorsRegisteredHere > 0) return `${c.vendorLocations + c.vendorsRegisteredHere} tienda(s) lo usan como ubicación o país de registro.`;
  if (c.vendorDeliveries > 0) return `${c.vendorDeliveries} tienda(s) lo tienen como país de entrega.`;
  return null;
}

export async function deleteCountry(req, res) {
  const { id } = req.params;
  const existing = await prisma.country.findUnique({
    where: { id },
    include: { _count: { select: COUNTRY_USAGE_COUNTS } },
  });
  if (!existing) throw new AppError("País no encontrado.", 404);

  // Bloque 244: antes solo miraba provincias y países de entrega — borrar un
  // país con personas o tiendas registradas ahí las dejaba sin país en
  // silencio (onDelete: SetNull), perdiendo dónde viven o venden.
  const reason = countryBlockReason(existing._count);
  if (reason) {
    throw new AppError(`No puedes eliminar este país: ${reason} En su lugar, desactívalo.`, 409);
  }

  await prisma.country.delete({ where: { id } });
  res.status(204).end();
}

// Bloque 21: activar/desactivar TODOS de un tirón — para cuando el admin
// carga el catálogo mundial completo y quiere arrancar con todo prendido o
// apagado en vez de tocar país por país.
export async function activateAllCountries(_req, res) {
  const { count } = await prisma.country.updateMany({ data: { isActive: true } });
  res.json({ count });
}

export async function deactivateAllCountries(_req, res) {
  const { count } = await prisma.country.updateMany({ data: { isActive: false } });
  res.json({ count });
}

const bulkDeleteCountriesSchema = z.object({ ids: z.array(z.string().min(1)).min(1, "Elige al menos un país.") });

// Mismo criterio que BusinessCategory.delete (Bloque 18) y el comentario de
// arriba: un país en uso (con provincias cargadas o algún vendedor
// entregando ahí) no se borra — se desactiva en su lugar. Acá se procesa la
// selección entera de una: los que se pueden borrar se borran, los que no
// se reportan aparte (no es todo-o-nada, un checkbox marcado por error no
// debería bloquear el resto de la selección).
export async function bulkDeleteCountries(req, res) {
  const { ids } = bulkDeleteCountriesSchema.parse(req.body);

  const countries = await prisma.country.findMany({
    where: { id: { in: ids } },
    include: { _count: { select: COUNTRY_USAGE_COUNTS } },
  });

  const deletable = countries.filter((c) => !countryBlockReason(c._count));
  const blocked = countries
    .filter((c) => countryBlockReason(c._count))
    .map((c) => ({ id: c.id, name: c.name, reason: countryBlockReason(c._count) }));

  if (deletable.length > 0) {
    await prisma.country.deleteMany({ where: { id: { in: deletable.map((c) => c.id) } } });
  }

  res.json({ deletedCount: deletable.length, blocked });
}

// A diferencia de listProvinces (pública, solo id/name/code para selects del sitio), esta trae el país y cuántos municipios o
// ciudades tiene cada una, para la tabla de administración. Las ciudades se piden aparte, por provincia o estado y con
// buscador (listMunicipalitiesForAdmin): son decenas de miles y traerlas todas juntas dejaba la pantalla lenta.
export async function listProvincesForAdmin(_req, res) {
  const provinces = await prisma.province.findMany({
    orderBy: { name: "asc" },
    include: {
      country: { select: { id: true, name: true, code: true } },
      _count: { select: { municipalities: true } },
    },
  });
  res.json({ provinces });
}

const createProvinceSchema = z.object({
  code: z.string().trim().min(1).max(10).toLowerCase(),
  name: placeName,
  countryId: z.string().min(1, "Elige a qué país pertenece."),
  type: z.enum(["PROVINCE", "STATE"]).default("PROVINCE"),
});

export async function createProvince(req, res) {
  const data = createProvinceSchema.parse(req.body);
  const country = await prisma.country.findUnique({ where: { id: data.countryId } });
  if (!country) throw new AppError("País no encontrado.", 404);

  const codeTaken = await prisma.province.findUnique({ where: { code: data.code } });
  if (codeTaken) throw new AppError("Ya existe una provincia/estado con ese código.", 409);

  const province = await prisma.province.create({ data });
  res.status(201).json({ province });
}

const updateProvinceSchema = z.object({
  code: z.string().trim().min(1).max(10).toLowerCase().optional(),
  name: placeName.optional(),
  countryId: z.string().min(1).optional(),
  type: z.enum(["PROVINCE", "STATE"]).optional(),
  isActive: z.boolean().optional(),
});

export async function updateProvince(req, res) {
  const { id } = req.params;
  const data = updateProvinceSchema.parse(req.body);

  const existing = await prisma.province.findUnique({ where: { id } });
  if (!existing) throw new AppError("Provincia/Estado no encontrado.", 404);

  if (data.countryId) {
    const country = await prisma.country.findUnique({ where: { id: data.countryId } });
    if (!country) throw new AppError("País no encontrado.", 404);
  }
  if (data.code) {
    const codeTaken = await prisma.province.findUnique({ where: { code: data.code } });
    if (codeTaken && codeTaken.id !== id) throw new AppError("Ya existe una provincia/estado con ese código.", 409);
  }

  const province = await prisma.province.update({ where: { id }, data });
  res.json({ province });
}

export async function deleteProvince(req, res) {
  const { id } = req.params;
  const province = await prisma.province.findUnique({
    where: { id },
    include: {
      _count: {
        select: {
          municipalities: true,
          vendorLocations: true,
          addresses: true,
          users: true,
          vendorsLegal: true,
          customerListings: true,
          locationSuggestions: { where: { status: "PENDING" } },
        },
      },
    },
  });
  if (!province) throw new AppError("Provincia/Estado no encontrado.", 404);

  // Cualquier uso impide borrarla, igual que en deleteMunicipality y deleteCountry. Antes solo se miraban municipios y zonas
  // de entrega: una dirección guardada (Address.province es obligatoria, sin onDelete) hacía fallar el borrado con un 500, y
  // las personas, las tiendas con esa dirección legal y los anuncios de venta rápida perdían la provincia sin aviso (SetNull).
  // Las solicitudes de municipio pendientes escritas dentro de ella se borrarían en cascada sin que el admin las revisara.
  const c = province._count;
  const uses = [
    c.municipalities && `${c.municipalities} municipio(s) o ciudad(es)`,
    c.vendorLocations && `${c.vendorLocations} zona(s) de entrega`,
    c.users && `${c.users} persona(s)`,
    c.vendorsLegal && `${c.vendorsLegal} tienda(s) como dirección legal`,
    c.addresses && `${c.addresses} dirección(es) guardada(s)`,
    c.customerListings && `${c.customerListings} anuncio(s) de venta rápida`,
    c.locationSuggestions && `${c.locationSuggestions} solicitud(es) de ubicación sin revisar`,
  ].filter(Boolean);
  if (uses.length) {
    throw new AppError(`No se puede eliminar porque está en uso: ${uses.join(", ")}. Desactívala en su lugar.`, 409);
  }

  await prisma.province.delete({ where: { id } });
  res.status(204).end();
}

const createMunicipalitySchema = z.object({ name: placeName });

export async function createMunicipality(req, res) {
  const { provinceId } = req.params;
  const { name } = createMunicipalitySchema.parse(req.body);

  const province = await prisma.province.findUnique({ where: { id: provinceId } });
  if (!province) throw new AppError("Provincia o estado no encontrado.", 404);
  // Las provincias (Cuba) tienen municipios y los estados de los demás países, ciudades: las dos cosas viven en Municipality.
  const kind = province.type === "STATE" ? "una ciudad" : "un municipio";

  const existing = await prisma.municipality.findUnique({ where: { provinceId_name: { provinceId, name } } });
  if (existing) throw new AppError(`${province.name} ya tiene ${kind} con ese nombre.`, 409);

  const municipality = await prisma.municipality.create({ data: { provinceId, name } });
  res.status(201).json({ municipality });
}

// Municipios o ciudades de una provincia o estado para el admin, con buscador y por páginas (un estado puede tener más de mil).
const adminMunicipalitiesQuery = z.object({
  q: z.string().trim().max(80).optional().catch(undefined),
  page: z.coerce.number().int().min(1).catch(1),
  pageSize: z.coerce.number().int().min(10).max(200).catch(60),
});

export async function listMunicipalitiesForAdmin(req, res) {
  const { provinceId } = req.params;
  const { q, page, pageSize } = adminMunicipalitiesQuery.parse(req.query);
  const where = { provinceId, ...(q ? { name: { contains: q, mode: "insensitive" } } : {}) };
  const [municipalities, total] = await Promise.all([
    prisma.municipality.findMany({
      where,
      orderBy: { name: "asc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { _count: { select: { vendorLocations: true } } },
    }),
    prisma.municipality.count({ where }),
  ]);
  res.json({ municipalities, total, page, pageSize });
}

const updateMunicipalitySchema = z.object({
  name: placeName.optional(),
  isActive: z.boolean().optional(),
});

export async function updateMunicipality(req, res) {
  const { id } = req.params;
  const data = updateMunicipalitySchema.parse(req.body);

  const existing = await prisma.municipality.findUnique({ where: { id } });
  if (!existing) throw new AppError("Municipio o ciudad no encontrado.", 404);

  if (data.name && data.name !== existing.name) {
    const nameTaken = await prisma.municipality.findUnique({
      where: { provinceId_name: { provinceId: existing.provinceId, name: data.name } },
    });
    if (nameTaken) throw new AppError("Ya existe uno con ese nombre en esa provincia o estado.", 409);
  }

  const municipality = await prisma.municipality.update({ where: { id }, data });
  res.json({ municipality });
}

export async function deleteMunicipality(req, res) {
  const { id } = req.params;
  const municipality = await prisma.municipality.findUnique({
    where: { id },
    include: { _count: { select: { vendorLocations: true, addresses: true, users: true, vendorsLegal: true, customerListings: true } } },
  });
  if (!municipality) throw new AppError("Municipio o ciudad no encontrado.", 404);

  // Cualquier uso impide borrarlo: antes solo se miraban las zonas de entrega, así que una dirección guardada hacía fallar el
  // borrado y las personas o tiendas que lo tenían como ubicación lo perdían sin aviso.
  const c = municipality._count;
  const uses = [
    c.vendorLocations && `${c.vendorLocations} zona(s) de entrega`,
    c.users && `${c.users} persona(s)`,
    c.vendorsLegal && `${c.vendorsLegal} tienda(s) como dirección legal`,
    c.addresses && `${c.addresses} dirección(es) guardada(s)`,
    c.customerListings && `${c.customerListings} anuncio(s) de venta rápida`,
  ].filter(Boolean);
  if (uses.length) {
    throw new AppError(`No se puede eliminar: lo usan ${uses.join(", ")}. Desactívalo en su lugar.`, 409);
  }

  await prisma.municipality.delete({ where: { id } });
  res.status(204).end();
}

// --- Solicitudes de ubicación (Bloque 244) ----------------------------------
// Países y provincias escritos a mano en el registro, esperando revisión del
// admin. Ver locationSuggestions.service.js.

const suggestionsQuerySchema = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED", "MERGED", "ALL"]).default("PENDING") });

export async function listLocationSuggestions(req, res) {
  const { status } = suggestionsQuerySchema.parse(req.query);
  res.json({ suggestions: await listSuggestions(status) });
}

// Mismo contrato que /admin/reports/pending-count y similares: alimenta el
// contador del menú lateral del admin.
export async function pendingLocationSuggestionsCount(_req, res) {
  res.json({ count: await countPendingSuggestions() });
}

const approveSuggestionSchema = z.object({
  // Solo para países: el código ISO de 2 letras que el admin le pone. Antes valían 3 letras y el país aprobado quedaba sin
  // bandera ni prefijo de teléfono, invisible en el registro (mismo criterio que createCountry).
  code: isoCountryCode.optional(),
  // Opcional: corregir cómo se escribe antes de crearlo (tildes, mayúsculas).
  name: z.string().trim().min(2).max(80).optional(),
});

export async function approveLocationSuggestion(req, res) {
  const body = approveSuggestionSchema.parse(req.body ?? {});
  const linked = await approveSuggestion(req.params.id, body);
  res.json({ ok: true, linked });
}

const mergeSuggestionSchema = z.object({ targetId: z.string().min(1, "Elige a cuál se fusiona.") });

export async function mergeLocationSuggestion(req, res) {
  const { targetId } = mergeSuggestionSchema.parse(req.body ?? {});
  const linked = await mergeSuggestion(req.params.id, { targetId });
  res.json({ ok: true, linked });
}

export async function rejectLocationSuggestion(req, res) {
  await rejectSuggestion(req.params.id);
  res.json({ ok: true });
}
