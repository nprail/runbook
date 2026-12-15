import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from '@tanstack/react-router'
import { AdminLayout } from './admin/AdminLayout'
import { DashboardPage } from './admin/DashboardPage'
import { KiosksPage, PrintLinksPage } from './admin/KiosksPage'
import { ReportsPage } from './admin/ReportsPage'
import { RolesPage } from './admin/RolesPage'
import { ServicesPage } from './admin/ServicesPage'
import { TrendsPage } from './admin/TrendsPage'
import { SettingsPage } from './admin/SettingsPage'
import { TrainingPage } from './admin/TrainingPage'
import { UsersPage } from './admin/UsersPage'
import { ChangePasswordPage } from './auth/ChangePasswordPage'
import { LoginPage } from './auth/LoginPage'
import { SetupPage } from './auth/SetupPage'
import { PhonePage, PreviewPage, StationPage } from './runner/pages'

const optionalString = (v: unknown) =>
  typeof v === 'string' && v ? v : undefined

const rootRoute = createRootRoute({ component: Outlet })
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    throw redirect({ to: '/admin' })
  },
})
const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: SetupPage,
})
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
})
const changePasswordRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/change-password',
  component: ChangePasswordPage,
})
const phoneRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/r/$slug',
  component: PhonePage,
})
const stationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/station',
  component: StationPage,
})
const printRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/kiosks/print',
  component: PrintLinksPage,
})

const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  component: AdminLayout,
})
const dashboardRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  component: DashboardPage,
})
const servicesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/services',
  component: ServicesPage,
})
const rolesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/roles',
  component: RolesPage,
  validateSearch: (s: Record<string, unknown>): { roleId?: string } => ({
    roleId: optionalString(s.roleId),
  }),
})
const trainingRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/training',
  component: TrainingPage,
})
const reportsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/reports',
  component: ReportsPage,
  validateSearch: (s: Record<string, unknown>): { id?: string } => ({
    id: optionalString(s.id),
  }),
})
const kiosksRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/kiosks',
  component: KiosksPage,
})
const usersRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/users',
  component: UsersPage,
})
const settingsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/settings',
  component: SettingsPage,
})
const trendsRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/trends',
  component: TrendsPage,
})
const previewRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/preview/$roleId',
  component: PreviewPage,
})

const routeTree = rootRoute.addChildren([
  indexRoute,
  setupRoute,
  loginRoute,
  changePasswordRoute,
  phoneRoute,
  stationRoute,
  printRoute,
  adminRoute.addChildren([
    dashboardRoute,
    trendsRoute,
    servicesRoute,
    rolesRoute,
    trainingRoute,
    reportsRoute,
    kiosksRoute,
    usersRoute,
    settingsRoute,
    previewRoute,
  ]),
])

export const router = createRouter({ routeTree, defaultPreload: 'intent' })

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}
