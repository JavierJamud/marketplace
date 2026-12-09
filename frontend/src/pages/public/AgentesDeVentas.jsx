import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, BadgeCheck, Banknote, Bot, CalendarCheck, ChevronDown, Hash, Share2, Store, UserCheck, EyeOff } from "lucide-react";
import { api } from "../../lib/api.js";
import { imgUrl } from "../../lib/imgUrl.js";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";

// Página pública del programa de agentes de ventas (/agentes-de-ventas). Enlazada desde el pie y desde el botón de cada tienda.
// Es informativa y general: no muestra datos de ninguna tienda en particular (solo los logos de tiendas ya publicadas, como
// portada). El `?tienda=` que trae el botón de una tienda se pasa tal cual al registro, sin mostrarse aquí.

const STEPS = [
  [UserCheck, "Crea tu cuenta", "Tus datos, tu WhatsApp y una verificación de identidad. Se hace una vez."],
  [Store, "Pide trabajar con una tienda", "La tienda te aprueba y te dice cuánto te paga por cada venta."],
  [Share2, "Comparte y cobra", "Compartes sus productos con tu código. Cuando se entrega el pedido, la comisión es tuya."],
];

const PERKS = [
  [Hash, "Un solo código para todas las tiendas", "Tu cliente lo escribe al comprar y el pedido queda a tu nombre, sin pagar de más."],
  [EyeOff, "Ves lo que ganas por cada pedido", "Solo tu comisión. Nunca el total del pedido ni los datos del cliente."],
  [CalendarCheck, "Cobras a cada tienda los sábados", "Cada tienda te paga con su método y su moneda. Pides tu dinero a la tienda que quieras."],
  [Bot, "Un asistente de IA para vender", "El mismo chat que usan las tiendas, para resolver dudas de sus productos."],
];

const RULES = [
  ["¿Cuánto me pagan?", "Lo define cada tienda al aprobarte: un porcentaje de lo que vendes o un monto fijo por venta. No hay mínimo ni máximo: cada tienda fija el suyo, y puede ser distinto en cada una. Con un porcentaje, ves cuánto ganas por cada unidad de cada producto. Lo ves antes de empezar."],
  ["¿Cómo y cuándo cobro?", "Cada tienda te paga con su moneda y su método (por ejemplo Zelle en USD, o CUP en efectivo o por transferencia). Ves lo que llevas con cada tienda y los sábados, hora de Cuba, le pides ese monto a esa tienda, completo o una parte. Tras la entrega, la comisión espera los días de garantía de la tienda por si el cliente reclama."],
  ["¿Qué ven las tiendas de mí?", "La tienda a la que solicitas ve tus datos y tu verificación de identidad para decidir. Son privados: no los ven las demás tiendas."],
  ["¿Qué no puedo hacer?", "Usar tu propio código para comprar, usar datos de otra persona o prometer lo que la tienda no ofrece. Todo queda registrado y una tienda puede pausar a un agente que incumpla."],
];

const NOTICES = [
  [Banknote, "Venta con tu código", "Comisión ganada: +1.50 USD"],
  [BadgeCheck, "Una tienda te aprobó", "Ya puedes compartir sus productos"],
  [CalendarCheck, "Es sábado", "Pide tu dinero a la tienda"],
];

function Reveal({ children, delay = 0, className = "" }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      className={className}
      initial={reduce ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ duration: 0.45, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  );
}

// Icono que flota despacio; con "reducir movimiento" se queda quieto.
function FloatIcon({ icon: Icon, className = "", delay = 0 }) {
  const reduce = useReducedMotion();
  return (
    <motion.span
      animate={reduce ? undefined : { y: [0, -6, 0] }}
      transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut", delay }}
      className={`flex h-12 w-12 items-center justify-center rounded-2xl ${className}`}
    >
      <Icon className="h-6 w-6" aria-hidden="true" />
    </motion.span>
  );
}

