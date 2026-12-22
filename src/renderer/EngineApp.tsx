import { useEffect } from 'react'

export function EngineApp(): null {
  useEffect(() => {
    void import('../engine/index')
  }, [])
  return null
}
