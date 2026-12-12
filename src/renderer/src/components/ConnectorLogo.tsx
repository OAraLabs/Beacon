import { useEffect, useState } from 'react'
import type { ServiceIconId } from '@shared/service-icons'
import { ServiceBadge } from './ServiceBadge'

// Official, unmodified brand assets (excluded from MIT — see assets/connector-logos/NOTICE).
// Loaded as static Vite asset URLs (rendered via <img> with object-fit: contain so original
// geometry and colors are preserved untouched and CSP default-src 'self' is satisfied).
import context7Logo from '../assets/connector-logos/context7.svg'
import exaDarkLogo from '../assets/connector-logos/exa-dark.svg'
import exaLightLogo from '../assets/connector-logos/exa-light.svg'
import figmaLogo from '../assets/connector-logos/figma.svg'
import githubDarkLogo from '../assets/connector-logos/github-dark.svg'
import githubLightLogo from '../assets/connector-logos/github-light.svg'
import homeAssistantDarkLogo from '../assets/connector-logos/home-assistant-dark.svg'
import homeAssistantLightLogo from '../assets/connector-logos/home-assistant-light.svg'
import linearDarkLogo from '../assets/connector-logos/linear-dark.svg'
import linearLightLogo from '../assets/connector-logos/linear-light.svg'
import supabaseLogo from '../assets/connector-logos/supabase.svg'
import vercelDarkLogo from '../assets/connector-logos/vercel-dark.svg'
import vercelLightLogo from '../assets/connector-logos/vercel-light.svg'

interface LogoPair {
  /** Official variant approved for dark surfaces (NOX, NIGREDO, AVRVM, VMBRA, AERVGO, CAERVLA). */
  dark: string
  /** Official variant approved for light surfaces (LVX, GLAVCVM, AETHER). */
  light: string
}

const CONNECTOR_LOGOS: Readonly<Record<string, LogoPair>> = {
  context7: { dark: context7Logo, light: context7Logo },
  exa: { dark: exaDarkLogo, light: exaLightLogo },
  figma: { dark: figmaLogo, light: figmaLogo },
  github: { dark: githubDarkLogo, light: githubLightLogo },
  'home-assistant': { dark: homeAssistantDarkLogo, light: homeAssistantLightLogo },
  linear: { dark: linearDarkLogo, light: linearLightLogo },
  supabase: { dark: supabaseLogo, light: supabaseLogo },
  vercel: { dark: vercelDarkLogo, light: vercelLightLogo }
}

// Light plates in the Skin Codex (@shared/theme): LVX ('light'), GLAVCVM ('rvbedo'), AETHER ('aether').
const LIGHT_PLATES = new Set(['light', 'rvbedo', 'aether'])

function readIsLightPlate(): boolean {
  if (typeof document === 'undefined') return false
  const t = document.documentElement.getAttribute('data-theme') ?? ''
  return LIGHT_PLATES.has(t)
}

function useIsLightPlate(): boolean {
  const [light, setLight] = useState(readIsLightPlate)
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return
    const el = document.documentElement
    const obs = new MutationObserver(() => setLight(readIsLightPlate()))
    obs.observe(el, { attributes: true, attributeFilter: ['data-theme'] })
    return () => obs.disconnect()
  }, [])
  return light
}

export function ConnectorLogo({
  presetId,
  fallbackIcon,
  fallbackName,
  size = 18
}: {
  presetId?: string
  fallbackIcon?: ServiceIconId
  fallbackName?: string
  size?: number
}) {
  const isLight = useIsLightPlate()
  const pair = presetId ? CONNECTOR_LOGOS[presetId] : undefined
  if (!pair) {
    return <ServiceBadge id={fallbackIcon} name={fallbackName} size={size} framed={false} />
  }
  return (
    <img
      src={isLight ? pair.light : pair.dark}
      alt=""
      aria-hidden
      width={size}
      height={size}
      draggable={false}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0
      }}
    />
  )
}