// Teléfono con los avisos que recibe un agente, uno tras otro. Ejemplo ilustrativo, sin datos reales.
function PhoneNotices() {
  const reduce = useReducedMotion();
  const [i, setI] = useState(0);
  useEffect(() => {
    if (reduce) return undefined;
    const id = setInterval(() => setI((n) => (n + 1) % NOTICES.length), 2600);
    return () => clearInterval(id);
  }, [reduce]);
  const [Icon, title, text] = NOTICES[i];
  return (
    <div className="relative mx-auto w-[260px]" aria-hidden="true">
      <div className="rounded-[2.6rem] border-[9px] border-[#1c2a3a] bg-gradient-to-b from-tertiary-container to-primary-container px-4 pb-8 pt-4 shadow-2xl">
        <div className="mx-auto mb-6 h-5 w-24 rounded-full bg-[#1c2a3a]" />
        <p className="text-center text-[13px] font-semibold text-white/70">Hoy</p>
        <p className="text-center font-display text-[54px] font-extrabold leading-none text-white">9:41</p>
        <div className="mt-10 h-[84px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={i}
              initial={reduce ? false : { opacity: 0, y: 24, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -16 }}
              transition={{ duration: 0.35 }}
              className="flex items-center gap-3 rounded-2xl bg-white/95 p-3 shadow-lg"
            >
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-secondary-container text-on-secondary-container">
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0 text-left">
                <span className="block text-[13px] font-extrabold text-on-surface">{title}</span>
                <span className="block text-[12px] leading-4 text-on-surface-variant">{text}</span>
              </span>
            </motion.div>
          </AnimatePresence>
        </div>
        <div className="mx-auto mt-16 h-1 w-20 rounded-full bg-white/40" />
      </div>
      <motion.span
        animate={reduce ? undefined : { y: [0, -10, 0], rotate: [0, 6, 0] }}
        transition={{ duration: 4, repeat: Infinity, ease: "easeInOut" }}
        className="absolute -right-8 top-16 flex h-14 w-14 items-center justify-center rounded-2xl bg-secondary-container text-on-secondary-container shadow-xl"
      >
        <Banknote className="h-7 w-7" />
      </motion.span>
      <motion.span
        animate={reduce ? undefined : { y: [0, 10, 0], rotate: [0, -6, 0] }}
        transition={{ duration: 4.6, repeat: Infinity, ease: "easeInOut", delay: 0.6 }}
        className="absolute -left-8 bottom-28 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-primary shadow-xl"
      >
        <Hash className="h-6 w-6" />
      </motion.span>
    </div>
  );
}

// Logos de tiendas ya publicadas, pasando en bucle. Solo portada: logo y nombre.
function StoresStrip() {
  const reduce = useReducedMotion();
  const { data } = useQuery({
    queryKey: ["agent-landing-stores"],
    // Primero las verificadas; si son pocas, las demás tiendas publicadas.
    queryFn: async () => {
      const verified = (await api.get("/vendors", { params: { isVerified: true } })).data.vendors ?? [];
      if (verified.filter((s) => s.logoUrl).length >= 3) return verified;
      return (await api.get("/vendors")).data.vendors ?? [];
    },
    staleTime: 10 * 60 * 1000,
  });
  const stores = (data ?? []).filter((s) => s.logoUrl).slice(0, 12);
  if (stores.length < 3) return null;
  const row = [...stores, ...stores];
  return (
    <section className="overflow-hidden border-y border-surface-container-high bg-surface-container-lowest py-5" aria-label="Tiendas que ya venden en la plataforma">
      <p className="container-app mb-3 text-[12.5px] font-bold uppercase tracking-wide text-outline">Tiendas que ya venden aquí</p>
      <motion.div
        className="flex w-max gap-3"
        animate={reduce ? undefined : { x: ["0%", "-50%"] }}
        transition={{ duration: stores.length * 4, repeat: Infinity, ease: "linear" }}
      >
        {row.map((s, n) => (
          <span key={`${s.id}-${n}`} className="flex flex-shrink-0 items-center gap-2.5 rounded-full border border-surface-container-high bg-surface px-3 py-1.5">
            <img src={imgUrl(s.logoUrl)} alt="" loading="lazy" className="h-8 w-8 rounded-full object-cover" />
            <span className="text-[13.5px] font-semibold text-on-surface">{s.companyName}</span>
          </span>
        ))}
      </motion.div>
    </section>
  );
}

// Cómo se ve lo que el agente comparte: el logo y nombre de la tienda, su código y su nombre. Ejemplo con datos de muestra.
function SharePreview() {
  return (
    <div className="mx-auto w-full max-w-[320px] overflow-hidden rounded-3xl bg-white shadow-2xl">
      <div className="flex aspect-square flex-col items-center justify-center gap-3 bg-secondary-container px-6 text-center">
        <span className="flex h-20 w-20 items-center justify-center rounded-full bg-primary text-secondary-container shadow">
          <Store className="h-9 w-9" />
        </span>
        <p className="font-display text-[22px] font-extrabold leading-tight text-on-secondary-container">Nombre de la tienda</p>
        <p className="text-[14px] font-semibold text-on-secondary-container/80">Te atiende tu agente de ventas</p>
        <span className="rounded-full bg-primary px-4 py-1.5 text-[13px] font-bold tracking-wide text-white">Código AG-0000</span>
      </div>
      <p className="px-5 py-3 text-[12px] text-outline">Así se ve el enlace que compartes. Ejemplo.</p>
    </div>
  );
}

