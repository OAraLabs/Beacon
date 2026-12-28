import { useCallback, useEffect, useState } from 'react'
import { MACHINE_PICTURES_KEY, parsePictureChoices, savePictureChoice, type PictureChoice } from '@shared/machine-picture'

/** The pictures chosen for the connected Prometheus's machines, and a way to change one. Kept on this computer (the settings store puts
 *  the key in that Prometheus's own folder); nothing here talks to Prometheus. */
export function usePictureChoices(): { choices: Map<string, PictureChoice>; choose: (key: string, choice: PictureChoice | null) => Promise<void> } {
  const [choices, setChoices] = useState<Map<string, PictureChoice>>(() => new Map())
  useEffect(() => {
    void window.beacon.settings.get(MACHINE_PICTURES_KEY).then((raw) => setChoices(parsePictureChoices(raw))).catch(() => undefined)
  }, [])
  const choose = useCallback(async (key: string, choice: PictureChoice | null): Promise<void> => {
    setChoices(parsePictureChoices(await savePictureChoice(window.beacon.settings, key, choice)))
  }, [])
  return { choices, choose }
}
