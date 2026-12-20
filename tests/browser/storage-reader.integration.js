const output = document.querySelector('#result')
const storageKey = 'monthly-money:v1'
const initialState = {
  version: 4,
  currency: 'EUR',
  recurring: [],
  months: {},
  categories: [],
  pots: [],
  accounts: [],
  ledger: [],
  onboarded: true,
}

try {
  localStorage.setItem(storageKey, JSON.stringify(initialState))
  const { getState } = await import('../../src/lib/store.ts')
  if (getState().currency !== 'EUR') throw new Error('Reader did not load the initial persisted state')

  output.dataset.status = 'ready'
  output.textContent = 'READY: initial localStorage state loaded'

  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey) return
    try {
      if (getState().currency !== 'USD') {
        throw new Error(`Store did not apply the cross-tab update; currency=${getState().currency}`)
      }
      output.dataset.status = 'passed'
      output.textContent = 'PASS: cross-tab localStorage event updated the active application store'
    } catch (error) {
      output.dataset.status = 'failed'
      output.textContent = `FAIL: ${error?.stack || error}`
    }
  })
} catch (error) {
  output.dataset.status = 'failed'
  output.textContent = `FAIL: ${error?.stack || error}`
}
