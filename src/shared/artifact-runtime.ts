// Interactive Artifacts runtime, CSP builder, and postMessage bridge validation.
// Pure module — zero Electron or DOM imports so headless smokes can test every invariant.

import { ARTIFACT_RENDER_CSP } from './artifacts'

/** Setting key in Beacon's SQLite settings store (default '0' = strict zero-network sandbox). */
export const ARTIFACT_CDN_SETTING_KEY = 'artifacts:allowExternalCdn'

/** Curated HTTPS CDN allowlist used ONLY when the user explicitly opts in via Settings.
 *  Even when enabled, connect-src stays 'none', frame-src stays 'none', and the iframe stays
 *  opaque-origin (sandbox="allow-scripts" without allow-same-origin). */
export const ARTIFACT_CDN_SCRIPT_SOURCES = [
  'https://cdn.jsdelivr.net',
  'https://unpkg.com',
  'https://cdnjs.cloudflare.com',
  'https://cdn.tailwindcss.com',
  'https://esm.sh'
] as const

export const ARTIFACT_CDN_FONT_SOURCES = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'] as const

export const ARTIFACT_STATE_KEY_RE = /^[A-Za-z0-9_.-]{1,128}$/
export const ARTIFACT_BRIDGE_MAX_VALUE_BYTES = 512 * 1024
const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype', '.', '..'])

/** Build the served CSP for a rendered HTML artifact.
 *  Default (allowExternalCdn = false) returns ARTIFACT_RENDER_CSP.html verbatim — zero network. */
