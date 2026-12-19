import { BUBBLE, OUTLINE, trailAt } from './board/bubble'
import type { Engine } from './board/engine'

/** Says that something is on its way, with the pen going round it. The caption tells screen readers. */
export function Working({ engine, children }: { engine: Engine; children: string }) {
  const { length, start } = trailAt(engine.round)
  return (
    <div
      className="working"
      aria-hidden="true"
      style={{ ...BUBBLE, left: (engine.pixels - BUBBLE.width) / 2, opacity: engine.bubble }}
    >
      {children}
      <svg viewBox={`0 0 ${BUBBLE.width} ${BUBBLE.height}`}>
        {/* A length of 1, whatever it really is, so the ink keeps up with the pen */}
        {length > 0 && (
          <path
            className="trail"
            d={OUTLINE}
            pathLength={1}
            strokeDasharray={`${length} ${1 - length}`}
            strokeDashoffset={-start}
          />
        )}
      </svg>
    </div>
  )
}
