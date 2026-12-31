import * as adminDeletedVendors from "../controllers/adminDeletedVendors.controller.js";
import * as vendorPanelNotices from "../controllers/vendorPanelNotices.controller.js";
import * as usageController from "../controllers/usage.controller.js";
import * as vendorManage from "../controllers/adminVendorManage.controller.js";
import * as adminOrders from "../controllers/adminOrders.controller.js";
import { Router } from "express";
import * as supportAccess from "../controllers/supportAccess.controller.js";
import * as adminController from "../controllers/admin.controller.js";
import * as agentWalletController from "../controllers/agentWallet.controller.js";
import * as announcementsController from "../controllers/announcements.controller.js";
import * as campaignsController from "../controllers/campaigns.controller.js";
import * as integrationsController from "../controllers/integrations.controller.js";
import * as securityController from "../controllers/security.controller.js";
import { requireActionCode, vendorChangeAction } from "../lib/adminActionCode.js";
import { adminAudit } from "../lib/adminAudit.js";
import * as aiModelsController from "../controllers/aiModels.controller.js";
import * as businessAssistantController from "../controllers/businessAssistant.controller.js";
import * as platformKnowledge from "../controllers/platformKnowledge.controller.js";
import { assistantRateLimit } from "../middleware/rateLimit.js";
import * as agentAssistantLogs from "../controllers/agentAssistantLogs.controller.js";
import * as settingsController from "../controllers/settings.controller.js";
import * as adminPlans from "../controllers/adminPlans.controller.js";
import * as catalogController from "../controllers/adminCatalog.controller.js";
import * as userHistoryController from "../controllers/adminUserHistory.controller.js";
import * as suggestionsController from "../controllers/suggestions.controller.js";
import * as locationsController from "../controllers/locations.controller.js";
import * as businessCategoriesController from "../controllers/businessCategories.controller.js";
import * as reviewsController from "../controllers/reviews.controller.js";
import * as errorLogsController from "../controllers/errorLogs.controller.js";
import * as supportTickets from "../controllers/supportTickets.controller.js";
import * as chatTrainingController from "../controllers/chatTraining.controller.js";
import * as staticPagesController from "../controllers/staticPages.controller.js";
import * as faqController from "../controllers/faq.controller.js";
import * as categoriesController from "../controllers/categories.controller.js";
import * as discountCodesController from "../controllers/discountCodes.controller.js";
import * as storeOffersController from "../controllers/storeOffers.controller.js";
import * as adminOffersController from "../controllers/adminOffers.controller.js";
import * as adminProductsController from "../controllers/adminProducts.controller.js";
import * as adminCustomerListingsController from "../controllers/adminCustomerListings.controller.js";
import * as adminReportsController from "../controllers/adminReports.controller.js";
import * as verificationArchiveController from "../controllers/verificationArchive.controller.js";
import * as targetedOffersController from "../controllers/targetedOffers.controller.js";
import * as adminVendorStaffSalesController from "../controllers/adminVendorStaffSales.controller.js";
import * as adminRankingAnomaliesController from "../controllers/adminRankingAnomalies.controller.js";
import * as partnersController from "../controllers/partners.controller.js";
import * as partnerApps from "../controllers/partnerApplications.controller.js";
import * as adminWhatsapp from "../controllers/adminWhatsapp.controller.js";
import * as adminRefunds from "../controllers/adminRefunds.controller.js";
import * as adminPayerAccount from "../controllers/adminPayerAccount.controller.js";
import * as supportAgents from "../controllers/supportAgents.controller.js";
import { supportScope } from "../middleware/supportScope.js";
import { authenticate } from "../middleware/auth.js";
import { requireRole } from "../middleware/requireRole.js";
import { notifyVendorChoice } from "../middleware/notifyVendorChoice.js";
import { siteUpload } from "../middleware/siteUpload.js";
import { offerUpload } from "../middleware/offerUpload.js";
import { startManualAdminWeeklySummary, adminWeeklySummaryStatus } from "../services/adminReports.service.js";

const router = Router();

// Editar un socio pide el código solo si cambia su estado (suspender o reactivar le corta o le devuelve el acceso a la
// API, ver partnerAuth.js); editar el nombre, el contacto o "mostrar en el marketplace" no.
const partnerStatusCode = (req, res, next) => (req.body?.status !== undefined ? requireActionCode("PARTNER_MANAGE")(req, res, next) : next());

// Envíos masivos (campañas y ofertas dirigidas: crear y reenviar mandan correo a toda una audiencia). Siempre piden el
// código: si a MASS_EMAIL le faltara su texto en ACTION_LABELS (lib/adminActionCode.js), el envío queda bloqueado en vez
// de salir sin confirmar.
const massEmailCode = requireActionCode("MASS_EMAIL");

// Todo el módulo admin exige rol ADMIN (rechaza 403 a vendedor/cliente).
// Un agente de soporte (adminLevel SUPPORT) solo entra a las secciones de supportScope.js.
router.use(authenticate, requireRole("ADMIN"), supportScope, notifyVendorChoice);
// Cada cambio que el admin hace queda registrado con sección, motivo, IP y dispositivo (lib/adminAudit.js).
router.use(adminAudit);