export function buildArtifactHtmlCsp(opts?: { allowExternalCdn?: boolean }): string {
  if (!opts?.allowExternalCdn) return ARTIFACT_RENDER_CSP.html
  const cdns = ARTIFACT_CDN_SCRIPT_SOURCES.join(' ')
  const fonts = ARTIFACT_CDN_FONT_SOURCES.join(' ')
  return [
    "default-src 'none'",
    `style-src 'unsafe-inline' ${cdns} https://fonts.googleapis.com`,
    `script-src 'unsafe-inline' ${cdns}`,
    'img-src data: blob:',
    'media-src data: blob:',
    `font-src data: ${fonts}`,
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

export function isValidArtifactStateKey(key: unknown): key is string {
  return typeof key === 'string' && ARTIFACT_STATE_KEY_RE.test(key) && !RESERVED_KEYS.has(key)
}

export type ArtifactBridgeOp = 'info' | 'getAll' | 'get' | 'set' | 'delete' | 'clear'

export type ArtifactBridgeMessage =
  | {
      oara: 'call'
      id: number
      op: ArtifactBridgeOp
      key?: string
      value?: unknown
    }
  | {
      oara: 'picked'
      tag: string
      snippet: string
    }
  | {
      oara: 'pick-cancel'
    }

const ALLOWED_OPS = new Set<ArtifactBridgeOp>(['info', 'getAll', 'get', 'set', 'delete', 'clear'])
const PICKED_TAG_RE = /^[a-z][a-z0-9-]{0,31}$/
const utf8ByteLength = (s: string): number => new TextEncoder().encode(s).byteLength

/** Validate an incoming postMessage payload from a sandboxed HTML artifact iframe. */
export function parseArtifactBridgeMessage(raw: unknown): ArtifactBridgeMessage | null {
  if (!raw || typeof raw !== 'object') return null
  const msg = raw as Record<string, unknown>

  if (msg.oara === 'pick-cancel') {
    return { oara: 'pick-cancel' }
  }

  if (msg.oara === 'picked') {
    const tag = typeof msg.tag === 'string' ? msg.tag.trim().toLowerCase() : ''
    if (!PICKED_TAG_RE.test(tag)) return null
    const snippet = typeof msg.snippet === 'string' ? msg.snippet.replace(/\s+/g, ' ').trim().slice(0, 240) : ''
    return { oara: 'picked', tag, snippet }
  }

  if (msg.oara !== 'call') return null
  const id = msg.id
  if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return null
  const op = msg.op
  if (typeof op !== 'string' || !ALLOWED_OPS.has(op as ArtifactBridgeOp)) return null

  if (op === 'get' || op === 'set' || op === 'delete') {
    if (!isValidArtifactStateKey(msg.key)) return null
    if (op === 'set') {
      let serialized: string
      try {
        serialized = JSON.stringify(msg.value)
      } catch {
        return null
      }
      if (serialized === undefined || utf8ByteLength(serialized) > ARTIFACT_BRIDGE_MAX_VALUE_BYTES) return null
      return { oara: 'call', id, op, key: msg.key, value: msg.value }
    }
    return { oara: 'call', id, op, key: msg.key }
  }

  return { oara: 'call', id, op: op as ArtifactBridgeOp }
}

/** Format a user comment (+ optional clicked element snippet) as a quoted chat prompt. */
export function formatArtifactFeedbackPrompt(
  title: string,
  comment: string,
  picked?: { tag: string; snippet: string } | null
): string {
  const cleanTitle = title.replace(/[\r\n]+/g, ' ').trim() || 'artifact'
  const cleanComment = comment.trim()
  const lines = [`Update artifact \`${cleanTitle}\`:`]
  if (picked && (picked.snippet || picked.tag)) {
    const quoted = picked.snippet ? ` "${picked.snippet.replace(/"/g, "'")}"` : ''
    lines.push(`Selected element (<${picked.tag}>):${quoted}`)
  }
  lines.push(cleanComment)
  return lines.join('\n')
}

/** Beacon's 3 light plates (the other 6 are dark). Keeps rendered HTML artifacts visually aligned
 *  with the active Beacon skin regardless of OS appearance. */
const LIGHT_BEACON_PLATES = new Set(['light', 'rvbedo', 'aether'])

export function detectBeaconThemeMode(plate: string | null | undefined): 'dark' | 'light' {
  if (!plate) return 'dark'
  return LIGHT_BEACON_PLATES.has(plate) ? 'light' : 'dark'
}

export interface ArtifactStarterApp {
  id: string
  label: string
  prompt: string
}

/** 1-click interactive mini-app prompts shown in the Artifacts panel. Each produces a zero-network,
 *  stateful HTML artifact persisted on Prometheus via window.oara.state. */
export const ARTIFACT_STARTER_APPS: readonly ArtifactStarterApp[] = [
  {
    id: 'tracker',
    label: 'Tracker',
    prompt:
      'Build me a clean interactive tracker as a self-contained HTML artifact in the artifacts outbox using window.oara.state to persist all rows, statuses, and notes across reloads. Include quick add, status filter pills, inline edit, and CSV export.'
  },
  {
    id: 'kanban',
    label: 'Kanban Board',
    prompt:
      'Build me an interactive Kanban board (To Do, In Progress, Waiting, Done) as a self-contained HTML artifact using window.oara.state so every card, move, and priority persists automatically.'
  },
  {
    id: 'calculator',
    label: 'Calculator',
    prompt:
      'Build me an interactive scenario calculator (with sliders, live SVG breakdown chart, and saved presets via window.oara.state) as a self-contained HTML artifact.'
  },
  {
    id: 'deck',
    label: 'Slide Deck',
    prompt:
      'Build me a crisp interactive presentation deck with keyboard navigation (Left/Right arrows), slide overview, presenter notes persisted via window.oara.state, and clean print-to-PDF layout.'
  },
  {
    id: 'data-tool',
    label: 'JSON / CSV Tool',
    prompt:
      'Build me a browser-local JSON & CSV cleaner/formatter/diff utility as a self-contained HTML artifact (zero uploads, saved recent presets via window.oara.state, one-click copy & download).'
  }
]

// Compact adaptive CSS kit injected into rendered HTML artifacts (uses :where so author styles
// always win on specificity, and works 100% offline with zero external network calls).
const OARA_KIT_CSS = `<style data-oara-kit>:root,:root[data-oara-mode="light"]{--oara-bg:#f8f7f4;--oara-surface:#ffffff;--oara-inset:#f1efe9;--oara-line:#e2dfd7;--oara-text:#1c1b18;--oara-muted:#656157;--oara-accent:#b8452a;--oara-ok:#2f7d4a;--oara-warn:#a66b14;--oara-err:#b83232;--oara-r:8px}@media (prefers-color-scheme:dark){:root:not([data-oara-mode="light"]){--oara-bg:#141413;--oara-surface:#1c1b1a;--oara-inset:#242321;--oara-line:#33312d;--oara-text:#f1eee8;--oara-muted:#a39d92;--oara-accent:#e0684b;--oara-ok:#52b778;--oara-warn:#e0a745;--oara-err:#e56767}}:root[data-oara-mode="dark"]{--oara-bg:#141413;--oara-surface:#1c1b1a;--oara-inset:#242321;--oara-line:#33312d;--oara-text:#f1eee8;--oara-muted:#a39d92;--oara-accent:#e0684b;--oara-ok:#52b778;--oara-warn:#e0a745;--oara-err:#e56767}:where(.oara-wrap){max-width:960px;margin:0 auto;padding:20px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;color:var(--oara-text);background:var(--oara-bg)}:where(.oara-card){background:var(--oara-surface);border:1px solid var(--oara-line);border-radius:var(--oara-r);padding:16px}:where(.oara-grid){display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(200px,1fr))}:where(.oara-row){display:flex;align-items:center;gap:8px;flex-wrap:wrap}:where(.oara-btn){padding:6px 12px;border-radius:6px;border:1px solid var(--oara-line);background:var(--oara-inset);color:var(--oara-text);font:inherit;font-size:13px;cursor:pointer}:where(.oara-btn-primary){background:var(--oara-accent);border-color:var(--oara-accent);color:#fff}:where(.oara-input){padding:6px 10px;border-radius:6px;border:1px solid var(--oara-line);background:var(--oara-inset);color:var(--oara-text);font:inherit;font-size:13px}:where(.oara-badge){display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;background:var(--oara-inset);color:var(--oara-muted)}:where(.oara-table){width:100%;border-collapse:collapse;font-size:13px}:where(.oara-table th,.oara-table td){padding:8px 10px;border-bottom:1px solid var(--oara-line);text-align:left}[data-oara-pick-hover]{outline:2px solid #b8452a!important;outline-offset:2px!important;cursor:crosshair!important}</style>`

function buildRuntimeScript(meta: { artifactId: string; artifactName?: string; stateKey?: string }): string {
  const safeMeta = JSON.stringify({
    id: meta.artifactId,
    name: meta.artifactName ?? '',
    stateKey: meta.stateKey ?? meta.artifactId
  }).replace(/</g, '\\u003c')
  return `<script data-oara-runtime>(function(){if(window.__oaraRuntimeLoaded)return;window.__oaraRuntimeLoaded=true;var META=${safeMeta};var seq=0,pending=new Map(),picking=false,lastEl=null,themeState={mode:'dark',plate:'dark'},themeSubs=new Set();function rpc(op,extra){if(window.parent===window)return Promise.resolve(null);return new Promise(function(ok,fail){var id=++seq;pending.set(id,[ok,fail]);var msg=Object.assign({oara:'call',id:id,op:op},extra||{});window.parent.postMessage(msg,'*');});}function applyTheme(m){if(!m)return;var mode=m.mode==='light'?'light':'dark';var plate=typeof m.plate==='string'?m.plate:mode;themeState={mode:mode,plate:plate};document.documentElement.setAttribute('data-oara-mode',mode);themeSubs.forEach(function(fn){try{fn(themeState);}catch(_){}});}window.addEventListener('message',function(e){if(e.source!==window.parent||!e.data||typeof e.data!=='object')return;var m=e.data;if(m.oara==='reply'&&pending.has(m.id)){var cb=pending.get(m.id);pending.delete(m.id);if(m.error)cb[1](new Error(String(m.error)));else cb[0](m.result);}else if(m.oara==='pick'){setPicking(Boolean(m.active));}else if(m.oara==='theme'){applyTheme(m);}});function clearHover(){if(lastEl){lastEl.removeAttribute('data-oara-pick-hover');lastEl=null;}}function onOver(e){if(!picking)return;clearHover();if(e.target&&e.target.setAttribute){lastEl=e.target;lastEl.setAttribute('data-oara-pick-hover','1');}}function onClick(e){if(!picking)return;e.preventDefault();e.stopPropagation();var el=e.target;setPicking(false);var tag=el&&el.tagName?String(el.tagName).toLowerCase():'element';var txt=el&&el.innerText?String(el.innerText):el&&el.textContent?String(el.textContent):'';window.parent.postMessage({oara:'picked',tag:tag,snippet:txt.replace(/\\s+/g,' ').trim().slice(0,220)},'*');}function onKey(e){if(picking&&e.key==='Escape'){setPicking(false);window.parent.postMessage({oara:'pick-cancel'},'*');}}function setPicking(on){picking=on;clearHover();if(on){document.addEventListener('mouseover',onOver,true);document.addEventListener('click',onClick,true);document.addEventListener('keydown',onKey,true);}else{document.removeEventListener('mouseover',onOver,true);document.removeEventListener('click',onClick,true);document.removeEventListener('keydown',onKey,true);}}var state={getAll:function(){return rpc('getAll');},get:function(k){return rpc('get',{key:String(k)});},set:function(k,v){return rpc('set',{key:String(k),value:v});},delete:function(k){return rpc('delete',{key:String(k)});},list:function(){return rpc('getAll').then(function(d){return d&&typeof d==='object'?Object.keys(d):[];});},clear:function(){return rpc('clear');}};var compatStorage={get:function(k){return state.get(k).then(function(v){return v===null||v===undefined?null:{key:String(k),value:typeof v==='string'?v:JSON.stringify(v)};});},set:function(k,v){return state.set(k,v).then(function(){return{key:String(k),value:typeof v==='string'?v:JSON.stringify(v)};});},delete:function(k){return state.delete(k).then(function(){return{key:String(k),deleted:true};});},list:function(prefix){return state.list().then(function(ks){var p=prefix?String(prefix):'';return{keys:p?ks.filter(function(k){return k.indexOf(p)===0;}):ks};});}};var theme={current:function(){return Object.assign({},themeState);},onChange:function(fn){if(typeof fn!=='function')return function(){};themeSubs.add(fn);return function(){themeSubs.delete(fn);};}};window.oara={version:1,state:state,theme:theme,artifact:{info:function(){return rpc('info').catch(function(){return META;});}}};if(!window.storage)window.storage=compatStorage;if(!window.claude)window.claude={storage:compatStorage};})();</script>`
}

/** Inject the offline OAra CSS kit + window.oara.state runtime into an HTML artifact document. */
export function injectArtifactRuntime(
  html: string,
  meta: { artifactId: string; artifactName?: string; stateKey?: string }
): string {
  const bundle = `${OARA_KIT_CSS}${buildRuntimeScript(meta)}`
  const headMatch = /<head\b[^>]*>/i.exec(html)
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length
    return `${html.slice(0, idx)}${bundle}${html.slice(idx)}`
  }
  const htmlMatch = /<html\b[^>]*>/i.exec(html)
  if (htmlMatch) {
    const idx = htmlMatch.index + htmlMatch[0].length
    return `${html.slice(0, idx)}<head>${bundle}</head>${html.slice(idx)}`
  }
  const doctypeMatch = /^\s*<!doctype\b[^>]*>/i.exec(html)
  if (doctypeMatch) {
    const idx = doctypeMatch.index + doctypeMatch[0].length
    return `${html.slice(0, idx)}${bundle}${html.slice(idx)}`
  }
  return `${bundle}${html}`
}
