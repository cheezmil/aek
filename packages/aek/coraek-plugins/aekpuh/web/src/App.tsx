import { useEffect, useState } from 'react'
import UsagePage from '@/pages/usage'
import SettingsPage from '@/pages/settings'

const KNOWN_PATHS = ['/', '/settings']

/** Normalize `location.hash` to a route path ('/' fallback). */
const hashPath = (): string => {
  const hash = window.location.hash.replace(/^#/, '')
  if (KNOWN_PATHS.includes(hash)) return hash
  return '/'
}

export default function App() {
  const [path, setPath] = useState<string>(() => (typeof window === 'undefined' ? '/' : hashPath()))

  useEffect(() => {
    const onHashChange = () => setPath(hashPath())
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [])

  const page = path === '/settings' ? <SettingsPage /> : <UsagePage />

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-5xl p-6">{page}</div>
    </div>
  )
}
