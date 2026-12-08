import { Hono } from 'hono'
import { getSql } from './db'
import { defaultResolveUser } from './auth'
import { createFacilityRoutes } from './routes/facilities'
import { BoxStorageService } from './services/box_storage_service'
import { createInspectionRoutes } from './routes/inspections'
import { emailConfigFromEnv, getEmailService } from './services/email_service'
import { startAlertRetries } from './alerts/sendAlert'
import { createMappingRoutes } from './routes/mapping'
import { createGeoRoutes } from './routes/geo'
import { createMeRoutes } from './routes/me'
import { createAdminRoutes } from './routes/admin'

const app = new Hono()

// Built on first use, so the app still starts on a machine with no Box settings.
let box: BoxStorageService | undefined
const getStorage = () => (box ??= BoxStorageService.fromEnv(process.env))

// Example API route
app.get('/api/hello', (c) => {
  return c.json({ message: 'Hello from Hono!' })
})

// A health probe that reads no DB or Box, so the client's connectivity check has
// something to hit even when those services are down.
app.get('/api/health', (c) => c.json({ ok: true, service: 'umbc-bmp-inspector' }))

// Who is signed in, and their role (the app shows admin-only screens to admins).
app.route('/api/me', createMeRoutes({ resolveUser: defaultResolveUser(getSql) }))

// Manage inspectors (administrators only): list, add (emails them), remove.
app.route('/api/admin', createAdminRoutes({
  getSql,
  resolveUser: defaultResolveUser(getSql),
  getEmail: getEmailService,
  appUrl: process.env.APP_URL,
}))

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

// The map's BMP master list (the active version's facilities) and its two GeoJSON
// documents (landcover + overlay), each served with an ETag and swappable by an
// admin upload. Both read the DB and archive uploads in Box as history.
app.route('/api/mapping', createMappingRoutes({
  getSql,
  resolveUser: defaultResolveUser(getSql),
  getStorage,
}))

app.route('/api/geo', createGeoRoutes({
  getSql,
  resolveUser: defaultResolveUser(getSql),
  getStorage,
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