// Socios de la API (Partner API): crear socios, llaves, permisos, cuotas, dominios e IP.
router.get("/partners/scopes", partnersController.listScopes);
router.get("/partners", partnersController.listPartners);
router.post("/partners", partnersController.createPartner);
router.get("/partners/:id", partnersController.getPartner);
router.patch("/partners/:id", partnerStatusCode, partnersController.updatePartner);
router.get("/partners/:id/usage", partnersController.getPartnerUsage);
router.get("/partners/:id/movements", partnersController.getPartnerMovements);
// Bloque 303: todo lo que cambia el acceso o la credencial de un socio pide el código de confirmación del admin.
router.post("/partners/:id/portal-access", requireActionCode("PARTNER_MANAGE"), partnersController.grantPortalAccess);
router.get("/partners/:id/api-key", requireActionCode("PARTNER_MANAGE"), partnersController.revealPartnerKey);
router.post("/partners/:id/keys", requireActionCode("PARTNER_MANAGE"), partnersController.createKey);
router.patch("/partners/:id/keys/:keyId", requireActionCode("PARTNER_MANAGE"), partnersController.updateKey);
router.post("/partners/:id/keys/:keyId/regenerate", requireActionCode("PARTNER_MANAGE"), partnersController.regenerateKey);
router.post("/partners/:id/keys/:keyId/revoke", requireActionCode("PARTNER_MANAGE"), partnersController.revokeKey);
router.get("/partner-applications", partnerApps.listApplications);
router.patch("/partner-applications/:id", partnerApps.editApplication);
router.post("/partner-applications/:id/approve", requireActionCode("PARTNER_MANAGE"), partnerApps.approveApplication);
router.post("/partner-applications/:id/reject", partnerApps.rejectApplication);

router.get("/dashboard", adminController.getDashboard);
// Bloque 48: mismo criterio de rutas literales-antes-que-:id de arriba, pero
// acá no aplica (no hay :id en /dashboard) — se deja junto a la de arriba
// porque es la misma sección.
router.get("/dashboard/sales-series", adminController.getDashboardSalesSeries);

router.get("/vendors", adminController.listVendors);
// Página "Gestionar" de cada tienda y tiendas nuevas del panel principal.
router.get("/vendors/new", vendorManage.listNewVendors);
router.get("/vendors/:id/manage", vendorManage.getVendorManage);
// Soporte en el panel de una tienda: pedir permiso, entrar mientras dure (con código) y terminarlo.
router.get("/vendors/:id/support-access", supportAccess.adminGetSupportAccess);
router.post("/vendors/:id/support-access", supportAccess.adminRequestSupportAccess);
router.post("/vendors/:id/support-access/:accessId/session", requireActionCode("SUPPORT_ACCESS"), supportAccess.adminStartSupportSession);
router.post("/vendors/:id/support-access/:accessId/close", supportAccess.adminCloseSupportAccess);
router.post("/vendors/:id/support-access/:accessId/screen/view", requireActionCode("SUPPORT_ACCESS"), supportAccess.adminStartScreenView);
router.get("/vendors/:id/support-access/:accessId/screen", supportAccess.adminReadScreen);
// Pedidos de una tienda para dar soporte (buscar, filtrar, ver la ficha con IP y dispositivo).
router.get("/vendors/:id/orders", adminOrders.listVendorOrders);
router.get("/vendors/:id/order-products", adminOrders.vendorOrderProducts);
router.get("/orders/lookup", adminOrders.lookupOrder);
router.get("/orders/:id", adminOrders.getOrderDetail);
router.post("/orders/:id/confirm", requireActionCode("ORDER_CHANGE"), adminOrders.adminConfirmOrder);
router.patch("/orders/:id/status", requireActionCode("ORDER_CHANGE"), adminOrders.adminUpdateOrderStatus);
router.post("/orders/:id/reactivate", requireActionCode("ORDER_CHANGE"), adminOrders.adminReactivateOrder);
router.patch("/vendors/:id", requireActionCode(vendorChangeAction), adminController.updateVendor);
// Zona de servicio (provincia y municipios) desde "Editar tienda": mismo código de acción que modificar una tienda.
router.post("/vendors/:id/zone", requireActionCode("VENDOR_CHANGE"), adminController.adminSyncVendorZone);
// Bloque 165: acciones de cuenta directas desde el admin — contraseña y
// correo de LOGIN del vendedor (distinto de Vendor.email, ya cubierto por
// updateVendor de arriba).
router.post("/vendors/:id/reset-password", requireActionCode("ACCOUNT_ACCESS_CHANGE"), adminController.resetVendorPassword);
router.patch("/vendors/:id/login-email", requireActionCode("ACCOUNT_ACCESS_CHANGE"), adminController.updateVendorLoginEmail);
router.delete("/vendors/:id", requireActionCode("VENDOR_DELETE"), adminController.deleteVendor);
// Bloque 272: eliminación pendiente (30 días): restaurar o eliminar ya, esto último con código al correo.
router.post("/vendors/:id/restore-deletion", requireActionCode("VENDOR_RESTORE"), adminController.restoreVendorDeletion);
router.delete("/vendors/:id/permanent", requireActionCode("DELETE_VENDOR_PERMANENT"), adminController.permanentlyDeleteVendor);
router.post("/security/action-code", securityController.requestActionCode);
router.get("/security/settings", securityController.getSecuritySettings);
router.put("/security/settings", requireActionCode("CHANGE_SECURITY_SETTINGS"), securityController.updateSecuritySettings);
router.get("/vendors/:id/stats", adminController.getVendorStats);
router.get("/vendors/:id/table-orders", adminController.getVendorTableOrders);

