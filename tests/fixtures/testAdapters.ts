import type { TestAdapters } from '../../src/main/app/providersContainer'

/** The one maker of `TestAdapters`. The graph also needs the preview flag, which a packaged Apiary never has. */
export const testAdapters = (make: TestAdapters['make']): TestAdapters => ({ make }) as TestAdapters
