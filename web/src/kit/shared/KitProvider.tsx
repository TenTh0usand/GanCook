import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react'
import './kit.css'

export type KitLocale = 'zh' | 'en'
export type KitTheme = 'light' | 'dark'

export interface KitProviderProps {
  children: ReactNode
  locale?: KitLocale
  theme?: KitTheme
  /** true adds a local reduction. System reduction always has priority. */
  reducedMotion?: boolean
}

const LocaleContext = createContext<KitLocale>('zh')
const MotionContext = createContext<boolean | null>(null)
const query = '(prefers-reduced-motion: reduce)'

function subscribe(notify: () => void) {
  const media = window.matchMedia?.(query)
  media?.addEventListener('change', notify)
  return () => media?.removeEventListener('change', notify)
}

const readSystem = () => window.matchMedia?.(query).matches ?? false
const serverSnapshot = () => true
const skipSubscription = () => () => {}
const normalMotion = () => false

export function useKitLocale(): KitLocale {
  return useContext(LocaleContext)
}

export function useKitMotion(): boolean {
  // Only the outer provider (or a standalone consumer) listens to the system.
  const inherited = useContext(MotionContext)
  const system = useSyncExternalStore(
    inherited === null ? subscribe : skipSubscription,
    inherited === null ? readSystem : normalMotion,
    serverSnapshot,
  )
  return inherited ?? system
}

export function KitProvider({
  children,
  locale = 'zh',
  theme = 'light',
  reducedMotion = false,
}: KitProviderProps) {
  const system = useKitMotion()
  const reduce = system || reducedMotion

  return (
    <LocaleContext.Provider value={locale}>
      <MotionContext.Provider value={reduce}>
        <div
          className="gc-kit"
          lang={locale === 'zh' ? 'zh-CN' : 'en'}
          data-theme={theme}
          data-motion={reduce ? 'reduced' : 'normal'}
        >
          {children}
        </div>
      </MotionContext.Provider>
    </LocaleContext.Provider>
  )
}