// Bloque 183 (pedido explícito — "el administrador general del sistema
// también puede controlar y verificar lo mismo que pueda hacer el
// vendedor... poder verificar cuáles son los usuarios que ha creado ese
// vendedor"): mismas capacidades de vendorStaff.routes.js, tomando el
// vendorId/staffId de la URL en vez de resolverlo del propio dueño.
router.get("/vendors/:id/staff", adminController.listVendorStaff);
router.get("/vendors/:id/staff-wallets", agentWalletController.adminListTeamWallets);
router.patch("/vendor-staff/:id", requireActionCode("VENDOR_CHANGE"), adminController.updateVendorStaffByAdmin);
router.post("/vendor-staff/:id/reset-password", requireActionCode("ACCOUNT_ACCESS_CHANGE"), adminController.resetVendorStaffPasswordByAdmin);
router.get("/vendor-staff/:id/activity", adminController.getVendorStaffActivityByAdmin);
router.get("/vendor-staff/:id/sessions", adminController.getVendorStaffSessionsByAdmin);

// Bloque 62: suspensión automática por inactividad (vendorLifecycle.job.js)
// + reactivación manual con motivo obligatorio.
router.get("/vendors/suspended", adminController.listSuspendedVendors);
router.post("/vendors/:id/reactivate", requireActionCode("VENDOR_UNBLOCK"), adminController.reactivateVendor);
router.post("/vendors/:id/keep-paused", adminController.keepVendorPaused);

// Venta rápida: qué clientes SIN tienda tienen anuncios activos, agrupado
// por dueño (pedido explícito).
router.get("/customer-listings", adminCustomerListingsController.listCustomerListingsByOwner);
router.patch("/customer-listings/:id", requireActionCode("CUSTOMER_CHANGE"), adminCustomerListingsController.updateAdminCustomerListing);
router.delete("/customer-listings/:id", requireActionCode("CUSTOMER_CHANGE"), adminCustomerListingsController.deleteAdminCustomerListing);
router.delete("/customer-listings/:id/images", requireActionCode("CUSTOMER_CHANGE"), adminCustomerListingsController.removeAdminListingImage);

// Feature B: reportes de fraude sobre producto/tienda/venta rápida. Rutas
// literales ("pending-count") ANTES de ":id/..." — mismo criterio que
// locations/countries/activate-all de arriba.
router.get("/reports/pending-count", adminReportsController.getFraudReportsPendingCount);
router.get("/reports", adminReportsController.listFraudReports);
router.post("/reports/:id/request-evidence", adminReportsController.requestEvidence);
router.post("/reports/:id/dismiss", requireActionCode("FRAUD_DECISION"), adminReportsController.dismissFraudReport);
router.post("/reports/:id/resolve", requireActionCode("FRAUD_DECISION"), adminReportsController.resolveFraudReport);
router.get("/reports/:id", adminReportsController.getFraudReportDetail);
router.post("/reports/:id/appeal/accept", requireActionCode("FRAUD_DECISION"), adminReportsController.acceptAppeal);
router.post("/reports/:id/appeal/reject", requireActionCode("FRAUD_DECISION"), adminReportsController.rejectAppeal);
// Cuentas y tiendas sancionadas por avisos acumulados, y la lista negra (ver lib/moderation.js).
router.get("/moderation/sanctioned", adminReportsController.listSanctioned);
router.post("/moderation/customers/:id/reactivate", requireActionCode("FRAUD_DECISION"), adminReportsController.reactivateSanctionedCustomer);
router.post("/moderation/vendors/:id/reactivate", requireActionCode("FRAUD_DECISION"), adminReportsController.reactivateSanctionedVendor);
router.post("/moderation/:kind/:id/pause", adminReportsController.pauseSanctionDeadline);
router.post("/moderation/:kind/:id/delete", requireActionCode("FRAUD_DECISION"), adminReportsController.deleteSanctionedNow);
router.get("/blacklist", adminReportsController.listBlacklist);
router.post("/blacklist/:id/remove", requireActionCode("FRAUD_DECISION"), adminReportsController.removeFromBlacklist);
router.get("/settings/moderation", settingsController.getModerationSettingsAdmin);
router.patch("/settings/moderation", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateModerationSettings);

// Bloque 229 (Fase 2 del blindaje del ranking — pedido explícito): cola de
// anomalías detectadas por reviewAnomaly.job.js/clickAnomaly.job.js. Mismo
// patrón de rutas que /reports de arriba (pending-count literal primero).
router.get("/ranking-anomalies/pending-count", adminRankingAnomaliesController.getRankingAnomaliesPendingCount);
router.get("/ranking-anomalies", adminRankingAnomaliesController.listRankingAnomalies);
router.post("/ranking-anomalies/:id/dismiss", adminRankingAnomaliesController.dismissRankingAnomaly);
router.post("/ranking-anomalies/:id/action", adminRankingAnomaliesController.actionRankingAnomaly);

// Bloque 52: supervisión/edición de productos de cualquier vendedor.
router.get("/products", adminProductsController.listAllProducts);
router.get("/products/:id/stats", adminProductsController.getAdminProductStats);
router.get("/products/:id/sales", adminProductsController.getAdminProductSales);
router.patch("/products/:id", requireActionCode("VENDOR_CHANGE"), adminProductsController.updateAdminProduct);
router.delete("/products/:id", requireActionCode("VENDOR_CHANGE"), adminProductsController.deleteAdminProduct);

// Bloque 198: supervisión/edición de ventas manuales (usuarios de sistema)
// de cualquier vendedor.
router.get("/vendor-staff-sales", adminVendorStaffSalesController.listAllStaffSales);
router.get("/vendor-staff-sales/vendors", adminVendorStaffSalesController.listVendorsWithStaffSales);
router.patch("/vendor-staff-sales/:id", requireActionCode("VENDOR_CHANGE"), adminVendorStaffSalesController.updateStaffSale);
router.delete("/vendor-staff-sales/:id", requireActionCode("VENDOR_CHANGE"), adminVendorStaffSalesController.deleteStaffSale);

