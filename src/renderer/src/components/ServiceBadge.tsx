import type { ReactNode } from 'react'
import { resolveFileIcon, resolveServiceIcon, type FileIconKind, type ServiceIconId } from '@shared/service-icons'

// Crisp 24×24 stroke/geometric SVG marks for external services, model providers, tool groups,
// and workspace file types. Inherits currentColor + design tokens so every badge harmonizes
// across all 9 Beacon plates without external assets or hardcoded colors.

const SERVICE_PATHS: Record<ServiceIconId, ReactNode> = {
  // Model providers
  anthropic: (
    <>
      <path d="M14.5 5 19.5 19" />
      <path d="M9.5 5 4.5 19" />
      <path d="M6.8 14h5.4" />
      <path d="M12.5 5l3 8.5" />
    </>
  ),
  openai: (
    <>
      <polygon points="12 3 19.8 7.5 19.8 16.5 12 21 4.2 16.5 4.2 7.5" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  gemini: (
    <path d="M12 3c.6 4.8 4.2 8.4 9 9-4.8.6-8.4 4.2-9 9-.6-4.8-4.2-8.4-9-9 4.8-.6 8.4-4.2 9-9Z" />
  ),
  ollama: (
    <>
      <rect x="4" y="5" width="16" height="10" rx="2" />
      <path d="M8 19h8" />
      <path d="M12 15v4" />
      <circle cx="9" cy="10" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="10" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  openrouter: (
    <>
      <circle cx="6" cy="12" r="2.2" />
      <circle cx="18" cy="6.5" r="2.2" />
      <circle cx="18" cy="17.5" r="2.2" />
      <path d="M8.2 11.2 15.8 7.3" />
      <path d="M8.2 12.8 15.8 16.7" />
    </>
  ),
  xai: (
    <>
      <path d="m5 5 14 14" />
      <path d="M19 5 5 19" />
    </>
  ),
  qwen: (
    <>
      <polygon points="12 3 20 12 12 21 4 12" />
      <path d="M12 3v18" />
    </>
  ),
  deepseek: (
    <>
      <circle cx="12" cy="12" r="8" />
      <path d="M8 13c1.5-2.5 3.5-2.5 5 0s3.5 2.5 5 0" />
    </>
  ),
  mistral: (
    <>
      <path d="M4 6h4v4H4z" />
      <path d="M16 6h4v4h-4z" />
      <path d="M10 10h4v4h-4z" />
      <path d="M4 14h4v4H4z" />
      <path d="M16 14h4v4h-4z" />
    </>
  ),
  groq: <polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2" />,

  // External services & channels
  github: (
    <>
      <path d="M9 19c-4 1.2-4-2-5.5-2.5" />
      <path d="M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
    </>
  ),
  gitlab: (
    <>
      <line x1="6" y1="3" x2="6" y2="15" />
      <circle cx="18" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="M18 9a9 9 0 0 1-9 9" />
    </>
  ),
  linear: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="m6.5 15.5 9-9" />
      <path d="m9.5 18 8.5-8.5" />
    </>
  ),
  notion: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="M8.5 16V8l7 8V8" />
    </>
  ),
  slack: (
    <>
      <path d="M10 4v16" />
      <path d="M14 4v16" />
      <path d="M4 10h16" />
      <path d="M4 14h16" />
    </>
  ),
  discord: (
    <>
      <path d="M7.5 7.5c2.8-1 6.2-1 9 0l1.5 8.5c-1.8 1.3-3.5 1.8-4.5 1.8l-.8-1.5" />
      <path d="M7.5 7.5 6 16c1.8 1.3 3.5 1.8 4.5 1.8l.8-1.5" />
      <circle cx="9.8" cy="12.5" r="1.1" fill="currentColor" stroke="none" />
      <circle cx="14.2" cy="12.5" r="1.1" fill="currentColor" stroke="none" />
    </>
  ),
  telegram: (
    <>
      <path d="M21 4 3 11l6.5 2.5L19 6.5l-7 8.5 5 5L21 4Z" />
      <path d="M9.5 13.5V19l3-2.5" />
    </>
  ),
  messaging: (
    <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z" />
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m4 7 8 6 8-6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M8 3v4" />
      <path d="M16 3v4" />
      <path d="M3 10h18" />
    </>
  ),
  cloud: (
    <path d="M17.5 19H7a4.5 4.5 0 0 1-.6-8.95A6 6 0 0 1 18 9a4 4 0 0 1-.5 10Z" />
  ),
  home: (
    <>
      <path d="M3 10.5 12 3l9 7.5" />
      <path d="M5 9.5V20h14V9.5" />
      <path d="M9.5 20v-5.5h5V20" />
    </>
  ),
  obsidian: (
    <>
      <polygon points="12 3 19 8.5 16 20 8 20 5 8.5" />
      <path d="m12 3 2 10 2 7" />
    </>
  ),
  browser: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3.6 9h16.8" />
      <path d="M3.6 15h16.8" />
      <path d="M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18Z" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7.5" ry="3" />
      <path d="M4.5 6v12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3V6" />
      <path d="M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3" />
    </>
  ),
  figma: (
    <>
      <path d="M9 3h6a2.5 2.5 0 0 1 0 5H9a2.5 2.5 0 0 1 0-5Z" />
      <path d="M9 8h3v5H9a2.5 2.5 0 0 1 0-5Z" />
      <circle cx="14.5" cy="10.5" r="2.5" />
      <path d="M9 13h3v3a2.5 2.5 0 1 1-3-3Z" />
    </>
  ),
  docker: (
    <>
      <rect x="4" y="10" width="4" height="4" rx=".5" />
      <rect x="10" y="10" width="4" height="4" rx=".5" />
      <rect x="10" y="5" width="4" height="4" rx=".5" />
      <path d="M3 15.5h17c-.5 3-3 4.5-7 4.5H9c-3.5 0-5.5-1.5-6-4.5Z" />
    </>
  ),
  voice: (
    <>
      <path d="M4 10v4" />
      <path d="M8 7v10" />
      <path d="M12 4v16" />
      <path d="M16 7v10" />
      <path d="M20 10v4" />
    </>
  ),
  files: (
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
  ),
  shell: (
    <>
      <polyline points="5 17 11 11 5 5" />
      <line x1="13" y1="19" x2="20" y2="19" />
    </>
  ),
  memory: (
    <>
      <path d="M12 3a6 6 0 0 0-4.5 9.9c.7.8 1 1.7 1 2.6h7c0-.9.3-1.8 1-2.6A6 6 0 0 0 12 3Z" />
      <path d="M9.5 18.5h5" />
      <path d="M10.5 21h3" />
    </>
  ),
  cron: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <polyline points="12 7.5 12 12 15.5 13.5" />
    </>
  ),
  code: (
    <>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </>
  ),
  agents: (
    <>
      <circle cx="12" cy="5.5" r="2.5" />
      <circle cx="6" cy="17.5" r="2.5" />
      <circle cx="18" cy="17.5" r="2.5" />
      <path d="M10.8 7.8 7.2 15.2" />
      <path d="m13.2 7.8 3.6 7.4" />
      <path d="M8.5 17.5h7" />
    </>
  ),
  tasks: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <path d="m8.5 12 2.3 2.3 4.7-4.8" />
    </>
  ),
  skills: (
    <>
      <path d="M12 3v4" />
      <path d="M12 17v4" />
      <path d="M3 12h4" />
      <path d="M17 12h4" />
      <circle cx="12" cy="12" r="3.5" />
    </>
  ),
  system: (
    <>
      <rect x="4" y="4" width="16" height="16" rx="2.5" />
      <rect x="9" y="9" width="6" height="6" rx="1" />
    </>
  ),
  plug: (
    <>
      <path d="M12 22v-5" />
      <path d="M9 8V2" />
      <path d="M15 8V2" />
      <path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z" />
    </>
  )
}

