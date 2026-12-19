import { Pencil } from './Pencil'

/** Round the bubble, just outside it, clockwise from the middle of its top. */
const ROUND = 'M142 -5 H261 A28 28 0 0 1 261 51 H23 A28 28 0 0 1 23 -5 Z'

/** Says that something is on its way, with the pencil going round it. The caption tells screen readers. */
export function Working({ children }: { children: string }) {
  return (
    <div className="working" aria-hidden="true">
      {children}
      <svg viewBox="0 0 284 46">
        {/* A length of 100, whatever it really is, so the ink keeps up with the pencil */}
        <path className="trail" d={ROUND} pathLength={100} />
        <g className="circling" style={{ offsetPath: `path('${ROUND}')` }}>
          <g transform="rotate(38) scale(0.5)">
            <Pencil colour="#1d64c8" />
          </g>
        </g>
      </svg>
    </div>
  )
}