router.get("/verifications", adminController.listVerifications);
router.patch("/verifications/:id", requireActionCode("VERIFICATION_CHANGE"), adminController.updateVerification);
router.patch("/verifications/:id/confirm-payment", requireActionCode("PAYMENT_CONFIRM"), adminController.confirmSubscriptionPayment);
// Pago registrado a mano por el admin (pagó por fuera o activación decidida por el equipo), con meses y motivo.
router.post("/verifications/:id/manual-payment", requireActionCode("PAYMENT_CONFIRM"), adminController.registerManualPayment);
// Bloque 151 (pedido explícito): "restablecerlo para que él pueda
// seleccionar otro diferente" — limpia el método elegido, el vendedor
// vuelve a ver el selector desde su panel.
router.patch("/verifications/:id/reset-payment-method", requireActionCode("VERIFICATION_CHANGE"), adminController.resetVerificationPaymentMethod);
// Bloque 64: "abrir para revisar" — PENDING_DOCS -> IN_REVIEW.
router.post("/verifications/:id/start-review", adminController.startVerificationReview);

// Bloque 72 (pedido explícito): archivo permanente de la documentación de
// verificación por tienda — las ramas las crea sola
// transitionVendorVerification() al llegar a VERIFIED, acá solo viven
// consulta/edición/borrado (gateado — ver deleteVerificationArchive).
router.get("/vendors/:vendorId/verification-archive", verificationArchiveController.listVerificationArchive);
// Bloque 277: ficha del responsable (datos, fotos, récord, notas e incumplimientos).
router.get("/vendors/:vendorId/representative-file", verificationArchiveController.getVendorRepresentativeFile);
router.patch("/verification-archive/:id", requireActionCode("VERIFICATION_CHANGE"), verificationArchiveController.updateVerificationArchive);
router.delete("/verification-archive/:id", requireActionCode("VERIFICATION_CHANGE"), verificationArchiveController.deleteVerificationArchive);
router.get("/verification-archive/:id/file/:type", verificationArchiveController.getVerificationArchiveFile);

// Bloque 46: Suscripciones Business — solo lectura + revocar, nunca genera
// un link de pago nuevo (eso lo sigue haciendo únicamente el propio
// vendedor, ver retryMyStripeCheckout en verification.routes.js).
router.get("/subscriptions", adminController.listSubscriptions);
router.post("/vendors/:id/revoke-business", requireActionCode("PLAN_CHANGE"), adminController.revokeBusinessPlan);
// Pasar a Regular ahora, al terminar el periodo, o anular un cambio programado.
router.post("/vendors/:id/downgrade", requireActionCode("PLAN_CHANGE"), adminController.downgradeVendorPlan);
// Bloque 52: activación manual del Plan Premium, con motivo obligatorio.
router.post("/vendors/:id/grant-business", requireActionCode("PLAN_CHANGE"), adminController.grantBusinessPlan);

// Bloque 153 (pedido explícito — "el admin debe aprobar los demás meses
// pagos"): renovaciones de suscripción mientras la tienda ya está VERIFIED.
router.get("/subscription-payments/pending", adminController.listPendingSubscriptionPayments);
router.patch("/subscription-payments/:id/confirm", requireActionCode("PAYMENT_CONFIRM"), adminController.confirmSubscriptionRenewal);
router.get("/subscription-payments", adminRefunds.listConfirmedPayments);
router.get("/subscription-payments/:id/payer-account", adminPayerAccount.revealPaymentAccount);
router.get("/verifications/:vendorId/payer-account", adminPayerAccount.revealVerificationAccount);
router.get("/subscription-payments/:id/refund-quote", adminRefunds.getRefundQuote);
router.post("/subscription-payments/:id/refund", requireActionCode("PAYMENT_REFUND"), adminRefunds.refundPayment);
router.patch("/subscription-payments/:id/take", adminController.takeSubscriptionPayment);
// Agentes de soporte: solo el administrador completo (fuera de la lista de supportScope.js).
router.get("/support-agents", supportAgents.listSupportAgents);
router.post("/support-agents", requireActionCode("SUPPORT_AGENT_MANAGE"), supportAgents.createSupportAgent);
router.patch("/support-agents/:id", requireActionCode("SUPPORT_AGENT_MANAGE"), supportAgents.updateSupportAgent);
router.delete("/support-agents/:id", requireActionCode("SUPPORT_AGENT_MANAGE"), supportAgents.deleteSupportAgent);
router.patch("/subscription-payments/:id/reject", adminController.rejectSubscriptionPayment);
// Tienda nueva: el pago está bien, pero hay datos que corregir.
router.patch("/subscription-payments/:id/return-data", adminController.returnActivationData);

// Bloque 153 (pedido explícito — "si se desea cambiar el nombre o algo o
// responsable se debe enviar la solicitud al admin para prevenir fraudes").
router.get("/change-requests", adminController.listVendorChangeRequests);
router.patch("/change-requests/:id", requireActionCode("VENDOR_CHANGE"), adminController.decideVendorChangeRequest);

router.get("/customers", adminController.listCustomers);
router.patch("/customers/:id", requireActionCode("CUSTOMER_CHANGE"), adminController.updateCustomer);
router.delete("/customers/:id", requireActionCode("DELETE_CUSTOMER"), adminController.deleteCustomer);

