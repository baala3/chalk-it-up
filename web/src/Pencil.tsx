/** The pencil, with its tip at 0, 0. */
export function Pencil({ colour }: { colour: string }) {
  return (
    <>
      <path d="M0 0 L-4 -13 L4 -13 Z" className="pen-ink" fill={colour} />
      <path d="M-5 -13 H5 L8 -24 H-8 Z" fill="#cbd5e1" />
      <rect x="-8" y="-92" width="16" height="68" rx="3" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.5" />
      <rect x="-8" y="-72" width="16" height="30" fill="#1e2a4a" />
    </>
  )
}
