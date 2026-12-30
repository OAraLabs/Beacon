import { useEffect, useRef } from 'react'

/** The title of a card that takes a screen's place when something goes wrong. The button that was pressed is gone with the screen, so the
 *  title takes keyboard focus, and a screen reader reads the card (Onboarding does the same when the screen itself changes). */
export function CardHeading({ children }: { children: React.ReactNode }): React.JSX.Element {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus({ preventScroll: true }), [])
  return (
    <h1 ref={ref} tabIndex={-1}>
      {children}
    </h1>
  )
}