// Bloque 47: barra de búsqueda + campana del panel admin, y correo directo
// puntual (distinto del envío masivo de /campaigns).
router.get("/search", adminController.adminSearch);
router.get("/notifications", adminController.listAdminNotifications);
router.get("/section-counts", adminController.getSectionCounts);
// Uso del panel de las tiendas y su análisis con IA.
router.get("/usage/overview", usageController.adminUsageOverview);
router.post("/usage/insights", usageController.adminUsageInsights);
// Resumen semanal de la plataforma (el de los sábados): el admin lo puede pedir ahora mismo (Actividad > "Enviar ahora").
router.get("/weekly-summary", async (_req, res) => res.json(await adminWeeklySummaryStatus()));
router.post("/weekly-summary/send", (_req, res) => {
  if (!startManualAdminWeeklySummary()) return res.status(409).json({ error: "Ya se está preparando un resumen. Espera a que termine." });
  res.status(202).json({ started: true });
});
router.get("/vendors/:id/usage", usageController.adminVendorUsage);
router.post("/vendors/:id/usage/insights", usageController.adminVendorUsageInsights);
router.get("/vendors/:id/weekly-summary", usageController.adminGetWeeklySummary);
router.post("/vendors/:id/weekly-summary", usageController.adminSendWeeklySummary);
router.get("/support-cases", adminController.listSupportCases);
router.patch("/support-cases/:id/resolve", adminController.resolveSupportCase);
router.post("/emails", adminController.sendAdminEmail);
router.post("/emails/draft", adminController.draftVendorEmail);

// Bloque 70 (pedido explícito): historial de acciones de vendedores/clientes
// + estadísticas de uso (top vendedores/clientes por día/semana/mes).
// Tiendas eliminadas o con eliminación pendiente, con su historial completo (creación, dispositivos, eliminación).
router.get("/deleted-vendors", adminDeletedVendors.listDeletedVendors);
router.get("/deleted-vendors/:id", adminDeletedVendors.getDeletedVendor);
router.get("/vendors/:id/history", adminDeletedVendors.getVendorHistory);
router.get("/activity-log", adminController.listActivityLog);
router.get("/activity-log/stats", adminController.getActivityStats);

router.get("/suggestions", suggestionsController.listSuggestions);
router.patch("/suggestions/:id", suggestionsController.updateSuggestion);

router.get("/messages", adminController.listConversations);
router.get("/messages/:vendorId", adminController.getConversation);
router.post("/messages/:vendorId", adminController.sendConversationMessage);
router.patch("/messages/:vendorId/read", adminController.markConversationRead);

router.get("/campaigns", campaignsController.listCampaigns);
// Antes de "/campaigns/:id": cuántos recibirían la campaña con los mismos filtros que el envío (sin bajas ni cuentas en
// eliminación).
router.get("/campaigns/estimate", campaignsController.estimateCampaignRecipients);
// El código va ANTES de siteUpload (como /settings/hero-images): si falta, no queda una imagen subida sin dueño.
router.post("/campaigns", massEmailCode, siteUpload.single("image"), campaignsController.createCampaign);
router.patch("/campaigns/:id", siteUpload.single("image"), campaignsController.updateCampaign);
router.post("/campaigns/:id/resend", massEmailCode, campaignsController.resendCampaign);
router.delete("/campaigns/:id", campaignsController.deleteCampaign);

router.get("/integrations", integrationsController.listIntegrations);
router.post("/integrations", requireActionCode("CHANGE_INTEGRATION_KEY"), integrationsController.upsertIntegration);
router.post("/integrations/stripe", requireActionCode("CHANGE_INTEGRATION_KEY"), integrationsController.upsertStripeIntegration);
// Bloque 44: modelos reales que la key guardada de este proveedor puede
// usar — lista seleccionable en AdminIntegrations.jsx en vez de texto
// libre (evita typos como el que tumbó Groq con 404 model_not_found).
router.get("/integrations/:name/models", integrationsController.listProviderModels);
// Bloque 86: manda un correo de prueba real (a la cuenta del propio admin)
// con la clave de Resend ya guardada — mismo criterio de "probar contra la
// API real" que /integrations/:name/models de arriba usa para los
// proveedores de IA.
router.post("/integrations/resend/test", integrationsController.testResendIntegration);
// Bloque 90: mismo botón "Probar" pero para Gemini/Groq/NVIDIA — llama al
// modelo real configurado con un prompt trivial. Ruta literal de Resend
// arriba SIEMPRE se declara primero: Express prueba las rutas en el orden
// en que se registran, así que "/integrations/resend/test" nunca cae en
// este :name genérico aunque calce con el patrón.
router.post("/integrations/:name/test-ai", integrationsController.testAiProviderIntegration);
router.patch("/integrations/:id", requireActionCode("CHANGE_INTEGRATION_KEY"), integrationsController.toggleIntegration);

