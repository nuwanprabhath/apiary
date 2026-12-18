import { parentPort } from 'node:worker_threads'
// Holds some heap and waits until told to stop, so a test can ask for its heap while it runs.
globalThis.held = Array.from({ length: 50_000 }, (_, i) => ({ i }))
parentPort.on('message', () => { process.exit(0) })
