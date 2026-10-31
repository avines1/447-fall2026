import { Hono } from 'hono'
import { getSql } from './db'
import { defaultResolveUser } from './auth'
import { createFacilityRoutes } from './facilities'
import { createInspectionRoutes } from './inspections'

const app = new Hono()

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
}))

export default app
