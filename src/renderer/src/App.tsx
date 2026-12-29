import { decideFirstUiMode } from './ui-mode-store'
import { resumesHere } from '@shared/setup-wizard'
import { useCallback, useEffect, useState } from 'react'
import type { SetupResume, SetupStatus } from '@shared/ipc'
import { onboardingEntry, parseBrowsing, parseKnown, ONBOARDING_BROWSING_KEY, ONBOARDING_KNOWN_KEY, ONBOARDING_LAN_ASKED_KEY, type OnboardingContext, type OnboardingEntry } from '@shared/onboarding'
import { SetupWizard } from './components/SetupWizard'
import { ApprovePrompt } from './components/ApprovePrompt'
import { Onboarding } from './components/onboarding/Onboarding'
import { MainView } from './components/MainView'
import { AppChrome } from './components/AppChrome'
import { ConnectionSettings } from './components/ConnectionSettings'
import { UnreachableBanner } from './components/UnreachableBanner'
import { loadAndApplyTheme, wearInstanceTheme } from './theme/apply-theme'
import { clearStaged } from './staged-files-store'
import { AddPhone } from './components/AddPhone'
import { AddInstance } from './components/AddInstance'
import { writeTrail } from './view-trail-store'
import { useInstances } from './instances-store'
import { windowTitle } from '@shared/instance-rows'

type Mode = 'loading' | 'setup' | 'app'

