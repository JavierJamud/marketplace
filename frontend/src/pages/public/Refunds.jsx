import { Link } from "react-router-dom";
import { useStaticPage } from "../../lib/useStaticPage.js";
import { usePlatformSettings } from "../../lib/usePlatformSettings.js";
import { Breadcrumbs } from "../../components/Breadcrumbs.jsx";
import { Skeleton, SkeletonGroup } from "../../components/ui/Skeleton.jsx";

// Fecha del texto predeterminado de abajo: se cambia a mano cada vez que se edita buildSections.
const DEFAULT_UPDATED = "diciembre de 2026";

// Política de reembolso de los planes de las tiendas. Los números (48 horas, mes empezado, precio de lista) son los mismos que aplica
// el cálculo del servidor (services/refund.service.js): si se cambia uno, se cambia el otro.
const buildSections = (siteName) => [
  {
    title: "1. Qué cubre esta política",
    body: `Solo lo que una tienda paga a ${siteName} por su plan (uno o varios meses por adelantado). Si compraste un producto en una tienda, el reembolso lo decide y lo paga esa tienda: sus condiciones están en su página, en cada producto y en el detalle de tu pedido.`,
  },
  {
    title: "2. Pago que todavía no empezó",
    body: "Si el pago ya está aprobado pero el plan aún no empezó (porque faltan datos obligatorios de la tienda, o porque es un pago adelantado que empieza cuando termina el periodo actual), se devuelve completo.",
  },
  {
    title: "3. Primeras 48 horas",
    body: "Si pides el reembolso dentro de las primeras 48 horas desde que empezó tu plan y tu tienda no ha recibido ningún pedido, te devolvemos el pago completo.",
  },
  {
    title: "4. Meses prepagados que no has usado",
    body: "Pasado ese plazo, el mes en curso y los meses que ya empezaron no se devuelven, y se cuentan al precio mensual sin descuento por pagar varios meses. Se te devuelve el resto: lo que pagaste menos los meses empezados a precio de lista. Si todo lo pagado ya empezó, no queda saldo por devolver.",
  },
  {
    title: "5. Cuándo no hay reembolso",
    body: `No hay reembolso si ${siteName} suspendió o eliminó la tienda por incumplir los términos de uso, ni de un plan que ya terminó. Tampoco cuando la tienda pierde el plan por no renovarlo a tiempo: lo ya usado ya se usó.`,
  },
  {
    title: "6. Qué pasa con tu plan al reembolsar",
    body: "Si se devuelve lo que aún no empezó, tu plan sigue hasta el final del último mes ya empezado. Si se devuelve todo, el plan termina ese día y la tienda queda suspendida, sin insignia ni funciones del plan, hasta que pagues un plan de nuevo.",
  },
  {
    title: "7. Cómo se pide y cómo se devuelve",
    body: (
      <>
        Escríbenos desde tu panel o por la página de{" "}
        <Link to="/contacto" className="font-semibold text-tertiary-accent underline underline-offset-2 hover:text-tertiary">
          contacto
        </Link>{" "}
        indicando tu tienda y el pago. El equipo revisa tu caso, te dice cuánto corresponde y lo devuelve por la misma vía con la que pagaste: a tu tarjeta si fue con tarjeta (Stripe), o a la cuenta o tarjeta que indicaste al pagar si fue por transferencia en CUP.
      </>
    ),
  },
  {
    title: "8. Qué datos del pago guardamos",
    body: `Para poder devolverte el dinero y llevar las cuentas claras, ${siteName} guarda los datos que indicas al pagar por transferencia (nombre, cuenta o tarjeta de origen, teléfono y comprobante). Si pagas con tarjeta, los datos de la tarjeta los guarda Stripe, no ${siteName}; aquí solo quedan las referencias del cobro.`,
  },
];

function RefundsSkeleton() {
  return (
    <SkeletonGroup label="Cargando la política de reembolso" className="flex flex-col gap-8">
      <div>
        <Skeleton width="60%" height={32} />
        <Skeleton width="40%" height={16} className="mt-3" />
      </div>
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i}>
          <Skeleton width={`${45 - (i % 2) * 10}%`} height={22} />
          <Skeleton count={3} height={14} className="mt-2" />
        </div>
      ))}
    </SkeletonGroup>
  );
}

// Si el administrador guardó su propio texto desde Admin > Páginas, se muestra ese (ya limpio en el servidor) en vez del de abajo.
export default function Refunds() {
  const { siteName } = usePlatformSettings();
  const { htmlContent, isLoading } = useStaticPage("reembolsos");
  const crumbs = [{ label: "Política de reembolso" }];

  if (isLoading) {
    return (
      <div className="container-app max-w-[820px] py-14">
        <Breadcrumbs className="mb-4" items={crumbs} />
        <RefundsSkeleton />
      </div>
    );
  }
  if (htmlContent) {
    return (
      <div className="container-app max-w-[820px] py-14">
        <Breadcrumbs className="mb-4" items={crumbs} />
        <div className="prose-static" dangerouslySetInnerHTML={{ __html: htmlContent }} />
      </div>
    );
  }
  return (
    <div className="container-app max-w-[820px] py-14">
      <Breadcrumbs className="mb-2" items={crumbs} />
      <h1 className="mb-2 font-display text-headline-lg-mobile text-on-surface md:text-headline-lg">Política de reembolso</h1>
      <p className="mb-10 text-body-md text-on-surface-variant">Última actualización: {DEFAULT_UPDATED}.</p>
      <div className="flex flex-col gap-8">
        {buildSections(siteName).map((s) => (
          <section key={s.title}>
            <h2 className="mb-2 font-display text-title-lg text-on-surface">{s.title}</h2>
            <p className="text-[14.5px] leading-[23px] text-on-surface-variant">{s.body}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