// Bloque 244: solicitudes de país/provincia escritos a mano en el registro.
// "pending-count" va ANTES de las rutas con :id para que no lo tome como id.
router.get("/location-suggestions/pending-count", locationsController.pendingLocationSuggestionsCount);
router.get("/location-suggestions", locationsController.listLocationSuggestions);
router.post("/location-suggestions/:id/approve", locationsController.approveLocationSuggestion);
router.post("/location-suggestions/:id/merge", locationsController.mergeLocationSuggestion);
router.post("/location-suggestions/:id/reject", locationsController.rejectLocationSuggestion);
router.get("/locations/countries", locationsController.listCountries);
router.post("/locations/countries", locationsController.createCountry);
// Rutas literales ANTES de la de :id — si no, Express matchea "activate-all"
// como si fuera un id y nunca llega a esta acción.
router.post("/locations/countries/seed-world", locationsController.seedWorldCountriesAction);
router.patch("/locations/countries/activate-all", locationsController.activateAllCountries);
router.patch("/locations/countries/deactivate-all", requireActionCode("CATALOG_DELETE"), locationsController.deactivateAllCountries);
router.delete("/locations/countries/bulk", requireActionCode("CATALOG_DELETE"), locationsController.bulkDeleteCountries);
router.patch("/locations/countries/:id", locationsController.updateCountry);
router.delete("/locations/countries/:id", requireActionCode("CATALOG_DELETE"), locationsController.deleteCountry);
router.get("/locations/provinces", locationsController.listProvincesForAdmin);
router.post("/locations/provinces", locationsController.createProvince);
router.patch("/locations/provinces/:id", locationsController.updateProvince);
router.delete("/locations/provinces/:id", requireActionCode("CATALOG_DELETE"), locationsController.deleteProvince);
router.get("/locations/provinces/:provinceId/municipalities", locationsController.listMunicipalitiesForAdmin);
router.post("/locations/provinces/:provinceId/municipalities", locationsController.createMunicipality);
router.patch("/locations/municipalities/:id", locationsController.updateMunicipality);
router.delete("/locations/municipalities/:id", requireActionCode("CATALOG_DELETE"), locationsController.deleteMunicipality);
router.get("/product-categories", categoriesController.listCategoriesAdmin);
router.post("/product-categories", categoriesController.createCategory);
router.patch("/product-categories/:id", categoriesController.updateCategoryAdmin);
router.delete("/product-categories/:id", requireActionCode("CATALOG_DELETE"), categoriesController.deleteCategoryAdmin);
router.get("/business-categories", businessCategoriesController.listBusinessCategoriesAdmin);
router.get("/business-categories/:id/vendors", businessCategoriesController.listBusinessCategoryVendors);
router.post("/business-categories", businessCategoriesController.createBusinessCategory);
router.patch("/business-categories/:id", businessCategoriesController.updateBusinessCategory);
router.delete("/business-categories/:id", requireActionCode("CATALOG_DELETE"), businessCategoriesController.deleteBusinessCategory);

// Bloque 96: slider de varias imágenes en el hero — agregar (una o varias
// juntas) y quitar una puntual, mismo patrón que /products/:id/images.
router.post("/settings/hero-images", requireActionCode("PLATFORM_BRANDING"), siteUpload.array("images", 6), settingsController.addHeroImages);
router.delete("/settings/hero-images", requireActionCode("PLATFORM_BRANDING"), settingsController.removeHeroImage);
// Bloque 52: reemplaza a plan-limits/plan-features (columnas pareadas
// sueltas de SiteSettings) — un plan entero (límites, interruptores,
// beneficios, nombre visible) por request, ver PlanConfig en schema.prisma.
router.get("/plan-configs", settingsController.listPlanConfigs);
router.get("/plan-configs/vendor-counts", settingsController.planVendorCounts);
router.patch("/plan-configs", requireActionCode("PLAN_CONFIG_CHANGE"), settingsController.updatePlanConfig);
// Planes dinámicos (Configuración > Planes y pagos): crear, editar, archivar con plan destino, restaurar, vista previa del
// impacto, catálogo de funciones y estadísticas por plan. Las rutas de arriba siguen hasta que la pantalla vieja migre.
// Archivar lleva su propio código (PLAN_ARCHIVE): mueve tiendas de plan en bloque. Lecturas y vista previa no piden código.
router.get("/plans", adminPlans.listPlans);
router.post("/plans", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.createPlan);
router.patch("/plans/:key", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.updatePlan);
router.post("/plans/:key/archive", requireActionCode("PLAN_ARCHIVE"), adminPlans.archivePlan);
router.post("/plans/:key/restore", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.restorePlan);
router.post("/plans/:key/preview-impact", adminPlans.previewPlanImpact);
router.get("/plan-features", adminPlans.listPlanFeatures);
router.post("/plan-features", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.createPlanFeature);
router.patch("/plan-features/:key", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.updatePlanFeature);
router.delete("/plan-features/:key", requireActionCode("PLAN_CONFIG_CHANGE"), adminPlans.deletePlanFeature);
router.get("/plan-stats", adminPlans.getPlanStats);
router.patch("/settings/product-settings", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateProductSettings);
router.patch("/settings/offer-policy", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateOfferPolicy);
// Bloque 237: política de "Venta rápida" (anuncios de clientes), misma
// sección del admin que la de Ofertas (pedido explícito del dueño).
router.patch("/settings/listing-policy", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateListingPolicy);
router.patch("/settings/review-policy", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateReviewPolicy);
router.patch("/settings/chat-widget", settingsController.updateChatWidgetSettings);
router.get("/settings/pwa", settingsController.getPwaStatus);
router.patch("/settings/pwa", settingsController.updatePwaSettings);
router.get("/settings/customer-reminders", settingsController.getCustomerRemindersStatus);
router.patch("/settings/customer-reminders", settingsController.updateCustomerRemindersSettings);
router.get("/settings/store-setup-reminder", settingsController.getStoreSetupReminder);
router.patch("/settings/store-setup-reminder", settingsController.updateStoreSetupReminder);
router.get("/agent-assistant/conversations", agentAssistantLogs.listForAdmin);
router.get("/agent-assistant/conversations/:id", agentAssistantLogs.openForAdmin);
router.get("/settings/agent-program", settingsController.getAgentProgramSettings);
router.get("/settings/order-follow-up", settingsController.getOrderFollowUpSettings);
router.patch("/settings/order-follow-up", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateOrderFollowUpSettings);
router.patch("/settings/maintenance", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateMaintenance);
router.patch("/settings/branding", requireActionCode("PLATFORM_BRANDING"), settingsController.updateBranding);
router.patch("/settings/cup-payment", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateCupPaymentSettings);
// Monedas y formas de pago editables (ver lib/catalog.js).
router.get("/catalog", catalogController.listCatalog);
// Historial de una cuenta (también eliminadas), para valorar una eliminación o un reclamo.
router.get("/users/:id/history", userHistoryController.getUserHistory);
router.post("/catalog", requireActionCode("PLATFORM_SETTINGS"), catalogController.createCatalogOption);
router.patch("/catalog/:id", requireActionCode("PLATFORM_SETTINGS"), catalogController.updateCatalogOption);
router.delete("/catalog/:id", requireActionCode("PLATFORM_SETTINGS"), catalogController.deleteCatalogOption);
router.patch("/settings/product-badges", requireActionCode("PLATFORM_SETTINGS"), settingsController.updateProductBadgeSettings);

