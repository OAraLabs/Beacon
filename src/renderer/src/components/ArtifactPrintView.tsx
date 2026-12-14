import { useEffect, useRef, useState } from 'react'
import type { ArtifactPrintJob } from '@shared/ipc'
import { WikiPageBody } from './WikiPageBody'

/**
 * Hidden `#artifact-print` surface used exclusively by `renderArtifactPdf` in main.
 * Keeps HTML artifacts inside `<iframe sandbox="allow-scripts">` (opaque origin) and renders
 * Markdown exports with Beacon's native `WikiPageBody` renderer.
 */
export function ArtifactPrintView() {
  const [job, setJob] = useState<ArtifactPrintJob | null>(null)
  const signaledRef = useRef(false)

  const signalReady = (): void => {
    if (signaledRef.current) return
    signaledRef.current = true
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.beacon?.artifacts.signalPrintReady()
      })
    })
  }

  useEffect(() => {
    let alive = true
    void window.beacon?.artifacts
      .getPrintJob()
      .then((res) => {
        if (!alive) return
        setJob(res)
        if (!res || res.kind === 'markdown') {
          signalReady()
        }
      })
      .catch(() => {
        if (alive) signalReady()
      })
    return () => {
      alive = false
    }
  }, [])

  if (!job) return null

  if (job.kind === 'markdown') {
    return (
      <div className="pv-print-doc">
        <div className="preview-md-doc">
          <WikiPageBody content={job.markdown} />
        </div>
      </div>
    )
  }

  if (job.renderKind === 'svg') {
    return (
      <div className="pv-print-media">
        <img className="pv-print-svg" src={job.url} alt={job.title} onLoad={signalReady} onError={signalReady} />
      </div>
    )
  }

  return (
    <iframe
      className="pv-print-iframe"
      sandbox="allow-scripts"
      src={job.url}
      title={job.title}
      onLoad={signalReady}
    />
  )
}
