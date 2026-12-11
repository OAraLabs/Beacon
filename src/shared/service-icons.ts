/**
 * Pure service, provider, tool-group, and file-type icon classifier.
 * Maps connector/MCP/integration/model names and filenames to a canonical SVG glyph id
 * rendered by `ServiceBadge` / `FileTypeIcon` — zero external assets, zero network calls.
 */

export type ServiceIconId =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'ollama'
  | 'openrouter'
  | 'xai'
  | 'qwen'
  | 'deepseek'
  | 'mistral'
  | 'groq'
  | 'github'
  | 'gitlab'
  | 'linear'
  | 'notion'
  | 'slack'
  | 'discord'
  | 'telegram'
  | 'messaging'
  | 'mail'
  | 'calendar'
  | 'cloud'
  | 'home'
  | 'obsidian'
  | 'browser'
  | 'database'
  | 'figma'
  | 'docker'
  | 'voice'
  | 'files'
  | 'shell'
  | 'memory'
  | 'cron'
  | 'code'
  | 'agents'
  | 'tasks'
  | 'skills'
  | 'system'
  | 'plug'

export type FileIconKind = 'dir' | 'md' | 'code' | 'config' | 'image' | 'pdf' | 'file'

const SERVICE_PATTERNS: readonly [RegExp, ServiceIconId][] = [
  [/anthropic|claude/i, 'anthropic'],
  [/openai|\bgpt\b|\bo[134](?:-|\b)|chatgpt/i, 'openai'],
  [/google|gemini|vertex/i, 'gemini'],
  [/openrouter/i, 'openrouter'],
  [/\bxai\b|grok/i, 'xai'],
  [/qwen|dashscope|alibaba/i, 'qwen'],
  [/deepseek/i, 'deepseek'],
  [/mistral|codestral|mixtral/i, 'mistral'],
  [/groq|fireworks|cerebras|together/i, 'groq'],
  [/ollama|lmstudio|lm-studio|\bmlx\b|llama|vllm|local|armilla/i, 'ollama'],
  [/github/i, 'github'],
  [/gitlab|\bgit\b/i, 'gitlab'],
  [/linear/i, 'linear'],
  [/notion/i, 'notion'],
  [/slack/i, 'slack'],
  [/discord/i, 'discord'],
  [/telegram/i, 'telegram'],
  [/whatsapp|imessage|signal|\bsms\b|messaging|chat/i, 'messaging'],
  [/gmail|outlook|mail|email|imap|smtp/i, 'mail'],
  [/calendar|gcal|ical|schedule/i, 'calendar'],
  [/drive|gdrive|dropbox|icloud|\bs3\b|cloudflare|vercel|netlify/i, 'cloud'],
  [/home[-_ ]?assistant|__home__|\bhome\b|smart[-_ ]?home/i, 'home'],
  [/obsidian|notes|wiki|knowledge|logseq/i, 'obsidian'],
  [/playwright|puppeteer|chrome|browser|web|fetch|search|\bexa\b|tavily|brave/i, 'browser'],
  [/postgres|sqlite|mysql|mongo|redis|supabase|neon|prisma|sql|database|\bdb\b/i, 'database'],
  [/figma|canva|sketch|design/i, 'figma'],
  [/docker|kube|k8s|container/i, 'docker'],
  [/voice|audio|spotify|whisper|tts|speech|media/i, 'voice'],
  [/filesystem|files|folder|\bfs\b/i, 'files'],
  [/shell|terminal|bash|zsh|ssh|exec/i, 'shell'],
  [/memory|brain|recall/i, 'memory'],
  [/cron|routine|timer/i, 'cron'],
  [/coding|lsp|code|\bide\b|vscode|cursor/i, 'code'],
  [/agent|subagent|worker|swarm|symbiote/i, 'agents'],
  [/task|plan|board|jira|confluence|trello|clickup/i, 'tasks'],
  [/skill/i, 'skills'],
  [/system|device|\bos\b|\bmac\b|linux/i, 'system']
]

/** Resolve any connector, MCP server, integration, model provider, or tool group name to an icon id. */
export function resolveServiceIcon(name: string): ServiceIconId {
  const s = name.trim()
  if (!s) return 'plug'
  for (const [re, id] of SERVICE_PATTERNS) {
    if (re.test(s)) return id
  }
  return 'plug'
}

const CODE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|zsh|bash|css|scss|html|sql|lua)$/i
const CONFIG_EXT = /\.(?:json|jsonc|yaml|yml|toml|ini|env|xml|plist|lock)$/i
const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|svg|ico|avif|bmp)$/i
const MD_EXT = /\.(?:md|markdown|mdx)$/i

/** Classify a workspace file or directory name into a clean icon kind. */
export function resolveFileIcon(name: string, isDir = false): FileIconKind {
  if (isDir) return 'dir'
  if (MD_EXT.test(name)) return 'md'
  if (/\.pdf$/i.test(name)) return 'pdf'
  if (IMAGE_EXT.test(name)) return 'image'
  if (CODE_EXT.test(name)) return 'code'
  if (CONFIG_EXT.test(name)) return 'config'
  return 'file'
}