// Bloque 46: anuncios programados (banners públicos) — mismo mecanismo de
// subida que hero-image arriba (siteUpload), imagen opcional.
router.get("/announcements", announcementsController.listAnnouncementsAdmin);
router.post("/announcements", siteUpload.single("image"), announcementsController.createAnnouncement);
router.patch("/announcements/:id", siteUpload.single("image"), announcementsController.updateAnnouncement);
router.delete("/announcements/:id", announcementsController.deleteAnnouncement);

// Bloque 43: modelo editable por proveedor de IA (AdminIntegrations.jsx).
// Bloque 246: asistente de negocio (solo lectura) del admin.
router.get("/knowledge", platformKnowledge.listAll);
router.post("/knowledge/learn", platformKnowledge.learnNow);
router.post("/knowledge", platformKnowledge.createNote);
router.patch("/knowledge/:id", platformKnowledge.updateEntry);
router.delete("/knowledge/:id", platformKnowledge.removeNote);
router.get("/business-assistant", businessAssistantController.getAdminAssistant);
router.post("/business-assistant", assistantRateLimit, businessAssistantController.askAdminAssistant);
router.get("/business-assistant/conversations/:id", businessAssistantController.openAdminConversation);
router.delete("/business-assistant/conversations/:id", businessAssistantController.deleteAdminConversation);
router.delete("/business-assistant", businessAssistantController.clearAdminAssistant);
router.get("/ai-models", aiModelsController.listAiModels);
router.get("/ai-quota", aiModelsController.getAiQuota);
router.post("/ai-models", aiModelsController.addAiModel);
router.patch("/ai-models/:id", aiModelsController.updateAiModel);
router.post("/ai-models/:id/move", aiModelsController.moveAiModel);
router.delete("/ai-models/:id", aiModelsController.deleteAiModel);
// Bloque 238: estado real (healthy/down/inactive) de cada proveedor de IA,
// para la línea de estado chica en AdminIntegrations.jsx.
router.get("/ai-provider-health", settingsController.getAdminAiProviderHealth);

// Bloque 48: páginas legales/ayuda editables (AdminPages.jsx, AdminContacto.jsx, AdminAyuda.jsx).
router.get("/static-pages", staticPagesController.listStaticPagesAdmin);
router.put("/static-pages/:slug", staticPagesController.updateStaticPage);

// Bloque 53: preguntas frecuentes — sección propia, separada de "Páginas".
router.get("/faq", faqController.listAdminFaqs);
router.post("/faq/batch", faqController.batchCreateFaqs);
router.post("/faq", faqController.createFaq);
router.patch("/faq/:id", faqController.updateFaq);
router.delete("/faq/:id", faqController.deleteFaq);

// Auditoría de seguridad: el admin no tenía ninguna supervisión sobre
// códigos de descuento ni ofertas de tienda de los vendedores (Bloque 52) —
// mismas reglas que ya aplica el propio vendedor (activar/desactivar
// siempre permitido; eliminar un código solo si nunca se usó), solo que
// sobre CUALQUIER vendedor, sin tener que entrar a Prisma Studio.
router.get("/discount-codes", discountCodesController.listAllDiscountCodesAdmin);
router.patch("/discount-codes/:id/active", requireActionCode("VENDOR_CHANGE"), discountCodesController.setDiscountCodeActiveAdmin);
router.delete("/discount-codes/:id", requireActionCode("VENDOR_CHANGE"), discountCodesController.deleteDiscountCodeAdmin);
router.get("/store-offers", storeOffersController.listAllStoreOffersAdmin);
router.patch("/store-offers/:id/active", requireActionCode("VENDOR_CHANGE"), storeOffersController.setStoreOfferActiveAdmin);

// Bloque 22: moderación de comentarios — el vendedor no tiene acceso a
// ninguna de estas tres (ver vendors.routes.js para lo que sí puede: listar
// los suyos y responder).
router.get("/reviews", reviewsController.listAllReviews);
// Una sola reseña: el aviso de reporte enlaza con ?review=id y puede no estar en la página cargada.
router.get("/reviews/:id", reviewsController.getAdminReview);
router.patch("/reviews/:id/reply", reviewsController.adminReplyToReview);
router.patch("/reviews/:id/hidden", requireActionCode("CONTENT_MODERATION"), reviewsController.setReviewHidden);
router.patch("/reviews/:id/resolve-report", requireActionCode("CONTENT_MODERATION"), reviewsController.resolveReviewReport);
router.delete("/reviews/:id", requireActionCode("CONTENT_MODERATION"), reviewsController.deleteReview);

