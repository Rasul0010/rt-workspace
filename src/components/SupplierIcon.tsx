/** «Поставщики»: a hand that gives a box of goods. Drawn in the same line as the other icons of the menu. */
export default function SupplierIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="1.5" width="9" height="7" rx="1.2" />
      <path d="M13.5 1.5v3" />
      <path d="M11 15.5h2a2 2 0 1 0 0-4h-3c-.6 0-1.1.2-1.4.6L3 17.5" />
      <path d="m7 21.5 1.6-1.4c.3-.4.8-.6 1.4-.6h4c1.1 0 2.1-.4 2.8-1.2l4.6-4.4a2 2 0 0 0-2.75-2.91l-4.2 3.9" />
      <path d="m2 16.5 6 6" />
    </svg>
  );
}
