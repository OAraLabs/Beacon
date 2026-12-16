// Headless double-Escape emergency stop listener for active computer-use tasks.
//
// Mounted inside <GatewayStoreProvider> so it observes live `computer` task state directly.
// Single Escape keeps its normal UI behavior; two Escape presses within DOUBLE_ESC_WINDOW_MS
// while any desktop task is running immediately dispatch `computer.stopTask` for every running task.

import { useEffect, useRef } from 'react'
import { detectDoubleEscape, runningComputerTasks } from '@shared/computer'
import type { Toast } from '@shared/toasts'
import { useGateway } from '../gateway-store'

export interface ComputerEmergencyStopProps {
  onNotify?: (toast: Omit<Toast, 'id' | 'at'>) => void
}

export function ComputerEmergencyStop({ onNotify }: ComputerEmergencyStopProps): null {
  const { computer } = useGateway()
  const computerRef = useRef(computer)
  computerRef.current = computer

  const onNotifyRef = useRef(onNotify)
  onNotifyRef.current = onNotify

  const lastEscapeMsRef = useRef(0)
  const stoppingRef = useRef(false)

  useEffect(() => {
    let alive = true
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.repeat || e.metaKey || e.ctrlKey || e.altKey) return
      const running = runningComputerTasks(computerRef.current)
      if (running.length === 0) {
        lastEscapeMsRef.current = 0
        return
      }
      const { triggered, nextLastEscapeMs } = detectDoubleEscape(lastEscapeMsRef.current, Date.now())
      lastEscapeMsRef.current = nextLastEscapeMs
      if (!triggered || stoppingRef.current) return

      e.preventDefault()
      e.stopPropagation()
      const stopTask = window.beacon?.computer?.stopTask
      if (!stopTask) return
      stoppingRef.current = true
      void Promise.allSettled(running.map((t) => Promise.resolve().then(() => stopTask(t.taskId))))
        .then((results) => {
          if (!alive) return
          const sentTasks = running.filter(
            (_, idx) => results[idx]?.status === 'fulfilled' && Boolean(results[idx].value?.sent)
          )
          if (sentTasks.length > 0) {
            const label =
              sentTasks.length === 1
                ? sentTasks[0].app
                  ? `Emergency stop sent to desktop task (${sentTasks[0].app})`
                  : 'Emergency stop sent to desktop task'
                : `Emergency stop sent to ${sentTasks.length} desktop tasks`
            onNotifyRef.current?.({ kind: 'warn', message: label })
          } else {
            onNotifyRef.current?.({
              kind: 'error',
              message: 'Emergency stop could not reach the daemon — open Progress to retry'
            })
          }
        })
        .finally(() => {
          stoppingRef.current = false
        })
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      alive = false
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  return null
}
