import { Hono } from 'hono'
import { getSql } from './db'
import { defaultResolveUser } from './auth'
import { createFacilityRoutes } from './routes/facilities'
import { BoxStorageService } from './services/box_storage_service'
import { createInspectionRoutes } from './routes/inspections'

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
}))

export default app