export default function AgentesDeVentas() {
  const { siteName } = usePlatformSettings();
  const [params] = useSearchParams();
  const slug = (params.get("tienda") ?? "").trim().toLowerCase().slice(0, 80).replace(/[^a-z0-9-]/g, "");
  const registerTo = `/agentes/registro${slug ? `?tienda=${slug}` : ""}`;

  return (
    <div className="bg-surface">
      <section className="overflow-hidden bg-primary">
        <div className="container-app grid items-center gap-12 py-12 md:grid-cols-[1.2fr_1fr] md:py-20">
          <div>
            <motion.h1
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5 }}
              className="font-display text-[34px] font-extrabold leading-[1.1] tracking-tight text-white md:text-[46px]"
            >
              Vende lo de las tiendas y gana por cada venta
            </motion.h1>
            <p className="mt-4 max-w-[480px] text-[16px] leading-[26px] text-on-primary-container">
              Comparte los productos de las tiendas de {siteName} con tu código. Cuando tu cliente compra, la comisión es tuya.
            </p>
            <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link to={registerTo} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-secondary-container px-6 text-[15px] font-bold text-on-secondary-container transition-all hover:brightness-95">
                Crear mi cuenta de agente <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link to="/agentes/ingresar" className="inline-flex min-h-12 items-center justify-center px-3 text-[14.5px] font-semibold text-white hover:underline">
                Ya tengo cuenta
              </Link>
            </div>
          </div>
          <PhoneNotices />
        </div>
      </section>

      <StoresStrip />

      <section className="container-app py-14 md:py-20">
        <Reveal>
          <h2 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface md:text-[32px]">Empiezas en tres pasos</h2>
        </Reveal>
        <ol className="mt-8 grid gap-8 md:grid-cols-3">
          {STEPS.map(([Icon, title, text], i) => (
            <Reveal key={title} delay={i * 0.07}>
              <li>
                <div className="flex items-center gap-3">
                  <FloatIcon icon={Icon} delay={i * 0.4} className="bg-primary text-secondary-container" />
                  <span className="font-display text-[44px] font-extrabold leading-none text-secondary-container">{i + 1}</span>
                </div>
                <h3 className="mt-3 text-[18px] font-bold text-on-surface">{title}</h3>
                <p className="mt-1 text-[14.5px] leading-[22px] text-on-surface-variant">{text}</p>
              </li>
            </Reveal>
          ))}
        </ol>
      </section>

      <section className="bg-surface-container-low">
        <div className="container-app grid items-center gap-10 py-14 md:grid-cols-2 md:py-20">
          <Reveal>
            <h2 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface md:text-[32px]">Tu enlace lleva tu nombre y tu código</h2>
            <p className="mt-3 max-w-[460px] text-[15px] leading-[24px] text-on-surface-variant">
              Cuando compartes una tienda o un producto, la vista previa muestra el logo de la tienda, tu nombre y tu código. Quien lo abre sabe quién lo atiende y tú no pierdes ninguna venta.
            </p>
          </Reveal>
          <Reveal delay={0.1}>
            <SharePreview />
          </Reveal>
        </div>
      </section>

      <section className="container-app py-14 md:py-20">
        <Reveal>
          <h2 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface md:text-[32px]">Lo que ganas como agente</h2>
        </Reveal>
        <dl className="mt-8 grid gap-8 sm:grid-cols-2">
          {PERKS.map(([Icon, title, text], i) => (
            <Reveal key={title} delay={i * 0.06}>
              <div className="flex gap-4">
                <FloatIcon icon={Icon} delay={i * 0.3} className="flex-shrink-0 bg-secondary-container text-on-secondary-container" />
                <div>
                  <dt className="text-[17px] font-bold text-on-surface">{title}</dt>
                  <dd className="mt-1 text-[14.5px] leading-[22px] text-on-surface-variant">{text}</dd>
                </div>
              </div>
            </Reveal>
          ))}
        </dl>
      </section>

      <section className="bg-surface-container-low">
        <div className="container-app py-14 md:py-20">
          <Reveal>
            <h2 className="font-display text-[26px] font-extrabold tracking-tight text-on-surface md:text-[32px]">Reglas del programa</h2>
          </Reveal>
          <div className="mt-6 max-w-[760px] divide-y divide-surface-container-high border-y border-surface-container-high">
            {RULES.map(([q, a]) => (
              <details key={q} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-3 text-[15px] font-bold text-on-surface [&::-webkit-details-marker]:hidden">
                  {q}
                  <ChevronDown className="h-4 w-4 flex-shrink-0 text-outline transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="pb-4 text-[14px] leading-[22px] text-on-surface-variant">{a}</p>
              </details>
            ))}
          </div>
          <p className="mt-4 max-w-[760px] text-[13px] text-outline">
            Al crear tu cuenta aceptas estas reglas, los <Link to="/terminos" className="font-semibold text-tertiary-accent hover:underline">términos y condiciones</Link> y la <Link to="/privacidad" className="font-semibold text-tertiary-accent hover:underline">política de privacidad</Link>.
          </p>
        </div>
      </section>

      <section className="container-app py-16">
        <div className="flex flex-col items-start justify-between gap-5 rounded-3xl bg-primary p-7 md:flex-row md:items-center md:p-9">
          <div>
            <h2 className="font-display text-[24px] font-extrabold text-white md:text-[28px]">Crea tu cuenta de agente</h2>
            <p className="mt-1.5 text-[14.5px] text-on-primary-container">Es gratis. Solo ganas cuando se vende.</p>
          </div>
          <Link to={registerTo} className="inline-flex min-h-12 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-secondary-container px-6 text-[15px] font-bold text-on-secondary-container transition-all hover:brightness-95">
            Crear mi cuenta de agente <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>
      </section>
    </div>
  );
}
