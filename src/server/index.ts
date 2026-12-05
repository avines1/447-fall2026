import { Hono } from 'hono'
import { getSql } from './db'
import { defaultResolveUser } from './auth'
import { createFacilityRoutes } from './routes/facilities'
import { BoxStorageService } from './services/box_storage_service'
import { createInspectionRoutes } from './routes/inspections'
import { emailConfigFromEnv, getEmailService } from './services/email_service'
import { startAlertRetries } from './alerts/sendAlert'

const app = new Hono()

// Built on first use, so the app still starts on a machine with no Box settings.
let box: BoxStorageService | undefined
const getStorage = () => (box ??= BoxStorageService.fromEnv(process.env))

// Example API route
app.get('/api/hello', (c) => {
  return c.json({ message: 'Hello from Hono!' })
})

app.route('/api/facilities', createFacilityRoutes({
  getSql,
  resolveUser: defaultResolveUser(getSql),
}))

app.route('/api/inspections', createInspectionRoutes({
  getSql,
  resolveUser: defaultResolveUser(getSql),
  workControlEmail: process.env.WORK_CONTROL_EMAIL,
  getStorage,
  getEmail: getEmailService,
  appUrl: process.env.APP_URL,
}))

// Work Control alerts that could not be emailed when the inspection was saved
// are retried in the background. Off when there is no database or email
// settings, since every attempt would fail.
const retriesOff = !process.env.DATABASE_URL
  ? 'DATABASE_URL is not set'
  : (() => {
      try {
        emailConfigFromEnv(process.env)
        return null
      } catch (err) {
        return (err as Error).message
      }
    })()
if (retriesOff) {
  console.warn(`Work Control alert retries are off: ${retriesOff}`)
} else {
  startAlertRetries({ getSql, getEmail: getEmailService, getStorage, appUrl: process.env.APP_URL })
}

export default app
