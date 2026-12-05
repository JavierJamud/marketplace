import { motion, useReducedMotion } from "motion/react";

// Icono de escanear con la línea de luz que sube y baja entre las cuatro esquinas. Es el mismo trazo fino que lucide-react
// (24x24, esquinas redondeadas) para que combine con el resto de iconos. Con "reducir movimiento" la línea queda quieta.
export function ScanIcon({ className = "h-4 w-4", animate = true }) {
  const still = useReducedMotion() || !animate;
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <motion.path d="M7 12h10" animate={still ? undefined : { y: [-4, 4, -4] }} transition={{ duration: 1.8, ease: "easeInOut", repeat: Infinity }} />
    </svg>
  );
}