const FILE_PATHS: Record<FileIconKind, ReactNode> = {
  dir: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
  md: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
      <path d="M8 16v-4l2 2.2 2-2.2v4" />
      <path d="M16 12v4" />
    </>
  ),
  code: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
      <polyline points="10 13 8 15 10 17" />
      <polyline points="14 13 16 15 14 17" />
    </>
  ),
  config: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
      <circle cx="12" cy="14.5" r="2.2" />
    </>
  ),
  image: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.5" />
      <path d="m21 16-5-5-6 6-3-3-4 4" />
    </>
  ),
  pdf: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
      <path d="M8 15h8" />
      <path d="M8 18h5" />
    </>
  ),
  file: (
    <>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z" />
      <polyline points="14 2 14 8 20 8" />
    </>
  )
}

/**
 * External service / model provider / tool group badge.
 * `framed` (default true) sits the glyph in a crisp rounded 22–26px tile so Connectors,
 * Integrations, and Models read like native integrated extensions.
 */
export function ServiceBadge({
  name,
  id,
  size = 13,
  framed = true
}: {
  name?: string
  id?: ServiceIconId
  size?: number
  framed?: boolean
}) {
  const iconId = id ?? resolveServiceIcon(name ?? '')
  const svg = (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      {SERVICE_PATHS[iconId]}
    </svg>
  )
  if (!framed) return svg
  return (
    <span className="service-badge" data-service-icon={iconId} aria-hidden="true">
      {svg}
    </span>
  )
}

/** Crisp SVG file-type glyph replacing OS folder/file emojis across Files, Items, and PreviewPane. */
export function FileTypeIcon({ name, isDir = false, size = 14 }: { name: string; isDir?: boolean; size?: number }) {
  const kind = resolveFileIcon(name, isDir)
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`file-type-icon is-${kind}`}
      style={{ flexShrink: 0, display: 'block' }}
    >
      {FILE_PATHS[kind]}
    </svg>
  )
}