export default function App() {
  const [mode, setMode] = useState<Mode>('loading')
  const [currentAddress, setCurrentAddress] = useState<string | undefined>()
  const [resume, setResume] = useState<SetupResume | undefined>()
  // The v0.4.0 first run: which screen it opens on, or 'legacy' for the existing wizard (the gate is
  // closed, a setup is part-way, or a dev build chose "Use the old setup").
  const [entry, setEntry] = useState<OnboardingEntry>('legacy')
  const [forceLegacy, setForceLegacy] = useState(false)
  const [onboardingCtx, setOnboardingCtx] = useState<OnboardingContext>({ explainLan: false, known: {} })
  const [helloTimeoutMs, setHelloTimeoutMs] = useState(120_000)
  // Bumped when setup starts over, so the wizard remounts with fresh state instead of the old step.
  const [wizardGen, setWizardGen] = useState(0)
  const [settingsOpen, setSettingsOpen] = useState(false)
  // The section Settings opens at ("Make this Beacon an owner", from an owner-only note), or the top.
  const [settingsAt, setSettingsAt] = useState<string | null>(null)
  const [connGen, setConnGen] = useState(0)
  // Add a Prometheus (AddInstance): open, with an address to start from when Advanced found another Prometheus there.
  const [adding, setAdding] = useState<{ apiBase?: string; wsUrl?: string } | null>(null)
  // Add a phone (AddPhone): open, for one Prometheus (the one Beacon is on when no id is given).
  const [phoneFor, setPhoneFor] = useState<{ id?: string } | null>(null)
  const instances = useInstances()

  // With two or more Prometheus, the window says which one Beacon is on (docs/MULTI-PROMETHEUS.md §5).
  useEffect(() => {
    document.title = windowTitle(instances)
  }, [instances])

  const checkSetup = useCallback(async (keepAddress?: string) => {
    const b = window.beacon
    if (!b) {
      setMode('app')
      return
    }
    const s: SetupStatus = await b.setup.status().catch(() => ({ needsSetup: false }))
    // Everyday or full, decided once for an install with nothing stored (a new install starts
    // everyday; one that already exists keeps everything). Before anything mounts.
    await decideFirstUiMode(s.needsSetup)
    setCurrentAddress(s.currentAddress ?? keepAddress)
    setResume(s.resume)
    const browsing = s.needsSetup && s.onboarding === true ? parseBrowsing(await b.settings.get(ONBOARDING_BROWSING_KEY).catch(() => null)) : false
    setEntry(onboardingEntry({ visible: s.onboarding === true, resume: s.resume !== undefined, browsing, resumeHere: resumesHere(s.resume), resumeTrade: s.resume?.trade === true }))
    if (s.helloTimeoutMs) setHelloTimeoutMs(s.helloTimeoutMs)
    if (s.needsSetup && s.onboarding === true) {
      const [asked, known] = await Promise.all([b.settings.get(ONBOARDING_LAN_ASKED_KEY).catch(() => null), b.settings.get(ONBOARDING_KNOWN_KEY).catch(() => null)])
      setOnboardingCtx({ explainLan: s.localNetworkPrompt === true && asked !== '1', known: parseKnown(known) })
    }
    setMode(s.needsSetup ? 'setup' : 'app')
  }, [])

  // Start over (from a resumed setup) and Set up again (Settings): forget the saved connection,
  // then show setup from Welcome with the old address still typed in, for convenience.
  const startOver = useCallback(async () => {
    const keep = currentAddress
    await window.beacon?.setup.forget().catch(() => undefined)
    clearStaged() // the next Prometheus may be another one
    setForceLegacy(false)
    setSettingsOpen(false)
    await checkSetup(keep)
    // After the status has landed: a remount before it would initialise from the stale `resume`.
    setWizardGen((g) => g + 1)
  }, [currentAddress, checkSetup])

  useEffect(() => {
    void checkSetup()
  }, [checkSetup])

  // Codex re-skin: apply the persisted theme (LVX/NOX) on mount — flips the tokens on <html>.
  useEffect(() => {
    void loadAndApplyTheme()
  }, [])

  // Open Connection Settings from the app menu (⌘,) OR a panel's "Open Settings" button (a 401 state).
  // A successful save fires beacon:connection-changed → bump the key so MainView remounts and every
  // panel refetches against the rebuilt connection (no stale Not-authorized after fixing the token).
  useEffect(() => {
    const onOpen = (e: Event): void => {
      const section = (e as CustomEvent<{ section?: unknown } | null>).detail?.section
      writeTrail(typeof section === 'string' ? `in-app, ${section}` : 'in-app')
      setSettingsAt(typeof section === 'string' ? section : null)
      setSettingsOpen(true)
    }
    const onChanged = (): void => setConnGen((g) => g + 1)
    const onAdd = (e: Event): void => {
      const d = (e as CustomEvent<{ apiBase?: unknown; wsUrl?: unknown } | null>).detail
      setAdding({ apiBase: typeof d?.apiBase === 'string' ? d.apiBase : undefined, wsUrl: typeof d?.wsUrl === 'string' ? d.wsUrl : undefined })
    }
    window.addEventListener('beacon:open-settings', onOpen)
    const onPhone = (e: Event): void => {
      const d = (e as CustomEvent<{ id?: unknown } | null>).detail
      setPhoneFor({ id: typeof d?.id === 'string' ? d.id : undefined })
    }
    window.addEventListener('beacon:add-instance', onAdd)
    window.addEventListener('beacon:add-phone', onPhone)
    window.addEventListener('beacon:connection-changed', onChanged)
    const off = window.beacon?.connection.onOpenSettings((section) => {
      writeTrail(section ? `menu or tray, ${section}` : 'menu or tray')
      setSettingsAt(section ?? null)
      setSettingsOpen(true)
    })
    // Main opened another Prometheus's folder: what is on screen is the old one's, so remount the same way.
    const offFolder = window.beacon?.connection.onFolderChanged((change) => {
      wearInstanceTheme(change) // this Prometheus's skin, in the same step as the remount
      onChanged()
      clearStaged() // unsent attachments belong to the Prometheus they were attached for
    })
    return () => {
      window.removeEventListener('beacon:open-settings', onOpen)
      window.removeEventListener('beacon:add-instance', onAdd)
      window.removeEventListener('beacon:add-phone', onPhone)
      window.removeEventListener('beacon:connection-changed', onChanged)
      off?.()
      offFolder?.()
    }
  }, [])

  if (mode === 'loading') return <div className="loading">Loading…</div>
  // Phase 2: the stepped wizard is the first-run path; the old quick form stays reachable inside it
  // as "Quick connect (advanced)".
  // "Use the old setup" asks main again first: a connection the new flow has just made (Prometheus set up on this Mac, still in setup
  // mode) is then a part-way setup, and the old wizard picks it up there instead of starting from its Welcome.
  if (mode === 'setup' && entry !== 'legacy' && !forceLegacy)
    return <Onboarding key={wizardGen} entry={entry} ctx={onboardingCtx} helloTimeoutMs={helloTimeoutMs} onLegacy={() => void checkSetup().then(() => setForceLegacy(true))} onFinished={() => void checkSetup()} />
  if (mode === 'setup')
    return (
      <SetupWizard
        key={wizardGen}
        currentAddress={currentAddress}
        resume={resume}
        onConnected={() => void checkSetup()}
        onStartOver={() => void startOver()}
      />
    )
  return (
    <>
      <AppChrome />
      <MainView key={connGen} />
      <UnreachableBanner
        onChangeConnection={() => {
          writeTrail('banner')
          setSettingsAt('connection') // the address and key, open: that is what changing the connection means
          setSettingsOpen(true)
        }}
        onConnectAgain={() => void startOver()}
      />
      <ApprovePrompt />
      {adding ? <AddInstance initial={adding} onClose={() => setAdding(null)} /> : null}
      {phoneFor ? <AddPhone initialId={phoneFor.id} onClose={() => setPhoneFor(null)} /> : null}
      {settingsOpen ? (
        <ConnectionSettings
          at={settingsAt}
          onClose={() => {
            setSettingsOpen(false)
            void checkSetup()
          }}
          onSetUpAgain={() => void startOver()}
        />
      ) : null}
    </>
  )
}
