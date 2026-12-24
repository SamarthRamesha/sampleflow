import type { SampleFlowApi } from '@shared/types'

declare global {
  interface Window {
    sampleflow: SampleFlowApi
  }
}

export {}
