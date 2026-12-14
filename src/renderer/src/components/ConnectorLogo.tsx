import { useEffect, useState } from 'react'
import type { ServiceIconId } from '@shared/service-icons'
import { ServiceBadge } from './ServiceBadge'

// Official, unmodified brand assets (excluded from MIT — see assets/connector-logos/NOTICE).
// Loaded as static Vite asset URLs (rendered via <img> with object-fit: contain so original
// geometry and colors are preserved untouched and CSP default-src 'self' is satisfied).
import atlassianLogo from '../assets/connector-logos/atlassian.svg'
import calendlyLogo from '../assets/connector-logos/calendly.svg'
import canvaLogo from '../assets/connector-logos/canva.svg'
import clickupLogo from '../assets/connector-logos/clickup.svg'
import cloudflareLogo from '../assets/connector-logos/cloudflare.svg'
import context7Logo from '../assets/connector-logos/context7.svg'
import dropboxLogo from '../assets/connector-logos/dropbox.svg'
import exaDarkLogo from '../assets/connector-logos/exa-dark.svg'
import exaLightLogo from '../assets/connector-logos/exa-light.svg'
import figmaLogo from '../assets/connector-logos/figma.svg'
import githubDarkLogo from '../assets/connector-logos/github-dark.svg'
import githubLightLogo from '../assets/connector-logos/github-light.svg'
import gmailLogo from '../assets/connector-logos/gmail.svg'
import googleCalendarLogo from '../assets/connector-logos/google-calendar.svg'
import googleDocsLogo from '../assets/connector-logos/google-docs.svg'
import googleDriveLogo from '../assets/connector-logos/google-drive.svg'
import googleSheetsLogo from '../assets/connector-logos/google-sheets.svg'
import googleSlidesLogo from '../assets/connector-logos/google-slides.svg'
import homeAssistantDarkLogo from '../assets/connector-logos/home-assistant-dark.svg'
import homeAssistantLightLogo from '../assets/connector-logos/home-assistant-light.svg'
import intercomDarkLogo from '../assets/connector-logos/intercom-dark.svg'
import intercomLightLogo from '../assets/connector-logos/intercom-light.svg'
import linearDarkLogo from '../assets/connector-logos/linear-dark.svg'
import linearLightLogo from '../assets/connector-logos/linear-light.svg'
import mondayLogo from '../assets/connector-logos/monday.svg'
import neonDarkLogo from '../assets/connector-logos/neon-dark.svg'
import neonLightLogo from '../assets/connector-logos/neon-light.svg'
import notionLogo from '../assets/connector-logos/notion.svg'
import posthogLogo from '../assets/connector-logos/posthog.svg'
import railwayDarkLogo from '../assets/connector-logos/railway-dark.svg'
import railwayLightLogo from '../assets/connector-logos/railway-light.svg'
import stripeLogo from '../assets/connector-logos/stripe.svg'
import supabaseLogo from '../assets/connector-logos/supabase.svg'
import todoistLogo from '../assets/connector-logos/todoist.svg'
import vercelDarkLogo from '../assets/connector-logos/vercel-dark.svg'
import vercelLightLogo from '../assets/connector-logos/vercel-light.svg'
import webflowLogo from '../assets/connector-logos/webflow.svg'
import zapierLogo from '../assets/connector-logos/zapier.svg'

interface LogoPair {
  /** Official variant approved for dark surfaces (NOX, NIGREDO, AVRVM, VMBRA, AERVGO, CAERVLA). */
  dark: string
  /** Official variant approved for light surfaces (LVX, GLAVCVM, AETHER). */
  light: string
}

const CONNECTOR_LOGOS: Readonly<Record<string, LogoPair>> = {
  atlassian: { dark: atlassianLogo, light: atlassianLogo },
  calendly: { dark: calendlyLogo, light: calendlyLogo },
  canva: { dark: canvaLogo, light: canvaLogo },
  clickup: { dark: clickupLogo, light: clickupLogo },
  cloudflare: { dark: cloudflareLogo, light: cloudflareLogo },
  context7: { dark: context7Logo, light: context7Logo },
  dropbox: { dark: dropboxLogo, light: dropboxLogo },
  exa: { dark: exaDarkLogo, light: exaLightLogo },
  figma: { dark: figmaLogo, light: figmaLogo },
  github: { dark: githubDarkLogo, light: githubLightLogo },
  gmail: { dark: gmailLogo, light: gmailLogo },
  'google-calendar': { dark: googleCalendarLogo, light: googleCalendarLogo },
  'google-docs': { dark: googleDocsLogo, light: googleDocsLogo },
  'google-drive': { dark: googleDriveLogo, light: googleDriveLogo },
  'google-sheets': { dark: googleSheetsLogo, light: googleSheetsLogo },
  'google-slides': { dark: googleSlidesLogo, light: googleSlidesLogo },
  'home-assistant': { dark: homeAssistantDarkLogo, light: homeAssistantLightLogo },
  intercom: { dark: intercomDarkLogo, light: intercomLightLogo },
  linear: { dark: linearDarkLogo, light: linearLightLogo },
  monday: { dark: mondayLogo, light: mondayLogo },
  neon: { dark: neonDarkLogo, light: neonLightLogo },
  notion: { dark: notionLogo, light: notionLogo },
  posthog: { dark: posthogLogo, light: posthogLogo },
  railway: { dark: railwayDarkLogo, light: railwayLightLogo },
  stripe: { dark: stripeLogo, light: stripeLogo },
  supabase: { dark: supabaseLogo, light: supabaseLogo },
  todoist: { dark: todoistLogo, light: todoistLogo },
  vercel: { dark: vercelDarkLogo, light: vercelLightLogo },
  webflow: { dark: webflowLogo, light: webflowLogo },
  zapier: { dark: zapierLogo, light: zapierLogo }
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
  size = 24
}: {
  presetId?: string
  fallbackIcon?: ServiceIconId
  fallbackName?: string
  size?: number
}) {
  const isLight = useIsLightPlate()
  const pair = presetId ? CONNECTOR_LOGOS[presetId] : undefined
  if (!pair) {
    return <ServiceBadge id={fallbackIcon} name={fallbackName} size={Math.max(16, Math.round(size * 0.85))} framed={false} />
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
