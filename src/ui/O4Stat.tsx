import type React from 'react'
export function Stat({ name, children, unit }: { name: string; children: React.ReactNode; unit?: string }) {
  return (
    <div className="o-stat">
      <small>{name}</small>
      <div>
        <b>{children}</b>
        {unit && <span>{unit}</span>}
      </div>
    </div>
  )
}
