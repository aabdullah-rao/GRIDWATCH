import ShiftHandover from '../pages/ShiftHandover.jsx';
import Reports from '../pages/Reports.jsx';
import Notifications from '../pages/Notifications.jsx';
import Maintenance from '../pages/Maintenance.jsx';
import Inspections from '../pages/Inspections.jsx';
import WorkOrders from '../pages/WorkOrders.jsx';
import Administration from '../pages/Administration.jsx';
import FieldCrews from '../pages/FieldCrews.jsx';
import Assets from '../pages/Assets.jsx';
import Outages from '../pages/Outages.jsx';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import AppLayout from '../layouts/AppLayout.jsx';
import Dashboard from '../pages/Dashboard.jsx';
import ServiceAreas from '../pages/ServiceAreas.jsx';
import Login from '../pages/Login.jsx';
import NotFound from '../pages/NotFound.jsx';
import { AnonymousOnly, RequirePermission, RequireSession } from '../auth/RouteGuards.jsx';
import { routePermissions } from '../auth/session.js';

export default function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<RequireSession />}>
          <Route path="/" element={<AppLayout />}>
            <Route index element={<Navigate to="/dashboard" replace />} />
            <Route path="administration" element={
              <RequirePermission permission={routePermissions['/administration']}><Administration /></RequirePermission>
            } />
            <Route path="reports" element={<Reports />} />
            <Route path="shift-handover" element={<RequirePermission permission={routePermissions['/shift-handover']}><ShiftHandover /></RequirePermission>} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="dashboard" element={<Dashboard />} />
            <Route path="field-crews" element={
              <RequirePermission permission={routePermissions['/field-crews']}><FieldCrews /></RequirePermission>
            } />
            <Route path="assets" element={<RequirePermission permission={routePermissions["/assets"]}><Assets /></RequirePermission>} />
            <Route path="maintenance-plans" element={
              <RequirePermission permission={routePermissions['/maintenance-plans']}><Maintenance /></RequirePermission>
            } />
            <Route path="inspections" element={
              <RequirePermission permission={routePermissions['/inspections']}><Inspections /></RequirePermission>
            } />
            <Route path="work-orders" element={
              <RequirePermission permission={routePermissions['/work-orders']}><WorkOrders /></RequirePermission>
            } />
            <Route path="outages" element={<RequirePermission permission={routePermissions["/outages"]}><Outages /></RequirePermission>} />
            <Route path="service-areas" element={<RequirePermission permission={routePermissions["/service-areas"]}><ServiceAreas /></RequirePermission>} />
          </Route>
        </Route>
        <Route element={<AnonymousOnly />}>
          <Route path="/login" element={<Login />} />
        </Route>
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}
