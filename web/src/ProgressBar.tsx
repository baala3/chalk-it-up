import type { Part } from './lesson'

/** Like a video's, divided into the steps of the lesson. Picking one carries on from there. */
export function ProgressBar({ parts, onJump }: { parts: Part[]; onJump: (index: number) => void }) {
  const at = Math.max(0, parts.findLastIndex(({ done }) => done > 0))
  const last = parts.findLastIndex(({ ready }) => ready)
  if (last < 0) return <div className="progress" />

  const keys: Record<string, number> = {
    ArrowLeft: at - 1,
    ArrowRight: at + 1,
    Home: 0,
    End: last,
  }
  return (
    <div
      className="progress"
      role="slider"
      tabIndex={0}
      aria-label="Progress"
      aria-valuemin={1}
      aria-valuemax={parts.length}
      aria-valuenow={at + 1}
      aria-valuetext={`Part ${at + 1} of ${parts.length}`}
      onKeyDown={(event) => {
        if (!(event.key in keys)) return
        event.preventDefault()
        onJump(Math.min(last, Math.max(0, keys[event.key])))
      }}
    >
      {parts.map(({ say, seconds, ready, done }, i) => (
        <div
          key={i}
          className={ready ? 'part ready' : 'part'}
          style={{ flexGrow: seconds }}
          title={say}
          onClick={() => ready && onJump(i)}
        >
          <div className="track">
            <div className="done" style={{ width: `${done * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}