// Bloque 33: rutas literales ANTES de ":id/resolve" no hacen falta acá (no
// hay colisión con "unresolved-count", que es un path fijo distinto).
router.get("/errors", errorLogsController.listErrorLogs);
router.get("/errors/unresolved-count", errorLogsController.getUnresolvedErrorCount);
router.patch("/errors/:id/resolve", errorLogsController.resolveErrorLog);
// Tickets de errores visuales que mandan las tiendas (captura, consola y actividad).
router.get("/support-tickets", supportTickets.adminListTickets);
router.get("/support-tickets/:id", supportTickets.adminGetTicket);
router.get("/support-tickets/:id/screenshot", supportTickets.adminTicketScreenshot);
router.post("/support-tickets/:id/reply", supportTickets.adminReplyTicket);

// Bloque 51: sección "Ofertas" del panel admin — a diferencia de
// offers.routes.js (vendedor), acá se permite contentType HTML y moderar
// cualquier oferta (propia o de un vendedor).
router.get("/offers", adminOffersController.listAllOffers);
router.post("/offers", offerUpload.single("image"), adminOffersController.createAdminOffer);
router.patch("/offers/:id", offerUpload.single("image"), adminOffersController.updateAdminOffer);
router.delete("/offers/:id", adminOffersController.deleteAdminOffer);

// Bloque 194 (pedido explícito — "ofertas autodirigidas... para clientes o
// para vendedores... por email o... popup, o ambas... a vendedores en
// específico"): montadas acá mismo, junto a /offers y /campaigns de
// arriba (mismo criterio — sin router propio para el lado admin), con
// siteUpload para la imagen opcional (mismo middleware que /campaigns).
router.get("/targeted-offers", targetedOffersController.listAdminTargetedOffers);
// Crear pide el código aunque sea solo popup: el cuerpo llega en multipart y antes de siteUpload no se sabe si manda correo.
router.post("/targeted-offers", massEmailCode, siteUpload.single("image"), targetedOffersController.createTargetedOffer);
router.patch("/targeted-offers/:id", siteUpload.single("image"), targetedOffersController.updateTargetedOffer);
router.post("/targeted-offers/:id/resend-email", massEmailCode, targetedOffersController.resendTargetedOfferEmail);
router.delete("/targeted-offers/:id", targetedOffersController.deleteTargetedOffer);

// Bloque 37: revisión de conversaciones reales + ejemplos curados de
// entrenamiento (ver chatTraining.controller.js).
router.get("/chat-review/conversations", chatTrainingController.listRecentConversations);
router.get("/chat-review/log", chatTrainingController.listChatLog);
router.get("/chat-review/examples", chatTrainingController.listTrainingExamples);
router.post("/chat-review/examples", chatTrainingController.createTrainingExample);
router.patch("/chat-review/examples/:id", chatTrainingController.toggleTrainingExample);
router.delete("/chat-review/examples/:id", chatTrainingController.deleteTrainingExample);

// WhatsApp de la plataforma: vincular con código o QR, ajustes e historial. Vincular, desvincular y la prueba piden el código
// de acción: son las que abren o cierran la sesión del número, o le escriben a un número cualquiera.
router.get("/whatsapp", adminWhatsapp.getWhatsappStatus);
router.get("/whatsapp/messages", adminWhatsapp.listWhatsappMessages);
router.post("/whatsapp/link", requireActionCode("WHATSAPP_LINK"), adminWhatsapp.linkWhatsapp);
router.post("/whatsapp/cancel", adminWhatsapp.cancelWhatsappLink);
router.post("/whatsapp/unlink", requireActionCode("WHATSAPP_LINK"), adminWhatsapp.unlinkWhatsapp);
router.post("/whatsapp/test", requireActionCode("WHATSAPP_LINK"), adminWhatsapp.sendWhatsappTest);
router.patch("/whatsapp/settings", adminWhatsapp.updateWhatsappSettings);
// Tiendas con avisos por WhatsApp: lista y activar o apagar a mano.
router.get("/whatsapp/vendors", adminWhatsapp.listWhatsappVendors);
router.post("/whatsapp/vendors/:id/activate", adminWhatsapp.activateVendorWhatsapp);
router.post("/whatsapp/vendors/:id/deactivate", adminWhatsapp.deactivateVendorWhatsapp);
// Mensaje a tiendas por WhatsApp (masivo): vista previa sin enviar, envío con código, historial y detener lo pendiente.
router.post("/whatsapp/broadcast/preview", adminWhatsapp.previewBroadcast);
router.post("/whatsapp/broadcast", requireActionCode("MASS_WHATSAPP"), adminWhatsapp.sendBroadcast);
router.get("/whatsapp/broadcasts", adminWhatsapp.listBroadcasts);
router.post("/whatsapp/broadcasts/:batch/cancel", adminWhatsapp.cancelBroadcast);

// Avisos dentro del panel de las tiendas (pop-up con HTML, fechas y máximo de veces por tienda).
router.get("/vendor-notices", vendorPanelNotices.listNotices);
router.post("/vendor-notices", vendorPanelNotices.createNotice);
router.patch("/vendor-notices/:id", vendorPanelNotices.updateNotice);
router.delete("/vendor-notices/:id", vendorPanelNotices.deleteNotice);

export default router;
